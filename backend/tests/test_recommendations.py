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
        full_body = self.client.get(f'/api/reports/{full["id"]}/recommendations').json()
        self.assertEqual(full_body["items"], [])
        self.assertEqual(full_body["wrongCount"], 0)
        self.assertEqual(full_body["matchedWrongCount"], 0)
        self.assertEqual(full_body["unmatchedQuestionNumbers"], [])

        weak = self.submit(self.create_attempt(), [0] * 6)
        self.resources.write_text("[]", encoding="utf-8")
        weak_body = self.client.get(f'/api/reports/{weak["id"]}/recommendations').json()
        self.assertEqual(weak_body["items"], [])
        self.assertEqual(weak_body["wrongCount"], 18)
        self.assertEqual(weak_body["matchedWrongCount"], 0)
        self.assertEqual(weak_body["unmatchedQuestionNumbers"], list(range(1, 19)))

    def test_partial_match_version_change_and_insufficient_practice(self):
        attempt = self.create_attempt()
        self.submit(attempt, [0] * 6)
        path = f'/api/reports/{attempt["id"]}/recommendations'
        with closing(connect(self.settings)) as con:
            questions = json.loads(
                con.execute("SELECT questions_json FROM attempts WHERE id=?", (attempt["id"],)).fetchone()[0]
            )
            # Keep 3 wrong questions in the snapshot to exercise matched, unmatched, and version-mismatched cases.
            q1, q2, q3 = questions[0], questions[1], questions[2]
            wrong_answers = {
                q["id"]: [next(opt["id"] for opt in q["options"] if opt["id"] not in q["correct"])]
                for q in (q1, q2, q3)
            }
            con.execute(
                "UPDATE attempts SET questions_json=?, answers_json=? WHERE id=?",
                (json.dumps([q1, q2, q3]), json.dumps(wrong_answers), attempt["id"]),
            )
            # Insert a practice candidate whose DB version will later change.
            practice_q = {**q1, "id": "ver-check-practice", "type": "single", "correct": ["A"]}
            con.execute(
                "INSERT INTO questions VALUES(?,?,?,?,?,?)",
                (practice_q["id"], practice_q["dimension"], "published", practice_q["version"],
                 json.dumps(practice_q), "2026-01-01T00:00:00Z"),
            )

        template = json.loads(self.resources.read_text(encoding="utf-8"))[0]
        # q1 matches with valid version + practice; q2 has no resource; q3 has mismatched version.
        entries = [
            {
                **template,
                "topicId": q1["topicId"],
                "topic": q1["topic"],
                "title": "命中考点资源",
                "questions": {q1["id"]: q1["version"]},
                "practiceIds": {practice_q["id"]: practice_q["version"]},
            },
            {
                **template,
                "topicId": q3["topicId"],
                "topic": q3["topic"],
                "title": "版本不匹配资源",
                "questions": {q3["id"]: q3["version"] + 1},
                "practiceIds": {},
            },
        ]
        self.resources.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")

        partial = self.client.get(path).json()
        self.assertEqual(partial["wrongCount"], 3)
        self.assertEqual(partial["matchedWrongCount"], 1)
        self.assertEqual(partial["unmatchedQuestionNumbers"], [2, 3])
        self.assertEqual(len(partial["items"]), 1)
        self.assertEqual(partial["items"][0]["resources"][0]["questionNumbers"], [1])
        self.assertEqual(partial["items"][0]["resources"][0]["practice"]["id"], practice_q["id"])

        # Bump practice question version in DB: resource stays matched, but practice becomes unavailable.
        with closing(connect(self.settings)) as con:
            updated_practice = {**practice_q, "version": practice_q["version"] + 1}
            con.execute(
                "UPDATE questions SET version=?, content_json=? WHERE id=?",
                (updated_practice["version"], json.dumps(updated_practice), practice_q["id"]),
            )
        after_practice_bump = self.client.get(path).json()
        self.assertEqual(after_practice_bump["matchedWrongCount"], 1)
        self.assertEqual(after_practice_bump["unmatchedQuestionNumbers"], [2, 3])
        self.assertNotIn("practice", after_practice_bump["items"][0]["resources"][0])
        stale_post = self.client.post(
            path + "/practice",
            headers=self.headers,
            json={"questionId": practice_q["id"], "version": practice_q["version"], "selected": "A"},
        )
        self.assertEqual(stale_post.status_code, 409)

        # Bump q1 version in resources: all 3 wrong questions become unmatched.
        entries[0]["questions"] = {q1["id"]: q1["version"] + 1}
        self.resources.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
        none_matched = self.client.get(path).json()
        self.assertEqual(none_matched["items"], [])
        self.assertEqual(none_matched["wrongCount"], 3)
        self.assertEqual(none_matched["matchedWrongCount"], 0)
        self.assertEqual(none_matched["unmatchedQuestionNumbers"], [1, 2, 3])

    def test_same_topic_resources_aggregate_and_sort_by_topic_wrong_count(self):
        attempt = self.create_attempt()
        self.submit(attempt, [0] * 6)
        path = f'/api/reports/{attempt["id"]}/recommendations'
        with closing(connect(self.settings)) as con:
            all_published = [
                json.loads(r[0])
                for r in con.execute("SELECT content_json FROM questions WHERE status='published'")
            ]
            # Pick 3 distinct questions from os.file-organization and 3 questions from other topics.
            same_topic_qs = [q for q in all_published if q["topicId"] == "os.file-organization"][:3]
            self.assertEqual(len(same_topic_qs), 3)
            other_topics: list[dict] = []
            seen_topics = {"os.file-organization"}
            for q in all_published:
                if q["topicId"] not in seen_topics:
                    seen_topics.add(q["topicId"])
                    other_topics.append(q)
                if len(other_topics) == 3:
                    break
            self.assertEqual(len(other_topics), 3)

            # Order in snapshot:
            # 1: other_topics[0], 2: same_topic_qs[0], 3: same_topic_qs[1],
            # 4: other_topics[1], 5: same_topic_qs[2], 6: other_topics[2]
            snapshot_qs = [
                other_topics[0],
                same_topic_qs[0],
                same_topic_qs[1],
                other_topics[1],
                same_topic_qs[2],
                other_topics[2],
            ]
            wrong_answers = {
                q["id"]: [next(opt["id"] for opt in q["options"] if opt["id"] not in q["correct"])]
                for q in snapshot_qs
            }
            con.execute(
                "UPDATE attempts SET questions_json=?, answers_json=? WHERE id=?",
                (json.dumps(snapshot_qs), json.dumps(wrong_answers), attempt["id"]),
            )

            # Add one shared practice candidate for os.file-organization to ensure no duplicate assignment.
            shared_practice = {
                **same_topic_qs[0],
                "id": "topic-agg-practice-1",
                "type": "single",
                "correct": ["A"],
            }
            con.execute(
                "INSERT INTO questions VALUES(?,?,?,?,?,?)",
                (
                    shared_practice["id"],
                    shared_practice["dimension"],
                    "published",
                    shared_practice["version"],
                    json.dumps(shared_practice),
                    "2026-01-01T00:00:00Z",
                ),
            )

        template = json.loads(self.resources.read_text(encoding="utf-8"))[0]
        entries = [
            {
                **template,
                "topicId": same_topic_qs[2]["topicId"],
                "topic": same_topic_qs[2]["topic"],
                "title": "同考点资料C（第5题）",
                "url": "https://example.org/topic-c",
                "questions": {same_topic_qs[2]["id"]: same_topic_qs[2]["version"]},
                "practiceIds": {shared_practice["id"]: shared_practice["version"]},
            },
            {
                **template,
                "topicId": same_topic_qs[0]["topicId"],
                "topic": same_topic_qs[0]["topic"],
                "title": "同考点资料A（第2、3题）",
                "url": "https://example.org/topic-a",
                "questions": {
                    same_topic_qs[0]["id"]: same_topic_qs[0]["version"],
                    same_topic_qs[1]["id"]: same_topic_qs[1]["version"],
                },
                "practiceIds": {shared_practice["id"]: shared_practice["version"]},
            },
            {
                **template,
                "topicId": other_topics[0]["topicId"],
                "topic": other_topics[0]["topic"],
                "title": "其他考点1",
                "url": "https://example.org/other-1",
                "questions": {other_topics[0]["id"]: other_topics[0]["version"]},
                "practiceIds": {},
            },
            {
                **template,
                "topicId": other_topics[1]["topicId"],
                "topic": other_topics[1]["topic"],
                "title": "其他考点2",
                "url": "https://example.org/other-2",
                "questions": {other_topics[1]["id"]: other_topics[1]["version"]},
                "practiceIds": {},
            },
            {
                **template,
                "topicId": other_topics[2]["topicId"],
                "topic": other_topics[2]["topic"],
                "title": "其他考点3",
                "url": "https://example.org/other-3",
                "questions": {other_topics[2]["id"]: other_topics[2]["version"]},
                "practiceIds": {},
            },
        ]
        self.resources.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")

        body = self.client.get(path).json()
        self.assertEqual(body["wrongCount"], 6)
        self.assertEqual(body["matchedWrongCount"], 6)
        self.assertEqual(body["unmatchedQuestionNumbers"], [])
        # 4 distinct topics instead of 5 separate items; os.file-organization (3 wrong) ranks first.
        self.assertEqual(len(body["items"]), 4)
        first_group = body["items"][0]
        self.assertEqual(first_group["id"], "os")
        self.assertEqual(
            [r["title"] for r in first_group["resources"]],
            ["同考点资料A（第2、3题）", "同考点资料C（第5题）"],
        )
        self.assertEqual(
            [r["questionNumbers"] for r in first_group["resources"]],
            [[2, 3], [5]],
        )
        # Practice is assigned once to the higher-ranked resource, not duplicated within the same topic.
        self.assertEqual(first_group["resources"][0]["practice"]["id"], shared_practice["id"])
        self.assertNotIn("practice", first_group["resources"][1])
        # Remaining topics stay ordered by earliest wrong question number (1, 4, 6).
        self.assertEqual(
            [item["resources"][0]["title"] for item in body["items"][1:]],
            ["其他考点1", "其他考点2", "其他考点3"],
        )

    def test_catalog_mappings_match_published_questions_versions_and_topics(self):
        questions = json.loads((self.settings.content_dir / "questions.json").read_text(encoding="utf-8"))
        qmap = {q["id"]: q for q in questions}
        entries = json.loads(self.resources.read_text(encoding="utf-8"))
        seen_questions = set()
        for entry in entries:
            self.assertTrue(entry["questions"], f"Empty questions map in {entry['title']}")
            for qid, ver in entry["questions"].items():
                self.assertIn(qid, qmap)
                self.assertNotIn(qid, seen_questions, f"Duplicate question mapping: {qid}")
                seen_questions.add(qid)
                question = qmap[qid]
                self.assertEqual(question["status"], "published")
                self.assertEqual(question["version"], ver)
                self.assertEqual(question["topicId"], entry["topicId"])
            for pid, ver in entry["practiceIds"].items():
                self.assertIn(pid, qmap)
                practice = qmap[pid]
                self.assertEqual(practice["status"], "published")
                self.assertEqual(practice["type"], "single")
                self.assertEqual(practice["version"], ver)
                self.assertEqual(practice["topicId"], entry["topicId"])
        self.assertGreater(len(seen_questions), 27)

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
