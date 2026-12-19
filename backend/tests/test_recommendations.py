"""Exercise report-based learning suggestions through real sessions and submissions."""

import json
import unittest
from contextlib import closing
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from app.api_assessments import sample_questions
from app.catalog import DIMENSION_IDS
from app.config import Settings
from app.db import connect
from app.main import create_app
from app.recommendations import read_resources


class RecommendationTests(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        content = directory / "content"
        defaults = Settings()
        copytree(defaults.content_dir, content)
        self.resources = content / "learning-resources.json"
        self.settings = Settings(
            database_path=directory / "test.sqlite3",
            content_dir=content, environment="development", cookie_secure=False,
            allowed_hosts=("testserver",), origin=None,
        )
        self.app = create_app(self.settings)
        self.client = self.enterContext(TestClient(self.app))
        self.headers = self.register(self.client, "owner")

    def register(self, client, name):
        response = client.post("/api/auth/register", json={
            "email": f"{name}@example.invalid",
            "name": name,
            "password": "recommendation-test-password",
        })
        self.assertEqual(response.status_code, 201, response.text)
        return {"X-CSRF-Token": response.json()["csrfToken"]}

    def create_attempt(self):
        response = self.client.post("/api/attempts", headers=self.headers, json={"roleId": "backend"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def submit(self, attempt, correct_counts):
        with closing(connect(self.settings)) as con:
            snapshot = con.execute(
                "SELECT questions_json FROM attempts WHERE id=?", (attempt["id"],),
            ).fetchone()[0]
        remaining = dict(zip(DIMENSION_IDS, correct_counts, strict=True))
        answers = {}
        for question in json.loads(snapshot):
            dimension = question["dimension"]
            if remaining[dimension]:
                answers[question["id"]] = question["correct"]
                remaining[dimension] -= 1
            else:
                wrong = next(option["id"] for option in question["options"]
                             if option["id"] not in question["correct"])
                answers[question["id"]] = [wrong]
        url = f'/api/attempts/{attempt["id"]}'
        saved = self.client.put(
            f"{url}/answers", headers=self.headers,
            json={"answers": answers, "expectedVersion": attempt["answersVersion"]},
        )
        self.assertEqual(saved.status_code, 200, saved.text)
        response = self.client.post(f"{url}/submit", headers=self.headers)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_all_six_dimensions_have_resources_with_ability_tree_topics(self):
        tree = json.loads((self.settings.content_dir / "ability-tree.json").read_text(encoding="utf-8"))
        catalog = read_resources(self.resources)
        self.assertEqual(set(catalog), set(DIMENSION_IDS))
        for dimension in tree["dimensions"]:
            self.assertTrue(dimension["description"])
            topics = {topic["id"]: topic["name"] for topic in dimension["topics"]}
            resources = catalog[dimension["id"]]
            self.assertGreaterEqual(len(resources), 2)
            self.assertEqual(len({item["title"] for item in resources}), len(resources))
            for resource in resources:
                self.assertEqual(topics[resource["topicId"]], resource["topic"])

    def test_only_wrong_questions_match_and_practice_is_independent(self):
        attempt = self.create_attempt()
        self.submit(attempt, [0] * 6)
        url = f'/api/reports/{attempt["id"]}'
        before = self.client.get(url).json()
        with closing(connect(self.settings)) as con:
            questions = json.loads(con.execute("SELECT questions_json FROM attempts WHERE id=?", (attempt["id"],)).fetchone()[0])
            extra = {**questions[0], "id": "same-topic-practice", "type": "single", "correct": ["A"]}
            con.execute("INSERT INTO questions VALUES(?,?,?,?,?,?)",
                        (extra["id"], extra["dimension"], "published", extra["version"],
                         json.dumps(extra), "2026-01-01T00:00:00Z"))
        resource = json.loads(self.resources.read_text(encoding="utf-8"))[0]
        resource.update(topicId=questions[0]["topicId"], questions={questions[0]["id"]: questions[0]["version"]},
                        practiceIds={extra["id"]: extra["version"]})
        self.resources.write_text(json.dumps([resource]), encoding="utf-8")
        path = url + "/recommendations"
        item = self.client.get(path).json()["items"][0]["resources"][0]
        self.assertEqual(item["questionNumbers"], [1])
        self.assertNotIn("correct", item["practice"])
        body = {"questionId": extra["id"], "version": extra["version"], "selected": extra["correct"][0]}
        self.assertEqual(self.client.post(path + "/practice", json=body).status_code, 403)
        for _ in range(2):
            result = self.client.post(path + "/practice", headers=self.headers, json=body)
            self.assertTrue(result.json()["isCorrect"])
        self.assertEqual(self.client.get(url).json(), before)
        with closing(connect(self.settings)) as con:
            self.assertEqual(con.execute("SELECT count(*) FROM learning_practice").fetchone()[0], 1)
        invalid = self.client.post(path + "/practice", headers=self.headers, json={**body, "selected": "invalid"})
        self.assertEqual(invalid.status_code, 422)
        with TestClient(self.app) as other:
            headers = self.register(other, "second")
            self.assertEqual(other.post(path + "/practice", headers=headers, json=body).status_code, 404)
        active = self.create_attempt()
        with closing(connect(self.settings)) as con:
            con.execute("UPDATE attempts SET questions_json=? WHERE id=?", (json.dumps([extra]), active["id"]))
        hidden = self.client.get(path).json()["items"][0]["resources"][0]
        self.assertNotIn("practice", hidden)
        self.assertEqual(self.client.post(path + "/practice", headers=self.headers, json=body).status_code, 409)
        resource["practiceIds"] = {"missing": 1, questions[0]["id"]: questions[0]["version"]}
        self.resources.write_text(json.dumps([resource]), encoding="utf-8")
        self.assertNotIn("practice", self.client.get(path).json()["items"][0]["resources"][0])
        resource["questions"] = []
        self.resources.write_text(json.dumps([resource]), encoding="utf-8")
        self.assertEqual(self.client.get(path).status_code, 503)
        self.resources.write_text("[]", encoding="utf-8")
        body["questionId"] = questions[0]["id"]
        self.assertEqual(self.client.post(path + "/practice", headers=self.headers, json=body).status_code, 409)

    def test_practice_avoidance_and_same_stratum_fallback(self):
        with closing(connect(self.settings)) as con:
            uid = con.execute("SELECT id FROM users").fetchone()[0]
            # This test needs two easy slots regardless of random hard-dimension choices.
            con.execute("UPDATE questions SET status='archived' WHERE dimension='algorithms' "
                        "AND json_extract(content_json, '$.difficulty')='hard'")
            eligible = [q["id"] for q in (json.loads(r[0]) for r in con.execute(
                "SELECT content_json FROM questions WHERE status='published'"
            )) if q["dimension"] == "algorithms" and q["difficulty"] == "easy"]
            con.executemany("INSERT INTO learning_practice VALUES(?,?)", [(uid, k) for k in eligible[2:]])
            questions, reused = sample_questions(con, uid, None)
            self.assertEqual({q["id"] for q in questions} & set(eligible), set(eligible[:2]))
            con.execute("INSERT INTO learning_practice VALUES(?,?)", (uid, eligible[1]))
            questions, reused = sample_questions(con, uid, None)
            self.assertIn(eligible[0], {q["id"] for q in questions})
            self.assertEqual(len({q["id"] for q in questions} & set(eligible)), 2)
            self.assertEqual(reused, 0)

    def test_database_constraints_excludes_referential_actions(self):
        attempt = self.create_attempt()
        self.submit(attempt, [0] * 6)
        path = f'/api/reports/{attempt["id"]}/recommendations'
        with closing(connect(self.settings)) as con:
            question = con.execute("SELECT content_json FROM questions WHERE id='SP5-DB-002'").fetchone()[0]
            con.execute("UPDATE attempts SET questions_json=?, answers_json=? WHERE id=?",
                        (json.dumps([json.loads(question)]), json.dumps({"SP5-DB-002": ["B"]}), attempt["id"]))
        entries = json.loads(self.resources.read_text(encoding="utf-8"))
        resource = next(r for r in entries if r["topicId"] == "database.constraints")
        self.assertEqual(resource["practiceIds"], {})
        resource["practiceIds"] = {"FCC-SQL-020": 1}
        self.resources.write_text(json.dumps(entries), encoding="utf-8")
        item = self.client.get(path).json()["items"][0]["resources"][0]
        self.assertEqual(item["topicId"], "database.constraints")
        self.assertNotIn("practice", item)
        response = self.client.post(path + "/practice", headers=self.headers,
                                    json={"questionId": "FCC-SQL-020", "version": 1, "selected": "C"})
        self.assertEqual(response.status_code, 409)

    def test_no_resources_and_full_score_return_empty(self):
        full = self.submit(self.create_attempt(), [3] * 6)
        self.assertEqual(self.client.get(f'/api/reports/{full["id"]}/recommendations').json()["items"], [])
        weak = self.submit(self.create_attempt(), [0] * 6)
        self.resources.write_text("[]", encoding="utf-8")
        self.assertEqual(self.client.get(f'/api/reports/{weak["id"]}/recommendations').json()["items"], [])

    def test_requires_login_ownership_and_submitted_result(self):
        attempt = self.create_attempt()
        url = f'/api/reports/{attempt["id"]}/recommendations'
        self.assertEqual(self.client.get(url).status_code, 409)
        self.assertEqual(self.client.get("/api/reports/missing/recommendations").status_code, 404)
        self.submit(attempt, [2] * 6)
        with TestClient(self.app) as other:
            self.assertEqual(other.get(url).status_code, 401)
            self.register(other, "other")
            self.assertEqual(other.get(url).status_code, 404)

    def test_unavailable_resources_do_not_block_submission_or_report(self):
        self.resources.unlink()
        report = self.submit(self.create_attempt(), [2] * 6)
        url = f'/api/reports/{report["id"]}'
        self.assertEqual(self.client.get(f"{url}/recommendations").status_code, 503)
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), report)
