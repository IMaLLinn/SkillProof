"""HTTP lifecycle tests with real SQLite sessions and synthetic published questions."""

import hashlib
import json
import sys
import tempfile
import time
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import UUID

from fastapi import HTTPException
from fastapi.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.assessment_dependencies import get_report_builder  # noqa: E402
from app.catalog import BLUEPRINT, DIMENSION_IDS  # noqa: E402
from app.config import Settings  # noqa: E402
from app.db import connect, dump, initialize, now_iso  # noqa: E402
from app.main import create_app  # noqa: E402
from app.scoring import (  # noqa: E402
    CURRENT_MODEL,
    CURRENT_ROLE_MODEL,
    ScoringError,
)


def report_fixture(attempt, submitted_at):
    """Orchestration fixture, deliberately not a scoring implementation."""
    return {
        "id": attempt["id"], "roleId": attempt["role"]["id"], "roleName": attempt["role"]["name"],
        "createdAt": attempt["createdAt"], "submittedAt": submitted_at,
        "modelVersion": "test-scorer-v1", "score": 100,
        "dimensions": [{"id": key, "name": key, "score": 100, "correct": 3, "total": 3} for key in DIMENSION_IDS],
    }


class AssessmentTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="skillproof-t06-")
        self.addCleanup(temporary.cleanup)
        self.settings = Settings(database_path=Path(temporary.name) / "test.db", environment="development", cookie_secure=False, origin=None, allowed_hosts=("testserver",))
        initialize(self.settings)
        self.con = connect(self.settings)
        self.addCleanup(self.con.close)
        seed = json.loads((self.settings.content_dir / "questions.json").read_text(encoding="utf-8"))
        self.questions = []
        for dimension in DIMENSION_IDS:
            for difficulty, ordinal in (("easy", 1), ("easy", 2), ("medium", 1)):
                question = next(q.copy() for q in seed if q["dimension"] == dimension)
                question.update(
                    id=f"fixture-{dimension}-{difficulty}-{ordinal}", difficulty=difficulty, status="published",
                    topicId=None,
                    type="multiple" if difficulty == "medium" else "single",
                    correct=["A", "B"] if difficulty == "medium" else ["A"],
                    sources=[{"title": "测评测试样例", "url": "https://example.com/fixture"}],
                )
                self.questions.append(question)
                self.con.execute(
                    "INSERT INTO questions VALUES(?,?,?,?,?,?)",
                    (question["id"], dimension, "published", 1, dump(question), now_iso()),
                )
        for user_id in ("alice", "bob"):
            self.con.execute(
                "INSERT INTO users VALUES(?,?,?,'student',NULL,?,?)",
                (user_id, user_id + "@example.invalid", user_id, "test-placeholder", now_iso()),
            )
            self.con.execute(
                "INSERT INTO sessions VALUES(?,?,?,?,?)",
                (hashlib.sha256((user_id + "-session").encode()).hexdigest(), user_id,
                 user_id + "-csrf", now_iso(), time.time() + 3600),
            )
        self.app = create_app(self.settings)
        self.scorer = Mock(side_effect=report_fixture)
        self.app.dependency_overrides[get_report_builder] = lambda: self.scorer
        self.client = self.enterContext(TestClient(self.app))
        # Quota/error tests use only synthetic strata, independent of seed publication.
        self.con.execute("DELETE FROM questions WHERE id NOT LIKE 'fixture-%'")
        self.con.execute("DELETE FROM question_versions")
        self.client.cookies.set("skillproof_session", "alice-session")
        self.headers = {"X-CSRF-Token": "alice-csrf"}

    def create(self, role="backend"):
        response = self.client.post("/api/attempts", json={"roleId": role}, headers=self.headers)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def save(self, attempt, answers, uncertain_marks=None):
        body = {"answers": answers, "expectedVersion": attempt["answersVersion"]}
        if uncertain_marks is not None:
            body["uncertainMarks"] = uncertain_marks
        response = self.client.put(f"/api/attempts/{attempt['id']}/answers", json=body, headers=self.headers)
        if response.status_code == 200:
            attempt["answersVersion"] = response.json()["answersVersion"]
        return response

    def submit(self, attempt):
        return self.client.post(f"/api/attempts/{attempt['id']}/submit", headers=self.headers)

    def test_delayed_old_save_cannot_overwrite_new_answers(self):
        attempt = self.create()
        qid = attempt["questions"][0]["id"]
        url = f"/api/attempts/{attempt['id']}/answers"
        newer = self.client.put(url, json={"expectedVersion": 0, "answers": {qid: ["B"]}}, headers=self.headers)
        self.assertEqual(newer.status_code, 200, newer.text)
        older = self.client.put(url, json={"expectedVersion": 0, "answers": {qid: ["A"]}}, headers=self.headers)
        self.assertEqual(older.status_code, 409, older.text)
        self.assertEqual(older.json()["detail"]["code"], "answers_version_conflict")
        restored = self.client.get(f"/api/attempts/{attempt['id']}").json()
        self.assertEqual(restored["answers"], {qid: ["B"]})
        self.assertEqual(restored["answersVersion"], 1)
        self.assertEqual(json.loads(self.row(attempt)["answers_json"]), {qid: ["B"]})

    def complete(self, attempt):
        answers = {q["id"]: q["correct"] for q in json.loads(self.row(attempt)["questions_json"])}
        response = self.save(attempt, answers)
        self.assertEqual(response.status_code, 200, response.text)
        return answers

    def row(self, attempt):
        return self.con.execute("SELECT * FROM attempts WHERE id=?", (attempt["id"],)).fetchone()

    def test_create_uuid_blueprint_and_private_projection(self):
        attempt = self.create()
        UUID(attempt["id"])
        self.assertEqual(attempt["questionCount"], 18)
        self.assertEqual(attempt["answeredCount"], 0)
        self.assertEqual(attempt["status"], "in_progress")
        self.assertEqual(attempt["answers"], {})
        self.assertEqual(attempt["uncertainMarks"], [])
        for question in attempt["questions"]:
            self.assertEqual(set(question), {"id", "dimension", "type", "stem", "options"})
            for option in question["options"]:
                self.assertEqual(set(option), {"id", "text"})
        snapshot = json.loads(self.row(attempt)["questions_json"])
        self.assertEqual(len({q["id"] for q in snapshot}), 18)
        self.assertEqual(Counter(q["difficulty"] for q in snapshot), {"easy": 12, "medium": 6})
        self.assertEqual(Counter((q["dimension"], q["difficulty"]) for q in snapshot),
                         {(dim, level): count for dim in DIMENSION_IDS for level, count in (("easy", 2), ("medium", 1))})
        self.assertEqual(self.row(attempt)["blueprint_version"], BLUEPRINT["version"])
        self.assertTrue(all("correct" in q and "topicId" in q for q in snapshot))

    def test_same_role_resumes_existing_attempt(self):
        first = self.create()
        self.save(first, {first["questions"][0]["id"]: ["A"]})
        resumed = self.create()
        self.assertEqual(first["id"], resumed["id"])
        self.assertEqual(resumed["answeredCount"], 1)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 1)

    def test_concurrent_create_returns_one_attempt(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: self.create(), range(2)))
        self.assertEqual(responses[0]["id"], responses[1]["id"])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 1)

    def test_unknown_closed_and_client_owned_fields_rejected(self):
        frontend = next(role for role in self.app.state.catalog["roles"] if role["id"] == "frontend")
        frontend.update(enabled=False)
        closed = self.client.post("/api/attempts", json={"roleId": "frontend"}, headers=self.headers)
        self.assertEqual(closed.status_code, 422)
        self.assertEqual(closed.json()["detail"], "该岗位暂未开放测评")
        missing = self.client.post("/api/attempts", json={"roleId": "unknown"}, headers=self.headers)
        self.assertEqual(missing.status_code, 422)
        self.assertIn("未找到该岗位的测评配置", missing.json()["detail"])
        for payload in ({"roleId": ""}, {"roleId": "backend", "userId": "bob"}, {"roleId": "backend", "score": 100}):
            with self.subTest(payload=payload):
                response = self.client.post("/api/attempts", json=payload, headers=self.headers)
                self.assertEqual(response.status_code, 422)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_different_open_role_conflicts_with_active_attempt(self):
        self.create()
        response = self.client.post("/api/attempts", json={"roleId": "frontend"}, headers=self.headers)
        self.assertEqual(response.status_code, 409)

    def insert_role_topic_fixtures(self):
        tree = json.loads((self.settings.content_dir / "ability-tree.json").read_text(encoding="utf-8"))
        for dimension in tree["dimensions"]:
            for topic in dimension["topics"]:
                for difficulty in ("easy", "medium"):
                    template = next(q for q in self.questions
                                    if q["dimension"] == dimension["id"] and q["difficulty"] == difficulty)
                    fixture = {**template, "id": f"fixture-topic-{topic['id'].replace('.', '-')}-{difficulty}",
                               "topicId": topic["id"], "topic": topic["name"]}
                    self.con.execute("INSERT INTO questions VALUES(?,?,?,?,?,?)",
                                     (fixture["id"], fixture["dimension"], fixture["status"], fixture["version"],
                                      dump(fixture), now_iso()))

    def test_new_roles_sample_only_their_topics_with_full_quotas(self):
        self.insert_role_topic_fixtures()
        roles = self.client.get("/api/catalog").json()["roles"]
        for role in roles:
            if role["id"] == "backend":
                continue
            with self.subTest(role=role["id"]):
                attempt = self.create(role["id"])
                row = self.row(attempt)
                snapshot = json.loads(row["questions_json"])
                self.assertEqual(attempt["roleName"], role["name"])
                self.assertEqual(len({q["id"] for q in snapshot}), 18)
                self.assertEqual(Counter((q["dimension"], q["difficulty"]) for q in snapshot),
                                 {(dim, level): count for dim in DIMENSION_IDS
                                  for level, count in (("easy", 2), ("medium", 1))})
                self.assertTrue(all(q["status"] == "published" and q["topicId"] in role["topicIds"][q["dimension"]]
                                    for q in snapshot))
                self.assertEqual(json.loads(row["role_json"])["weights"], role["weights"])
                self.complete(attempt)
                self.assertEqual(self.submit(attempt).status_code, 200)

    def test_missing_role_topic_quota_does_not_use_other_topics_or_untagged_questions(self):
        self.insert_role_topic_fixtures()
        frontend = next(role for role in self.app.state.catalog["roles"] if role["id"] == "frontend")
        for topic_id in frontend["topicIds"]["network"]:
            fixture_id = f"fixture-topic-{topic_id.replace('.', '-')}-medium"
            self.con.execute("UPDATE questions SET status='archived' WHERE id=?", (fixture_id,))
        response = self.client.post("/api/attempts", json={"roleId": "frontend"}, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertIn("该岗位知识点的已发布题库中计算机网络的medium题不足1道", response.json()["detail"])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)
        self.create("backend")

    def test_switching_roles_keeps_saved_reports(self):
        del self.app.dependency_overrides[get_report_builder]
        self.insert_role_topic_fixtures()
        reports = {}
        for role_id, expected in (("backend", 8.33), ("frontend", 12.5), ("algorithm", 10), ("qa", 7.5)):
            with self.subTest(role=role_id):
                attempt = self.create(role_id)
                row = self.row(attempt)
                snapshot = json.loads(row["questions_json"])
                answers = {
                    q["id"]: q["correct"] if q["dimension"] == "programming" and q["difficulty"] == "medium"
                    else ["D"]
                    for q in snapshot
                }
                self.assertEqual(self.save(attempt, answers).status_code, 200)

                response = self.submit(attempt)
                self.assertEqual(response.status_code, 200, response.text)
                report = response.json()
                self.assertEqual((report["roleId"], report["roleName"], report["score"]),
                                 (role_id, attempt["roleName"], expected))
                self.assertEqual(report["dimensions"][0]["score"], 33.33)
                self.assertEqual(report["modelVersion"], CURRENT_MODEL if role_id == "backend" else CURRENT_ROLE_MODEL)
                reports[report["id"]] = report

        history = self.client.get("/api/attempts/history").json()["items"]
        self.assertEqual({item["id"] for item in history}, set(reports))
        for item in history:
            report = reports[item["id"]]
            for field in ("roleId", "roleName", "score", "dimensions", "modelVersion"):
                self.assertEqual(item[field], report[field])
            filtered = self.client.get("/api/attempts/history", params={"roleId": item["roleId"]}).json()["items"]
            self.assertEqual(filtered, [item])
            self.assertEqual(self.client.get(f"/api/reports/{item['id']}").json(), report)
            self.assertEqual(self.submit(item).json(), report)

    def test_drafts_and_archived_never_replace_missing_published_layer(self):
        for status in ("draft", "archived"):
            with self.subTest(status=status):
                self.con.execute("UPDATE questions SET status=? WHERE id=?", (status, "fixture-os-medium-1"))
                response = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers)
                self.assertEqual(response.status_code, 503)
                self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_draft_only_bank_does_not_create_an_attempt(self):
        for question in self.questions:
            draft = {**question, "status": "draft", "sources": []}
            self.con.execute("UPDATE questions SET status='draft',content_json=? WHERE id=?",
                             (dump(draft), question["id"]))
        response = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_default_42_question_bank_supplies_blueprint(self):
        self.con.execute("DELETE FROM questions WHERE id LIKE 'fixture-%'")
        initialize(self.settings)
        attempt = self.create()
        snapshot = json.loads(self.row(attempt)["questions_json"])
        self.assertEqual(len({q["id"] for q in snapshot}), 18)
        self.assertEqual(Counter(q["difficulty"] for q in snapshot), {"easy": 9, "medium": 6, "hard": 3})

    def test_published_role_distribution(self):
        self.con.execute("DELETE FROM questions WHERE id LIKE 'fixture-%'")
        initialize(self.settings)
        for role in self.app.state.catalog["roles"]:
            attempt = self.create(role["id"])
            snapshot = json.loads(self.row(attempt)["questions_json"])
            hard = 3 if role["id"] == "backend" else 1
            self.assertEqual(Counter(q["difficulty"] for q in snapshot),
                             {"easy": 12 - hard, "medium": 6, "hard": hard})
            self.assertEqual(len({q["id"] for q in snapshot}), 18)
            for dimension in DIMENSION_IDS:
                group = [q for q in snapshot if q["dimension"] == dimension]
                self.assertEqual(len(group), 3)
                self.assertEqual(sum(q["difficulty"] == "medium" for q in group), 1)
                self.assertTrue(any(q["difficulty"] == "easy" for q in group))
                if role["topicIds"]:
                    self.assertTrue(all(q["topicId"] in role["topicIds"][dimension] for q in group))
            self.complete(attempt)
            self.assertEqual(self.submit(attempt).status_code, 200)

    def test_hard_questions_use_distinct_dimensions(self):
        self.con.execute("DELETE FROM questions WHERE id='fixture-os-easy-2'")
        for dimension in DIMENSION_IDS:
            question = next(q.copy() for q in self.questions if q["dimension"] == dimension)
            question.update(id=f"fixture-{dimension}-hard", difficulty="hard")
            self.con.execute("INSERT INTO questions VALUES(?,?,?,?,?,?)",
                             (question["id"], dimension, "published", 1, dump(question), now_iso()))
        attempt = self.create()
        snapshot = json.loads(self.row(attempt)["questions_json"])
        self.assertEqual(Counter(q["difficulty"] for q in snapshot), {"easy": 9, "medium": 6, "hard": 3})
        self.assertEqual(len({q["dimension"] for q in snapshot if q["difficulty"] == "hard"}), 3)

    def test_too_many_required_hard_slots_rejects_creation(self):
        for dimension in DIMENSION_IDS[:4]:
            self.con.execute("DELETE FROM questions WHERE id=?", (f"fixture-{dimension}-easy-2",))
            question = next(q.copy() for q in self.questions if q["dimension"] == dimension)
            question.update(id=f"fixture-{dimension}-hard", difficulty="hard")
            self.con.execute("INSERT INTO questions VALUES(?,?,?,?,?,?)",
                             (question["id"], dimension, "published", 1, dump(question), now_iso()))
        response = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_insufficient_easy_candidates_do_not_duplicate_a_question(self):
        self.con.execute("DELETE FROM questions WHERE id='fixture-os-easy-2'")
        response = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_existing_attempt_retains_old_blueprint_and_hard_snapshot(self):
        attempt = self.create()
        legacy = json.loads(self.row(attempt)["questions_json"])
        for dimension in DIMENSION_IDS:
            question = next(q for q in legacy if q["dimension"] == dimension and q["id"].endswith("easy-2"))
            question.update(id=f"legacy-{dimension}-hard", difficulty="hard")
        self.con.execute("UPDATE attempts SET questions_json=?,blueprint_version='2026.1' WHERE id=?",
                         (dump(legacy), attempt["id"]))
        self.con.execute("UPDATE questions SET status='archived'")
        self.assertEqual(self.create()["id"], attempt["id"])
        self.assertEqual(json.loads(self.row(attempt)["questions_json"]), legacy)
        self.complete(attempt)
        self.assertEqual(self.submit(attempt).status_code, 200)
        self.assertEqual(self.row(attempt)["blueprint_version"], "2026.1")
        self.assertEqual(Counter(q["difficulty"] for q in self.scorer.call_args.args[0]["questions"]),
                         {"easy": 6, "medium": 6, "hard": 6})

    def test_malformed_published_question_rejected_atomically(self):
        self.con.execute("UPDATE questions SET content_json='{}' WHERE id='fixture-os-medium-1'")
        response = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_draft_merge_clear_and_recover_in_new_client(self):
        attempt = self.create()
        first = next(q["id"] for q in attempt["questions"] if q["type"] == "single")
        second = next(q["id"] for q in attempt["questions"] if q["type"] == "multiple")
        self.assertEqual(self.save(attempt, {first: ["A"]}).status_code, 200)
        self.assertEqual(self.save(attempt, {second: ["B", "A"]}).json()["answers"], {first: ["A"], second: ["A", "B"]})
        response = self.save(attempt, {first: []})
        self.assertEqual(response.json()["answers"], {second: ["A", "B"]})
        with TestClient(self.app) as other:
            other.cookies.set("skillproof_session", "alice-session")
            restored = other.get(f"/api/attempts/{attempt['id']}").json()
        self.assertEqual(restored["answers"], {second: ["A", "B"]})
        self.assertEqual(restored["answeredCount"], 1)

    def test_invalid_answers_leave_all_saved_answers_unchanged(self):
        attempt = self.create()
        qid = attempt["questions"][0]["id"]
        self.save(attempt, {qid: ["A"]})
        for answers in ({qid: ["A", "B"]}, {qid: ["Z"]}, {qid: ["A", "A"]},
                        {qid: "A"}, {qid: None}, {qid: [], "not-in-attempt": ["A"]}):
            with self.subTest(answers=answers):
                self.assertEqual(self.save(attempt, answers).status_code, 422)
                self.assertEqual(json.loads(self.row(attempt)["answers_json"]), {qid: ["A"]})

    def test_uncertain_marks_persist_isolate_and_validate_ownership(self):
        first = self.create()
        q1, q2, q3 = (first["questions"][0]["id"], first["questions"][1]["id"], first["questions"][2]["id"])

        marked = self.save(first, {q1: ["A"]}, uncertain_marks=[q3, q1])
        self.assertEqual(marked.status_code, 200, marked.text)
        # Stored and returned in canonical question order.
        self.assertEqual(marked.json()["uncertainMarks"], [q1, q3])

        # Omitting uncertainMarks keeps existing persisted marks unchanged.
        answers_only = self.save(first, {q2: ["A"]})
        self.assertEqual(answers_only.status_code, 200, answers_only.text)
        self.assertEqual(answers_only.json()["uncertainMarks"], [q1, q3])

        # Unmarking one question removes only that mark.
        unmarked = self.save(first, {}, uncertain_marks=[q3])
        self.assertEqual(unmarked.status_code, 200, unmarked.text)
        self.assertEqual(unmarked.json()["uncertainMarks"], [q3])
        self.assertEqual(unmarked.json()["answers"], {q1: ["A"], q2: ["A"]})

        # Fresh client (new device / refresh) restores marks via GET and POST resume.
        with TestClient(self.app) as second_device:
            second_device.cookies.set("skillproof_session", "alice-session")
            restored = second_device.get(f"/api/attempts/{first['id']}").json()
            resumed = second_device.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers).json()
        self.assertEqual(restored["uncertainMarks"], [q3])
        self.assertEqual(resumed["uncertainMarks"], [q3])

        # Reject foreign, duplicate, blank, non-string, or oversized mark lists atomically.
        version_before = first["answersVersion"]
        for invalid in (
            ["not-in-attempt"], [q1, q1], [""], [" "], [123], [None],
            [f"q-{i}" for i in range(19)],
        ):
            with self.subTest(invalid=invalid):
                response = self.save(first, {q1: ["B"]}, uncertain_marks=invalid)
                self.assertEqual(response.status_code, 422, response.text)
                self.assertEqual(json.loads(self.row(first)["uncertain_marks_json"]), [q3])
                self.assertEqual(json.loads(self.row(first)["answers_json"]), {q1: ["A"], q2: ["A"]})
                self.assertEqual(self.row(first)["answers_version"], version_before)

        # Isolate marks across accounts: bob cannot access or modify alice's attempt and vice versa.
        with TestClient(self.app) as bob:
            bob.cookies.set("skillproof_session", "bob-session")
            bob_headers = {"X-CSRF-Token": "bob-csrf"}
            self.assertEqual(bob.get(f"/api/attempts/{first['id']}").status_code, 404)
            self.assertEqual(
                bob.put(
                    f"/api/attempts/{first['id']}/answers",
                    json={"answers": {}, "expectedVersion": first["answersVersion"], "uncertainMarks": [q1]},
                    headers=bob_headers,
                ).status_code,
                404,
            )
            bob_attempt = bob.post("/api/attempts", json={"roleId": "backend"}, headers=bob_headers).json()
            self.assertEqual(bob_attempt["uncertainMarks"], [])
            bob_q = bob_attempt["questions"][0]["id"]
            bob_saved = bob.put(
                f"/api/attempts/{bob_attempt['id']}/answers",
                json={"answers": {}, "expectedVersion": bob_attempt["answersVersion"], "uncertainMarks": [bob_q]},
                headers=bob_headers,
            )
            self.assertEqual(bob_saved.status_code, 200, bob_saved.text)
            self.assertEqual(bob_saved.json()["uncertainMarks"], [bob_q])
        self.assertEqual(self.client.get(f"/api/attempts/{first['id']}").json()["uncertainMarks"], [q3])

        # Submit first attempt, verify marks freeze and second attempt starts clean.
        self.complete(first)
        self.assertEqual(self.submit(first).status_code, 200)
        self.assertEqual(self.save(first, {}, uncertain_marks=[]).status_code, 409)
        self.assertEqual(self.client.get(f"/api/attempts/{first['id']}").json()["uncertainMarks"], [q3])

        second = self.create()
        self.assertNotEqual(second["id"], first["id"])
        self.assertEqual(second["uncertainMarks"], [])
        self.assertEqual(self.save(second, {}, uncertain_marks=[second["questions"][1]["id"]]).status_code, 200)
        self.assertEqual(self.client.get(f"/api/attempts/{first['id']}").json()["uncertainMarks"], [q3])

    def test_uncertain_marks_do_not_alter_scoring_or_weights(self):
        del self.app.dependency_overrides[get_report_builder]
        first = self.create()
        snapshot = json.loads(self.row(first)["questions_json"])
        answers = {
            q["id"]: q["correct"] if q["dimension"] in {"programming", "database"} else ["D"]
            for q in snapshot
        }
        self.assertEqual(self.save(first, answers, uncertain_marks=[q["id"] for q in snapshot[:5]]).status_code, 200)
        marked_report = self.submit(first).json()

        second = self.create()
        self.con.execute(
            "UPDATE attempts SET questions_json=?,role_json=? WHERE id=?",
            (dump(snapshot), self.row(first)["role_json"], second["id"]),
        )
        self.assertEqual(self.save(second, answers, uncertain_marks=[]).status_code, 200)
        unmarked_report = self.submit(second).json()

        for field in ("score", "correctCount", "questionCount", "modelVersion", "dimensions", "weakDimensions"):
            self.assertEqual(marked_report[field], unmarked_report[field])

    def test_other_user_cannot_read_save_or_submit(self):
        attempt = self.create()
        self.client.cookies.set("skillproof_session", "bob-session")
        self.headers = {"X-CSRF-Token": "bob-csrf"}
        self.assertEqual(self.client.get(f"/api/attempts/{attempt['id']}").status_code, 404)
        self.assertEqual(self.save(attempt, {}).status_code, 404)
        self.assertEqual(self.submit(attempt).status_code, 404)
        self.assertEqual(self.client.get("/api/attempts/missing").status_code, 404)
        self.assertEqual(self.row(attempt)["status"], "in_progress")

    def test_unfinished_submit_preserves_draft_and_never_scores(self):
        attempt = self.create()
        qid = attempt["questions"][0]["id"]
        self.save(attempt, {qid: ["A"]})
        self.assertEqual(self.submit(attempt).status_code, 422)
        row = self.row(attempt)
        self.assertEqual(json.loads(row["answers_json"]), {qid: ["A"]})
        self.assertEqual(row["status"], "in_progress")
        self.assertIsNone(row["submitted_at"])
        self.assertIsNone(row["report_json"])
        self.scorer.assert_not_called()

    def test_complete_submit_persists_report_time_and_model_together(self):
        attempt = self.create()
        self.complete(attempt)
        response = self.submit(attempt)
        self.assertEqual(response.status_code, 200, response.text)
        report, row = response.json(), self.row(attempt)
        self.assertEqual(row["status"], "submitted")
        self.assertEqual(row["submitted_at"], report["submittedAt"])
        self.assertEqual(row["model_version"], report["modelVersion"])
        self.assertEqual(json.loads(row["report_json"]), report)
        snapshot = self.scorer.call_args.args[0]
        self.assertEqual(snapshot["role"], json.loads(row["role_json"]))
        self.assertEqual(snapshot["questions"], json.loads(row["questions_json"]))

    def test_scoring_failure_rolls_back_and_keeps_saved_answers(self):
        attempt = self.create()
        answers = self.complete(attempt)
        self.scorer.side_effect = HTTPException(503, "test scorer unavailable")
        self.assertEqual(self.submit(attempt).status_code, 503)
        row = self.row(attempt)
        self.assertEqual(row["status"], "in_progress")
        self.assertEqual(json.loads(row["answers_json"]), answers)
        self.assertIsNone(row["report_json"])
        self.assertIsNone(row["submitted_at"])

    def test_t07_scoring_error_returns_422_and_preserves_draft(self):
        attempt = self.create()
        answers = self.complete(attempt)
        self.app.dependency_overrides.pop(get_report_builder)

        with patch("app.assessment_dependencies.build_report", side_effect=ScoringError("invalid snapshot")):
            response = self.submit(attempt)
        self.assertEqual(response.status_code, 422)
        row = self.row(attempt)
        self.assertEqual(row["status"], "in_progress")
        self.assertEqual(json.loads(row["answers_json"]), answers)
        self.assertIsNone(row["submitted_at"])
        self.assertIsNone(row["report_json"])

    def test_duplicate_submit_and_post_submit_edit(self):
        attempt = self.create()
        self.complete(attempt)
        first = self.submit(attempt)
        # A retry must work even if the scoring dependency subsequently fails.
        self.scorer.side_effect = HTTPException(503, "should never be called")
        self.assertEqual(self.submit(attempt).json(), first.json())
        self.assertEqual(self.scorer.call_count, 1)
        self.assertEqual(self.save(attempt, {}).status_code, 409)

    def test_concurrent_submit_scores_once(self):
        attempt = self.create()
        self.complete(attempt)
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: self.submit(attempt), range(2)))
        self.assertTrue(all(response.status_code == 200 for response in responses))
        self.assertEqual(responses[0].json(), responses[1].json())
        self.assertEqual(self.scorer.call_count, 1)

    def test_saved_snapshot_survives_current_bank_edits(self):
        attempt = self.create()
        self.complete(attempt)
        before = self.row(attempt)["questions_json"]
        self.con.execute("UPDATE questions SET content_json='{}',status='archived'")
        self.assertEqual(self.client.get(f"/api/attempts/{attempt['id']}").json()["questions"], attempt["questions"])
        self.assertEqual(self.submit(attempt).status_code, 200)
        self.assertEqual(dump(self.scorer.call_args.args[0]["questions"]), before)

    def test_new_attempt_after_submit_preserves_old_report_and_tracks_reuse(self):
        first = self.create()
        self.complete(first)
        report = self.submit(first).json()
        second = self.create()
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(json.loads(self.row(first)["report_json"]), report)
        self.assertEqual(self.row(second)["reused_question_count"], 18)

    def test_history_pages_preserve_order_filters_and_ownership(self):
        url = "/api/attempts/history"
        ids = []
        for _ in range(5):
            attempt = self.create()
            self.complete(attempt)
            self.assertEqual(self.submit(attempt).status_code, 200)
            ids.append(attempt["id"])
        self.con.execute("UPDATE attempts SET created_at=?", ("2026-01-01T00:00:00Z",))
        self.con.execute("UPDATE attempts SET user_id='bob' WHERE id=?", (ids.pop(),))
        self.con.execute("UPDATE attempts SET role_id='qa' WHERE id=?", (ids.pop(),))
        self.create()  # A draft must not contribute to the submitted count.
        filters = {"roleId": "backend", "status": "submitted"}
        full = self.client.get(url, params=filters).json()
        self.assertEqual(set(full), {"items"})
        self.assertEqual([r["id"] for r in full["items"]], sorted(ids, reverse=True))
        for offset in (0, 2, 4):
            page = self.client.get(url, params={**filters, "limit": 2, "offset": offset})
            self.assertEqual(page.json(), {"items": full["items"][offset:offset + 2],
                                           "total": 3, "limit": 2, "offset": offset})
        self.assertEqual(self.client.get(url, params={"limit": 1}).json()["total"], 5)
        self.client.cookies.set("skillproof_session", "bob-session")
        self.assertEqual(self.client.get(url, params={"limit": 1}).json()["total"], 1)
        self.client.cookies.clear()
        self.assertEqual(self.client.get(url, params={"limit": 1}).status_code, 401)

    def test_history_pagination_defaults_and_validation(self):
        url = "/api/attempts/history"
        for params, limit, offset in [({"limit": 100}, 100, 0), ({"offset": 3}, 20, 3)]:
            self.assertEqual(self.client.get(url, params=params).json(),
                             {"items": [], "total": 0, "limit": limit, "offset": offset})
        for params in ({"limit": 0}, {"limit": 101}, {"limit": "x"}, {"offset": -1},
                       {"offset": 2**63}, {"offset": "1.5"}):
            with self.subTest(params=params):
                response = self.client.get(url, params=params)
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json()["detail"]["errors"][0]["field"], "query." + next(iter(params)))

    def test_history_lists_owned_attempts_with_scores_filters_and_versions(self):
        url = "/api/attempts/history"
        self.assertEqual(self.client.get(url).json(), {"items": []})
        first_version = self.con.execute("SELECT bank_version FROM question_bank_state WHERE id=1").fetchone()[0]
        first = self.create()
        self.complete(first)
        report = self.submit(first).json()
        self.con.execute("UPDATE question_bank_state SET bank_version='9.0.0' WHERE id=1")
        second = self.create()

        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, response.text)
        draft, submitted = response.json()["items"]
        self.assertEqual((draft["id"], submitted["id"]), (second["id"], first["id"]))
        self.assertEqual(draft["status"], "in_progress")
        self.assertEqual(draft["questionBankVersion"], "9.0.0")
        for field in ("submittedAt", "reportId", "score", "dimensions"):
            self.assertIsNone(draft[field])
        self.assertEqual(draft["reusedQuestionCount"], 18)
        self.assertEqual(submitted["reportId"], report["id"])
        self.assertEqual(submitted["score"], report["score"])
        self.assertEqual(submitted["dimensions"], report["dimensions"])
        self.assertEqual(submitted["modelVersion"], report["modelVersion"])
        self.assertEqual(submitted["blueprintVersion"], self.row(first)["blueprint_version"])
        self.assertEqual(submitted["questionBankVersion"], first_version)
        self.assertEqual(
            self.client.get(url, params={"status": "submitted", "roleId": "backend"}).json(),
            {"items": [submitted]},
        )
        self.assertEqual(self.client.get(url, params={"roleId": "unknown"}).json(), {"items": []})
        self.assertEqual(self.client.get(url, params={"status": "unknown"}).status_code, 422)

        self.client.cookies.set("skillproof_session", "bob-session")
        self.assertEqual(self.client.get(url).json(), {"items": []})
        self.assertEqual(self.client.get(f"/api/reports/{first['id']}").status_code, 404)
        self.client.cookies.clear()
        self.assertEqual(self.client.get(url).status_code, 401)

    def test_history_keeps_other_rows_when_a_legacy_report_is_damaged(self):
        first = self.create()
        self.complete(first)
        report = self.submit(first).json()
        second = self.create()
        self.complete(second)
        self.submit(second)
        dimensions = report["dimensions"]
        damaged_reports = {
            "malformed JSON": "{",
            "missing dimension": dump({**report, "dimensions": dimensions[:-1]}),
            "duplicate dimension": dump({**report, "dimensions": [*dimensions, dimensions[0]]}),
            "overall score out of range": dump({**report, "score": 101}),
            "dimension score out of range": dump({
                **report, "dimensions": [{**dimensions[0], "score": -1}, *dimensions[1:]],
            }),
        }
        for case, damaged in damaged_reports.items():
            with self.subTest(case=case):
                self.con.execute(
                    "UPDATE attempts SET report_json=?,question_bank_version=NULL WHERE id=?",
                    (damaged, first["id"]),
                )
                response = self.client.get("/api/attempts/history")
                self.assertEqual(response.status_code, 200, response.text)
                valid, legacy = response.json()["items"]
                self.assertEqual(valid["id"], second["id"])
                self.assertEqual(valid["score"], 100)
                self.assertEqual(legacy["reportId"], first["id"])
                for field in ("score", "dimensions", "questionBankVersion"):
                    self.assertIsNone(legacy[field])
                detail = self.client.get(f"/api/reports/{first['id']}")
                self.assertEqual(detail.status_code, 500, detail.text)
                self.assertEqual(detail.json(), {"detail": "结果快照无效"})

    def test_unseen_candidates_are_preferred(self):
        first = self.create()
        self.complete(first)
        self.submit(first)
        extra = self.questions[0].copy()
        extra["id"] += "-new"
        self.con.execute("INSERT INTO questions VALUES(?,?,?,?,?,?)",
                         (extra["id"], extra["dimension"], "published", 1, dump(extra), now_iso()))
        second = self.create()
        self.assertIn(extra["id"], {q["id"] for q in second["questions"]})
        self.assertEqual(self.row(second)["reused_question_count"], 17)

    def test_nested_internal_metadata_never_leaks(self):
        attempt = self.create()
        questions = json.loads(self.row(attempt)["questions_json"])
        questions[0]["privateMetadata"] = "secret"
        questions[0]["options"][0]["isCorrect"] = True
        self.con.execute("UPDATE attempts SET questions_json=? WHERE id=?", (dump(questions), attempt["id"]))
        body = self.client.get(f"/api/attempts/{attempt['id']}").json()
        self.assertNotIn("privateMetadata", dump(body))
        self.assertNotIn("isCorrect", dump(body))

    def test_authentication_csrf_and_cross_site_rejection(self):
        for headers in ({}, {"X-CSRF-Token": "wrong"},
                        {**self.headers, "Origin": "https://untrusted.example"},
                        {**self.headers, "Sec-Fetch-Site": "cross-site"}):
            with self.subTest(headers=headers):
                response = self.client.post("/api/attempts", json={"roleId": "backend"}, headers=headers)
                self.assertEqual(response.status_code, 403)
        self.client.cookies.clear()
        self.assertEqual(self.client.post("/api/attempts", json={"roleId": "backend"}, headers=self.headers).status_code, 401)
        self.client.cookies.set("skillproof_session", "unrecognized")
        self.assertEqual(self.client.get("/api/attempts/missing").status_code, 401)
        self.client.cookies.set("skillproof_session", "alice-session")
        self.con.execute("UPDATE sessions SET expires_at=0 WHERE user_id='alice'")
        self.assertEqual(self.client.get("/api/attempts/missing").status_code, 401)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0], 0)

    def test_submit_rejects_stale_expected_version_and_preserves_draft(self):
        attempt = self.create()
        answers = self.complete(attempt)
        confirmed_version = attempt["answersVersion"]
        qid = attempt["questions"][0]["id"]
        other_option = next(opt["id"] for opt in attempt["questions"][0]["options"] if opt["id"] not in answers[qid])

        # Another session updates an answer after this client finished saving.
        updated = self.save(attempt, {qid: [other_option]})
        self.assertEqual(updated.status_code, 200, updated.text)
        latest_version = attempt["answersVersion"]
        self.assertEqual(latest_version, confirmed_version + 1)

        url = f"/api/attempts/{attempt['id']}/submit"
        stale = self.client.post(url, json={"expectedVersion": confirmed_version}, headers=self.headers)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(stale.json()["detail"]["code"], "answers_version_conflict")
        row = self.row(attempt)
        self.assertEqual(row["status"], "in_progress")
        self.assertIsNone(row["report_json"])
        self.scorer.assert_not_called()

        for bad_body in ({}, {"expectedVersion": -1}, {"expectedVersion": True},
                         {"expectedVersion": str(latest_version)}, {"expectedVersion": latest_version, "extra": 1}):
            with self.subTest(body=bad_body):
                invalid = self.client.post(url, json=bad_body, headers=self.headers)
                self.assertEqual(invalid.status_code, 422, invalid.text)

        submitted = self.client.post(url, json={"expectedVersion": latest_version}, headers=self.headers)
        self.assertEqual(submitted.status_code, 200, submitted.text)
        report = submitted.json()
        self.assertEqual(self.scorer.call_count, 1)
        # Duplicate submissions with latest, stale, or omitted version all stay idempotent.
        for kwargs in ({"json": {"expectedVersion": latest_version}},
                       {"json": {"expectedVersion": confirmed_version}},
                       {}):
            retry = self.client.post(url, headers=self.headers, **kwargs)
            self.assertEqual(retry.status_code, 200, retry.text)
            self.assertEqual(retry.json(), report)
        self.assertEqual(self.scorer.call_count, 1)
        self.assertEqual(self.save(attempt, {qid: answers[qid]}).status_code, 409)

    def test_submitted_report_review_and_wrongbook_match_confirmed_answers(self):
        del self.app.dependency_overrides[get_report_builder]
        self.insert_role_topic_fixtures()
        attempt = self.create("frontend")
        snapshot = json.loads(self.row(attempt)["questions_json"])
        all_correct = {q["id"]: q["correct"] for q in snapshot}
        self.assertEqual(self.save(attempt, all_correct).status_code, 200)
        version_all_correct = attempt["answersVersion"]

        # Another device flips question 1 to a wrong option before submission.
        first_q = snapshot[0]
        wrong_option = [opt["id"] for opt in first_q["options"] if opt["id"] not in first_q["correct"]][:1]
        self.assertEqual(self.save(attempt, {first_q["id"]: wrong_option}).status_code, 200)
        version_with_wrong = attempt["answersVersion"]

        url = f"/api/attempts/{attempt['id']}/submit"
        self.assertEqual(
            self.client.post(url, json={"expectedVersion": version_all_correct}, headers=self.headers).status_code,
            409,
        )
        self.assertEqual(self.client.get("/api/wrong-questions").json()["total"], 0)

        submitted = self.client.post(url, json={"expectedVersion": version_with_wrong}, headers=self.headers)
        self.assertEqual(submitted.status_code, 200, submitted.text)
        report = submitted.json()
        self.assertEqual(report["correctCount"], 17)
        review = self.client.get(f"/api/attempts/{attempt['id']}/review").json()
        self.assertEqual(review["questions"][0]["selected"], wrong_option)
        self.assertFalse(review["questions"][0]["isCorrect"])
        wrong_list = self.client.get("/api/wrong-questions", params={"status": "all"}).json()
        self.assertEqual(wrong_list["total"], 1)
        wrong_detail = self.client.get(f"/api/wrong-questions/{wrong_list['items'][0]['id']}").json()
        self.assertEqual(wrong_detail["questionId"], first_q["id"])
        self.assertEqual(wrong_detail["originalAnswer"], wrong_option)


if __name__ == "__main__":
    unittest.main()
