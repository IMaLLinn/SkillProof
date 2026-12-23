"""Real HTTP save ordering against temporary SQLite; gates only delay transport."""

import asyncio
import json
import socket
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
import uvicorn
from assessment_fixtures import write_assessment_bank

from app.config import Settings
from app.db import connect, initialize
from app.main import create_app


class AnswerSaveOrderTests(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        content = directory / "content"
        write_assessment_bank(content)
        self.settings = Settings(
            database_path=directory / "ordering.sqlite3", content_dir=content,
            environment="development", cookie_secure=False, origin=None,
            allowed_hosts=("127.0.0.1",),
        )
        initialize(self.settings)
        self.con = self.enterContext(closing(connect(self.settings)))
        app = create_app(self.settings)
        self.blocked = threading.Event()
        self.release = threading.Event()
        self.finished = threading.Event()
        self.delayed_status = None

        async def gated_app(scope, receive, send):
            mode = dict(scope.get("headers", [])).get(b"x-test-delay")
            messages = []
            if mode == b"before":
                while True:
                    message = await receive()
                    messages.append(message)
                    if not message.get("more_body", False):
                        break
                self.blocked.set()
                if not await asyncio.to_thread(self.release.wait, 5):
                    raise RuntimeError("Save request gate timed out")
            response_done = asyncio.Event()

            async def buffered_receive():
                if messages:
                    return messages.pop(0)
                await response_done.wait()
                return {"type": "http.disconnect"}

            async def delayed_send(message):
                if mode and message["type"] == "http.response.start":
                    self.delayed_status = message["status"]
                if mode == b"after" and message["type"] == "http.response.start":
                    self.blocked.set()
                    if not await asyncio.to_thread(self.release.wait, 5):
                        raise RuntimeError("Save response gate timed out")
                await send(message)
                if message["type"] == "http.response.body" and not message.get("more_body", False):
                    response_done.set()

            await app(scope, buffered_receive if mode == b"before" else receive, delayed_send)
            if mode:
                self.finished.set()

        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(gated_app, log_level="error", lifespan="on"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)

        def stop():
            self.release.set()
            server.should_exit = True
            thread.join(5)
            listener.close()
            self.assertFalse(thread.is_alive(), "HTTP server did not stop")

        self.addCleanup(stop)
        thread.start()
        deadline = time.monotonic() + 5
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertTrue(server.started)
        self.base_url = f"http://127.0.0.1:{listener.getsockname()[1]}"
        self.client = self.enterContext(httpx.Client(base_url=self.base_url, timeout=3, trust_env=False))
        self.assertEqual(self.client.get("/api/health").json(), {"Status": "ok"})
        self.headers = self.register(self.client, "owner")
        created = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers)
        self.assertEqual(created.status_code, 200, created.text)
        self.attempt = created.json()
        self.url = f"/api/attempts/{self.attempt['id']}"
        self.qid = next(q["id"] for q in self.attempt["questions"] if q["type"] == "single")

    def register(self, client, name):
        response = client.post("/api/auth/register", json={
            "email": f"{name}@example.com", "name": name, "password": "ordering-acceptance-password",
        })
        self.assertEqual(response.status_code, 201, response.text)
        return {"X-CSRF-Token": response.json()["csrfToken"]}

    def save(self, answers, version, *, client=None, headers=None, timeout=3, uncertain_marks=None):
        body = {"answers": answers, "expectedVersion": version}
        if uncertain_marks is not None:
            body["uncertainMarks"] = uncertain_marks
        return (client or self.client).put(
            self.url + "/answers",
            json=body,
            headers=self.headers if headers is None else headers,
            timeout=timeout,
        )

    def persisted(self, answers, version):
        latest = self.client.get(self.url).json()
        self.assertEqual(latest["answers"], answers)
        self.assertEqual(latest["answersVersion"], version)
        row = self.con.execute("SELECT answers_json,answers_version FROM attempts WHERE id=?", (self.attempt["id"],)).fetchone()
        self.assertEqual(json.loads(row["answers_json"]), answers)
        self.assertEqual(row["answers_version"], version)
        return latest

    def test_normal_save_rapid_changes_clear_and_refresh(self):
        choices = {self.qid: ["A"]}
        self.assertEqual(self.save(choices, 0).status_code, 200)
        multiple = next(q["id"] for q in self.attempt["questions"] if q["type"] == "multiple")
        for version, selected in enumerate((["B"], ["C"], [], ["D"], ["B"]), 1):
            self.assertEqual(self.save({self.qid: selected, multiple: ["A", "B"]}, version).status_code, 200)
        self.persisted({self.qid: ["B"], multiple: ["A", "B"]}, 6)
        self.assertEqual(self.save({self.qid: []}, 6).status_code, 200)
        self.persisted({multiple: ["A", "B"]}, 7)
        with httpx.Client(base_url=self.base_url, cookies=self.client.cookies, trust_env=False) as refreshed:
            self.assertEqual(refreshed.get(self.url).json()["answers"], {multiple: ["A", "B"]})

    def test_timed_out_A_arrives_after_B_and_is_rejected(self):
        with httpx.Client(base_url=self.base_url, cookies=self.client.cookies, trust_env=False) as old:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(self.save, {self.qid: ["A"]}, 0, client=old,
                                      headers={**self.headers, "X-Test-Delay": "before"}, timeout=0.2)
                self.assertTrue(self.blocked.wait(2))
                with self.assertRaises(httpx.ReadTimeout):
                    pending.result()
            self.assertEqual(self.save({self.qid: ["B"]}, 0).status_code, 200)
            self.release.set()
            self.assertTrue(self.finished.wait(2))
            self.assertEqual(self.delayed_status, 409)
        # A retries with its original version also receive a real 409.
        self.assertEqual(self.save({self.qid: ["A"]}, 0).status_code, 409)
        self.persisted({self.qid: ["B"]}, 1)

    def test_A_completes_first_B_conflicts_then_syncs_and_retries(self):
        self.assertEqual(self.save({self.qid: ["A"]}, 0).status_code, 200)
        response = self.save({self.qid: ["B"]}, 0)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"]["code"], "answers_version_conflict")
        latest = self.persisted({self.qid: ["A"]}, 1)
        self.assertEqual(self.save({self.qid: ["B"]}, latest["answersVersion"]).status_code, 200)
        self.persisted({self.qid: ["B"]}, 2)

    def test_lost_success_response_is_confirmed_by_get(self):
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.save, {self.qid: ["A"]}, 0,
                                  headers={**self.headers, "X-Test-Delay": "after"}, timeout=0.2)
            self.assertTrue(self.blocked.wait(2))
            with self.assertRaises(httpx.ReadTimeout):
                pending.result()
        self.persisted({self.qid: ["A"]}, 1)
        self.release.set()
        self.assertEqual(self.save({self.qid: ["B"]}, 1).status_code, 200)
        self.persisted({self.qid: ["B"]}, 2)

    def test_two_clients_same_version_only_one_write_succeeds(self):
        barrier = threading.Barrier(2)
        with httpx.Client(base_url=self.base_url, cookies=self.client.cookies, trust_env=False) as other:
            def write(client, option):
                barrier.wait(2)
                return self.save({self.qid: [option]}, 0, client=client)

            with ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(write, self.client, "A")
                second = pool.submit(write, other, "B")
                responses = [first.result(), second.result()]
        self.assertEqual(sorted(r.status_code for r in responses), [200, 409])
        winner = next(r.json() for r in responses if r.status_code == 200)
        self.persisted(winner["answers"], 1)

    def test_uncertain_marks_cross_device_recovery_and_concurrent_conflict(self):
        q1, q2 = self.attempt["questions"][0]["id"], self.attempt["questions"][1]["id"]
        # Second independent device logs into the same account.
        with httpx.Client(base_url=self.base_url, trust_env=False) as device_two:
            login = device_two.post("/api/auth/login", json={
                "email": "owner@example.com", "password": "ordering-acceptance-password",
            })
            self.assertEqual(login.status_code, 200, login.text)
            headers_two = {"X-CSRF-Token": login.json()["csrfToken"]}

            barrier = threading.Barrier(2)

            def mark_from(client, req_headers, marks):
                barrier.wait(2)
                return self.save({}, 0, client=client, headers=req_headers, uncertain_marks=marks)

            with ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(mark_from, self.client, self.headers, [q1])
                second = pool.submit(mark_from, device_two, headers_two, [q2])
                responses = [first.result(), second.result()]

            self.assertEqual(sorted(r.status_code for r in responses), [200, 409])
            winner = next(r.json() for r in responses if r.status_code == 200)
            conflict = next(r for r in responses if r.status_code == 409)
            self.assertEqual(conflict.json()["detail"]["code"], "answers_version_conflict")
            self.assertEqual(winner["answersVersion"], 1)

            # Loser syncs latest version, then retries with merged marks without silent overwrite.
            synced = device_two.get(self.url).json()
            self.assertEqual(synced["uncertainMarks"], winner["uncertainMarks"])
            merged = sorted({*synced["uncertainMarks"], q1, q2})
            retried = self.save({}, synced["answersVersion"], client=device_two, headers=headers_two, uncertain_marks=merged)
            self.assertEqual(retried.status_code, 200, retried.text)
            self.assertEqual(set(retried.json()["uncertainMarks"]), {q1, q2})

            # Delayed stale unmark attempt with old version cannot overwrite newer state.
            stale = self.save({}, 1, client=self.client, headers=self.headers, uncertain_marks=[])
            self.assertEqual(stale.status_code, 409)

        # Fresh login on a third device recovers persisted marks.
        with httpx.Client(base_url=self.base_url, trust_env=False) as device_three:
            login = device_three.post("/api/auth/login", json={
                "email": "owner@example.com", "password": "ordering-acceptance-password",
            })
            self.assertEqual(login.status_code, 200, login.text)
            restored = device_three.get(self.url).json()
            self.assertEqual(set(restored["uncertainMarks"]), {q1, q2})
            self.assertEqual(restored["answersVersion"], 2)

    def test_status_errors_and_save_before_submit(self):
        for body in ({"answers": {}}, {"answers": {}, "expectedVersion": -1},
                     {"answers": {}, "expectedVersion": True}, {"answers": {}, "expectedVersion": "0"}):
            self.assertEqual(self.client.put(self.url + "/answers", json=body, headers=self.headers).status_code, 422)
        self.assertEqual(self.save({self.qid: ["Z"]}, 0).status_code, 422)
        self.assertEqual(self.save({}, 0, headers={}).status_code, 403)
        self.assertEqual(self.client.post(self.url + "/submit", headers=self.headers).status_code, 422)
        self.persisted({}, 0)
        with httpx.Client(base_url=self.base_url, trust_env=False) as other:
            self.assertEqual(self.save({}, 0, client=other).status_code, 401)
            headers = self.register(other, "other")
            self.assertEqual(self.save({}, 0, client=other, headers=headers).status_code, 404)
        self.assertEqual(self.client.put("/api/attempts/missing/answers", json={"answers": {}, "expectedVersion": 0}, headers=self.headers).status_code, 404)
        answers = {q["id"]: [q["options"][0]["id"]] for q in self.attempt["questions"]}
        self.assertEqual(self.save(answers, 0).status_code, 200)
        submitted = self.client.post(self.url + "/submit", headers=self.headers)
        self.assertEqual(submitted.status_code, 200, submitted.text)
        self.assertEqual(self.save({}, 1).status_code, 409)
        self.assertEqual(self.client.post(self.url + "/submit", headers=self.headers).json(), submitted.json())
        self.assertEqual(self.client.get(f"/api/reports/{self.attempt['id']}").json(), submitted.json())
        self.persisted(answers, 1)
        self.con.execute("UPDATE sessions SET expires_at=0")
        self.assertEqual(self.save({}, 1).status_code, 401)

    def test_two_sessions_different_questions_and_submit_race_window(self):
        second_qid = next(q["id"] for q in self.attempt["questions"] if q["id"] != self.qid and q["type"] == "single")
        with httpx.Client(base_url=self.base_url, trust_env=False) as other:
            login = other.post("/api/auth/login", json={
                "email": "owner@example.com", "password": "ordering-acceptance-password",
            })
            self.assertEqual(login.status_code, 200, login.text)
            other_headers = {"X-CSRF-Token": login.json()["csrfToken"]}

            # Session 1 saves q1 at v0 -> v1; Session 2 saves q2 with stale v0 -> 409.
            self.assertEqual(self.save({self.qid: ["A"]}, 0).status_code, 200)
            conflict = self.save({second_qid: ["B"]}, 0, client=other, headers=other_headers)
            self.assertEqual(conflict.status_code, 409)
            self.assertEqual(conflict.json()["detail"]["code"], "answers_version_conflict")

            # Session 2 syncs to v1 and sends only its own changed question q2 -> both q1 and q2 preserved.
            synced = other.get(self.url).json()
            self.assertEqual(synced["answers"], {self.qid: ["A"]})
            self.assertEqual(
                self.save({second_qid: ["B"]}, synced["answersVersion"], client=other, headers=other_headers).status_code,
                200,
            )
            self.persisted({self.qid: ["A"], second_qid: ["B"]}, 2)

            # Session 1 clears q1 -> v3; stale Session 2 cannot overwrite the clear.
            self.assertEqual(self.save({self.qid: []}, 2).status_code, 200)
            self.assertEqual(self.save({self.qid: ["C"]}, 2, client=other, headers=other_headers).status_code, 409)
            self.persisted({second_qid: ["B"]}, 3)

            # Session 1 saves all answers -> v4, then Session 2 changes q1 -> v5 before Session 1 submits.
            full = {q["id"]: [q["options"][0]["id"]] for q in self.attempt["questions"]}
            self.assertEqual(self.save(full, 3).status_code, 200)
            alt_option = next(
                opt["id"] for opt in self.attempt["questions"][0]["options"]
                if opt["id"] != full[self.attempt["questions"][0]["id"]][0]
            )
            first_qid = self.attempt["questions"][0]["id"]
            self.assertEqual(
                self.save({first_qid: [alt_option]}, 4, client=other, headers=other_headers).status_code,
                200,
            )

            # Session 1's submit for v4 is rejected with 409; after syncing v5, submit succeeds.
            stale_submit = self.client.post(self.url + "/submit", json={"expectedVersion": 4}, headers=self.headers)
            self.assertEqual(stale_submit.status_code, 409, stale_submit.text)
            self.assertEqual(stale_submit.json()["detail"]["code"], "answers_version_conflict")
            latest = self.client.get(self.url).json()
            self.assertEqual(latest["answers"][first_qid], [alt_option])
            self.assertEqual(latest["answersVersion"], 5)

            submitted = self.client.post(
                self.url + "/submit", json={"expectedVersion": latest["answersVersion"]}, headers=self.headers,
            )
            self.assertEqual(submitted.status_code, 200, submitted.text)
            # Post-submit edits are blocked on both sessions, and duplicate submit stays idempotent.
            self.assertEqual(self.save({first_qid: ["A"]}, 5, client=other, headers=other_headers).status_code, 409)
            self.assertEqual(
                other.post(self.url + "/submit", json={"expectedVersion": 5}, headers=other_headers).json(),
                submitted.json(),
            )
