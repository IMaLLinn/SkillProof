"""Match learning resources to incorrect answers in a submitted assessment."""

import json
import logging
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from .api_assessments import owned_attempt, question_view
from .catalog import DIMENSION_IDS
from .db import transaction
from .reports import read_report
from .security import Principal, get_db, require_user
from .url_validation import https_url

router = APIRouter(prefix="/api", tags=["reports"])
LOGGER = logging.getLogger("skillproof")
RESOURCE_FIELDS = ("topicId", "topic", "title", "summary", "source", "url")


def read_resources(path: Path) -> dict[str, list[dict]]:
    """Read the optional catalog only when the recommendations endpoint is called."""
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            raise ValueError("Expected a resource list")

        by_dimension: dict[str, list[dict]] = {}
        for entry in entries:
            if not isinstance(entry, dict) or any(
                not isinstance(entry.get(field), str) or not entry[field].strip()
                for field in RESOURCE_FIELDS
            ):
                raise ValueError("Incomplete learning resource")
            dimension, separator, topic = entry["topicId"].partition(".")
            if not separator or not topic or dimension not in DIMENSION_IDS:
                raise ValueError("Unknown learning resource dimension")
            https_url(entry["url"])
            for key in ("questions", "practiceIds"):
                if not isinstance(entry.get(key), dict) or any(
                    type(v) is not int for v in entry[key].values()
                ):
                    raise ValueError("Invalid question mapping")
            by_dimension.setdefault(dimension, []).append(
                entry
            )
        return by_dimension
    except (OSError, ValueError) as exc:
        LOGGER.warning("Learning resources unavailable: %s", type(exc).__name__)
        raise HTTPException(503, "学习资源暂时不可用，请稍后重试") from exc


def matched_resources(row, resources):
    answers = json.loads(row["answers_json"])
    wrong = [(i, q) for i, q in enumerate(json.loads(row["questions_json"]), 1)
             if set(answers.get(q["id"], [])) != set(q["correct"])]
    grouped: dict[str, tuple[str, list[tuple[dict, list[int]]]]] = {}
    matched_numbers = set()
    for dimension, entries in resources.items():
        for entry in entries:
            numbers = [i for i, q in wrong if q["topicId"] == entry["topicId"]
                       and entry["questions"].get(q["id"]) == q["version"]]
            if numbers:
                grouped.setdefault(entry["topicId"], (dimension, []))[1].append((entry, numbers))
                matched_numbers.update(numbers)
    groups = []
    for dimension, topic_entries in grouped.values():
        topic_entries.sort(key=lambda item: (-len(item[1]), item[1][0]))
        topic_numbers = sorted({n for _, nums in topic_entries for n in nums})
        groups.append((dimension, topic_entries, topic_numbers))
    groups.sort(key=lambda g: (-len(g[2]), g[2][0]))
    unmatched = [i for i, _ in wrong if i not in matched_numbers]
    return groups, len(wrong), len(matched_numbers), unmatched


def candidates(con, user_id, row, request):
    resources = read_resources(request.app.state.settings.content_dir / "learning-resources.json")
    groups, errors, matched_errors, unmatched = matched_resources(row, resources)
    excluded = {q["id"] for q in json.loads(row["questions_json"])}
    for active in con.execute(
        "SELECT questions_json FROM attempts WHERE user_id=? AND status='in_progress'", (user_id,)
    ):
        excluded.update(q["id"] for q in json.loads(active[0]))
    used = {r[0] for r in con.execute("SELECT question_id FROM learning_practice WHERE user_id=?", (user_id,))}
    seen = {q["id"] for r in con.execute(
        "SELECT questions_json FROM attempts WHERE user_id=? AND status='submitted'", (user_id,)
    ) for q in json.loads(r[0])}
    items, practices = [], {}
    dimensions = {d["id"]: d for d in request.app.state.catalog["dimensions"]}
    for dimension, topic_entries, _ in groups:
        group_resources = []
        for entry, numbers in topic_entries:
            resource = {field: entry[field] for field in RESOURCE_FIELDS}
            resource["questionNumbers"] = numbers
            for key in sorted(entry["practiceIds"], key=lambda k: (k in used or k in seen, k)):
                if key in excluded:
                    continue
                record = con.execute("SELECT content_json FROM questions WHERE id=? AND status='published'", (key,)).fetchone()
                if not record:
                    continue
                q = json.loads(record[0])
                if q.get("topicId") != entry["topicId"]:
                    continue
                if q["version"] != entry["practiceIds"][key] or q["type"] != "single":
                    continue
                practices[key] = q
                excluded.add(key)
                resource["practice"] = {**question_view(q), "version": q["version"]}
                break
            group_resources.append(resource)
        items.append({**dimensions[dimension], "resources": group_resources})
    return {
        "items": items,
        "wrongCount": errors,
        "matchedWrongCount": matched_errors,
        "unmatchedQuestionNumbers": unmatched,
    }, practices


@router.get("/reports/{attempt_id}/recommendations")
def get_recommendations(attempt_id: str, request: Request, principal: Principal = Depends(require_user),
                        connection=Depends(get_db)):
    uid = principal.user["id"]
    read_report(connection, attempt_id, uid)
    return candidates(connection, uid, owned_attempt(connection, attempt_id, uid), request)[0]


class PracticeInput(BaseModel):
    questionId: str
    version: int
    selected: str


@router.post("/reports/{attempt_id}/recommendations/practice")
def check_practice(attempt_id: str, body: PracticeInput, request: Request,
                   principal: Principal = Depends(require_user), connection=Depends(get_db)):
    uid = principal.user["id"]
    with transaction(connection):
        read_report(connection, attempt_id, uid)
        row = owned_attempt(connection, attempt_id, uid)
        question = candidates(connection, uid, row, request)[1].get(body.questionId)
        if not question or body.version != question["version"]:
            raise HTTPException(409, "练习题已变更，请刷新报告")
        if body.selected not in {option["id"] for option in question["options"]}:
            raise HTTPException(422, "无效选项")
        connection.execute("INSERT OR IGNORE INTO learning_practice(user_id,question_id) VALUES(?,?)",
                           (uid, body.questionId))
        return {"isCorrect": body.selected in question["correct"], "correct": question["correct"],
                "explanation": question["explanation"]}
