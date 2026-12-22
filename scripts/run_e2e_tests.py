"""Start real FastAPI and Vite servers with a temporary SQLite DB and run Playwright E2E tests."""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

PROXY_VARS = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")


def reserve_loopback_port(exclude: set[int] | None = None) -> int:
    blocked = exclude or set()
    for _ in range(32):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            port = int(sock.getsockname()[1])
        if port not in blocked:
            return port
    raise RuntimeError("Could not reserve a free loopback port")


def wait_for_backend(base_url: str, proc: subprocess.Popen, timeout: float = 60.0) -> None:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.monotonic() + timeout
    last_error = "not started"
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"Backend server exited early with code {proc.returncode}")
        try:
            with opener.open(f"{base_url}/api/health", timeout=1.0) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                if body == {"Status": "ok"}:
                    return
                last_error = f"Unexpected health body: {body!r}"
        except (OSError, urllib.error.URLError, ValueError) as exc:
            last_error = str(exc)
        time.sleep(0.2)
    raise RuntimeError(f"Backend did not become healthy within {timeout:.0f}s: {last_error}")


def wait_for_frontend(base_url: str, proc: subprocess.Popen, timeout: float = 60.0) -> None:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.monotonic() + timeout
    last_error = "not started"
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"Frontend server exited early with code {proc.returncode}")
        try:
            with opener.open(base_url, timeout=1.5) as page_resp:
                if page_resp.status != 200:
                    last_error = f"Unexpected frontend status: {page_resp.status}"
                    time.sleep(0.2)
                    continue
            with opener.open(f"{base_url}/api/health", timeout=1.5) as api_resp:
                body = json.loads(api_resp.read().decode("utf-8"))
                if body == {"Status": "ok"}:
                    return
                last_error = f"Unexpected proxied health body: {body!r}"
        except (OSError, urllib.error.URLError, ValueError) as exc:
            last_error = str(exc)
        time.sleep(0.25)
    raise RuntimeError(f"Frontend server did not become ready within {timeout:.0f}s: {last_error}")


def terminate_process(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        return
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


def passed_test_ids(report: dict, root: Path) -> list[str]:
    if errors := report.get("errors"):
        raise ValueError(f"Playwright reported run errors: {len(errors)}")

    config = report.get("config") or {}
    root_dir = config.get("rootDir")
    test_root = Path(root_dir).resolve() if root_dir else (root / "frontend" / "tests" / "e2e").resolve()
    resolved_root = root.resolve()
    passed: set[str] = set()

    def walk(suites: list[dict], ancestors: list[str], current_file: str | None) -> None:
        for suite in suites:
            suite_file = suite.get("file") or current_file
            title = suite.get("title") or ""
            next_ancestors = ancestors
            if title and title != suite_file:
                next_ancestors = [*ancestors, title]

            for spec in suite.get("specs") or []:
                spec_file = spec.get("file") or suite_file
                if not spec_file:
                    raise ValueError(f"Missing spec file for test: {spec.get('title')!r}")
                rel_path = (test_root / spec_file).resolve().relative_to(resolved_root).as_posix()
                for test in spec.get("tests") or []:
                    project = test.get("projectName") or ""
                    parts = [rel_path]
                    if project:
                        parts.append(project)
                    parts.extend(next_ancestors)
                    parts.append(spec["title"])
                    test_id = " > ".join(parts)

                    status = test.get("status")
                    expected_status = test.get("expectedStatus")
                    results = test.get("results") or []
                    last_status = results[-1].get("status") if results else None

                    if status in ("expected", "flaky") and last_status == "passed":
                        passed.add(test_id)
                    elif status == "skipped" or expected_status == "skipped":
                        continue
                    else:
                        raise ValueError(f"E2E test did not pass: {test_id} ({status}/{last_status})")

            walk(suite.get("suites") or [], next_ancestors, suite_file)

    walk(report.get("suites") or [], [], None)
    return sorted(passed)


def preserve_server_logs(root: Path, backend_log: Path, frontend_log: Path) -> Path:
    dest_dir = root / "frontend" / "test-results" / "server-logs"
    dest_dir.mkdir(parents=True, exist_ok=True)
    for source in (backend_log, frontend_log):
        if source.is_file():
            shutil.copy2(source, dest_dir / source.name)
    return dest_dir


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    npx = "npx.cmd" if os.name == "nt" else "npx"
    backend_port = reserve_loopback_port()
    frontend_port = reserve_loopback_port({backend_port})
    backend_url = f"http://127.0.0.1:{backend_port}"
    frontend_url = f"http://127.0.0.1:{frontend_port}"

    try:
        with tempfile.TemporaryDirectory(prefix="skillproof-e2e-") as directory:
            temp_root = Path(directory)
            db_path = temp_root / "e2e.sqlite3"
            report_path = temp_root / "playwright-report.json"
            backend_log = temp_root / "backend.log"
            frontend_log = temp_root / "frontend.log"

            backend_env = os.environ.copy()
            backend_env["PYTHONPATH"] = str(root / "backend")
            backend_env["PYTHONDONTWRITEBYTECODE"] = "1"
            backend_env["SKILLPROOF_DB_PATH"] = str(db_path)
            backend_env["SKILLPROOF_ENV"] = "development"
            backend_env["SKILLPROOF_COOKIE_SECURE"] = "0"
            backend_env["SKILLPROOF_ALLOWED_HOSTS"] = "127.0.0.1,localhost"
            backend_env["SKILLPROOF_ORIGIN"] = frontend_url

            frontend_env = os.environ.copy()
            for var in PROXY_VARS:
                frontend_env.pop(var, None)
            frontend_env["NO_PROXY"] = "127.0.0.1,localhost"
            frontend_env["no_proxy"] = "127.0.0.1,localhost"
            frontend_env["VITE_PORT"] = str(frontend_port)
            frontend_env["VITE_API_PROXY_TARGET"] = backend_url

            playwright_env = frontend_env.copy()
            playwright_env["PLAYWRIGHT_BASE_URL"] = frontend_url
            playwright_env["PLAYWRIGHT_JSON_OUTPUT"] = str(report_path)

            backend_proc: subprocess.Popen | None = None
            frontend_proc: subprocess.Popen | None = None
            failed = False

            with (
                backend_log.open("w", encoding="utf-8") as backend_stream,
                frontend_log.open("w", encoding="utf-8") as frontend_stream,
            ):
                try:
                    backend_proc = subprocess.Popen(
                        [
                            sys.executable,
                            "-m",
                            "uvicorn",
                            "app.main:app",
                            "--app-dir",
                            "backend",
                            "--host",
                            "127.0.0.1",
                            "--port",
                            str(backend_port),
                        ],
                        cwd=root,
                        env=backend_env,
                        stdin=subprocess.DEVNULL,
                        stdout=backend_stream,
                        stderr=subprocess.STDOUT,
                    )
                    wait_for_backend(backend_url, backend_proc)

                    frontend_proc = subprocess.Popen(
                        [
                            npx,
                            "vite",
                            "--host",
                            "127.0.0.1",
                            "--port",
                            str(frontend_port),
                            "--strictPort",
                        ],
                        cwd=root / "frontend",
                        env=frontend_env,
                        stdin=subprocess.DEVNULL,
                        stdout=frontend_stream,
                        stderr=subprocess.STDOUT,
                    )
                    wait_for_frontend(frontend_url, frontend_proc)

                    subprocess.run(
                        [npx, "playwright", "test", *sys.argv[1:]],
                        cwd=root / "frontend",
                        env=playwright_env,
                        check=True,
                    )
                except Exception:
                    failed = True
                    raise
                finally:
                    terminate_process(frontend_proc)
                    terminate_process(backend_proc)
                    if failed:
                        saved = preserve_server_logs(root, backend_log, frontend_log)
                        print(f"Saved E2E server logs to: {saved}", file=sys.stderr)

            passed = passed_test_ids(json.loads(report_path.read_text(encoding="utf-8")), root)
        if not passed:
            raise ValueError("No E2E tests passed")
    except (OSError, RuntimeError, subprocess.CalledProcessError, ValueError, KeyError, TypeError) as error:
        print(f"E2E test run failed: {error}", file=sys.stderr)
        return 1

    if output := os.environ.get("GITHUB_OUTPUT"):
        with Path(output).open("a", encoding="utf-8") as stream:
            print(f"passed_tests={json.dumps(passed)}", file=stream)
    print(f"E2E tests passed: {len(passed)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
