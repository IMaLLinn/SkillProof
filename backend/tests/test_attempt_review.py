"""Exercise assessment review through real sessions and submitted snapshots."""

import json
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from assessment_fixtures import DIMENSIONS, write_assessment_bank
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import connect, dump
from app.main import create_app


class AttemptReviewTests(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        content = directory / "content"
        write_assessment_bank(content)
        self.settings = Settings(database_path=directory / "review.sqlite3", content_dir=content)
        self.client = self.enterContext(TestClient(create_app(self.settings)))
        self.headers = self.register(self.client, "owner")
        created = self.client.post("/api/attempts", headers=self.headers, json={"roleId": "backend"})
        self.assertEqual(created.status_code, 200, created.text)
        self.attempt = created.json()
        self.url = f"/api/attempts/{self.attempt['id']}"

    def register(self, client, name):
        response = client.post("/api/auth/register", json={
            "email": f"{name}@example.invalid", "name": name, "password": "attempt-review-password",
        })
        self.assertEqual(response.status_code, 201, response.text)
        return {"X-CSRF-Token": response.json()["csrfToken"]}

    def submit(self, uncertain_marks=None):
        answers = {
            f"{dimension}-{suffix}": selected
            for dimension, _ in DIMENSIONS
            for suffix, selected in (("easy-1", ["A"]), ("easy-2", ["B"]), ("medium", ["C", "A"]))
        }
        answers.update({
            "programming-medium": ["A"],
            "algorithms-medium": ["A", "B", "C"],
            "database-easy-1": ["D"],
        })
        payload = {"answers": answers, "expectedVersion": self.attempt["answersVersion"]}
        if uncertain_marks is not None:
            payload["uncertainMarks"] = uncertain_marks
        saved = self.client.put(f"{self.url}/answers", headers=self.headers, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.attempt["answersVersion"] = saved.json()["answersVersion"]
        submitted = self.client.post(f"{self.url}/submit", headers=self.headers)
        self.assertEqual(submitted.status_code, 200, submitted.text)
        return submitted.json()

    def read_review(self, attempt_id=None):
        response = self.client.get(f"/api/attempts/{attempt_id or self.attempt['id']}/review")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return response.json()

    def test_reviews_submitted_questions_in_original_order_with_exact_set_grading(self):
        attempt_id = self.attempt["id"]
        with closing(connect(self.settings)) as con:
            questions = json.loads(con.execute("SELECT questions_json FROM attempts WHERE id=?", (attempt_id,)).fetchone()[0])
            next(q for q in questions if q["id"] == "network-medium")["correct"] = ["C", "A"]
            con.execute("UPDATE attempts SET questions_json=? WHERE id=?", (dump(questions), attempt_id))
        report = self.submit()
        review = self.read_review()
        self.assertEqual(review["id"], report["id"])
        questions = review["questions"]
        self.assertEqual([q["id"] for q in questions], [q["id"] for q in self.attempt["questions"]])
        for question, public in zip(questions, self.attempt["questions"], strict=True):
            self.assertEqual({key: question[key] for key in public}, public)
            self.assertEqual(set(question), set(public) | {"selected", "correct", "isCorrect", "isUncertain", "explanation"})
            self.assertFalse(question["isUncertain"])
        wrong = {q["id"]: q["selected"] for q in questions if not q["isCorrect"]}
        self.assertEqual(len(wrong), report["questionCount"] - report["correctCount"])
        self.assertEqual(wrong, {
            "programming-medium": ["A"], "algorithms-medium": ["A", "B", "C"], "database-easy-1": ["D"],
        })
        by_id = {q["id"]: q for q in questions}
        self.assertEqual(by_id["programming-medium"]["correct"], ["A", "C"])
        self.assertEqual(by_id["network-medium"]["selected"], ["A", "C"])
        self.assertEqual(by_id["network-medium"]["correct"], ["C", "A"])
        self.assertTrue(by_id["network-medium"]["isCorrect"])
        self.assertEqual(by_id["programming-medium"]["explanation"], "固定答案仅用于自动化流程测试。")

    def test_rejects_pending_review_and_keeps_draft_question_fields_private(self):
        self.assertEqual(self.client.get(f"{self.url}/review").status_code, 409)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.text)
        for body in (self.attempt, response.json()):
            for question in body["questions"]:
                self.assertEqual(set(question), {"id", "dimension", "type", "stem", "options"})
                for option in question["options"]:
                    self.assertEqual(set(option), {"id", "text"})

    def test_rejects_other_accounts_and_unauthenticated_requests(self):
        self.submit()
        with TestClient(self.client.app) as other:
            self.assertEqual(other.get(f"{self.url}/review").status_code, 401)
            self.register(other, "other")
            self.assertEqual(other.get(f"{self.url}/review").status_code, 404)
        self.assertEqual(self.client.get("/api/attempts/missing/review").status_code, 404)

    def test_history_review_survives_question_bank_updates(self):
        self.submit()
        before = self.read_review()
        question_id = "programming-medium"
        with closing(connect(self.settings)) as con:
            current = json.loads(con.execute("SELECT content_json FROM questions WHERE id=?", (question_id,)).fetchone()[0])
            current.update(stem="替换后的题干", correct=["B", "D"], explanation="新版题库的解析。", version=2)
            con.execute("UPDATE questions SET content_json=?,version=2 WHERE id=?", (dump(current), question_id))
        history = self.client.get("/api/attempts/history?status=submitted")
        self.assertEqual(history.status_code, 200, history.text)
        report_id = history.json()["items"][0]["reportId"]
        self.assertEqual(report_id, before["id"])
        self.assertEqual(self.client.get(f"/api/reports/{report_id}").status_code, 200)
        self.assertEqual(self.read_review(report_id), before)

    def test_legacy_submitted_snapshot_may_lack_explanation(self):
        self.submit()
        with closing(connect(self.settings)) as con:
            attempt_id = self.attempt["id"]
            questions = json.loads(con.execute("SELECT questions_json FROM attempts WHERE id=?", (attempt_id,)).fetchone()[0])
            del questions[0]["explanation"]
            con.execute("UPDATE attempts SET questions_json=? WHERE id=?", (dump(questions), attempt_id))
        review = self.read_review()["questions"]
        self.assertIsNone(review[0]["explanation"])
        self.assertTrue(review[1]["explanation"])
        self.assertFalse(review[0]["isUncertain"])

    def test_review_preserves_uncertain_marks_and_distinguishes_categories(self):
        # First mark 3 questions, then unmark one before submitting.
        initial = self.client.put(
            f"{self.url}/answers",
            headers=self.headers,
            json={
                "answers": {},
                "expectedVersion": self.attempt["answersVersion"],
                "uncertainMarks": ["programming-easy-1", "programming-medium", "algorithms-easy-1"],
            },
        )
        self.assertEqual(initial.status_code, 200, initial.text)
        self.attempt["answersVersion"] = initial.json()["answersVersion"]

        report = self.submit(uncertain_marks=["programming-easy-1", "programming-medium"])
        review = self.read_review()
        by_id = {q["id"]: q for q in review["questions"]}

        # Uncertain but correct
        self.assertTrue(by_id["programming-easy-1"]["isUncertain"])
        self.assertTrue(by_id["programming-easy-1"]["isCorrect"])
        # Uncertain and wrong
        self.assertTrue(by_id["programming-medium"]["isUncertain"])
        self.assertFalse(by_id["programming-medium"]["isCorrect"])
        # Plain wrong (not marked uncertain)
        self.assertFalse(by_id["database-easy-1"]["isUncertain"])
        self.assertFalse(by_id["database-easy-1"]["isCorrect"])
        # Unmarked before submission stays False
        self.assertFalse(by_id["algorithms-easy-1"]["isUncertain"])
        self.assertTrue(by_id["algorithms-easy-1"]["isCorrect"])
        # Report score reflects only exact correctness, unaffected by marks.
        self.assertEqual(report["correctCount"], 15)
        self.assertEqual(report["questionCount"], 18)
