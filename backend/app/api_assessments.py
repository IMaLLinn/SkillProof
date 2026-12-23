"""Owner-scoped assessment creation, draft recovery and atomic submission."""

import json
import random
from collections import defaultdict
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import ValidationError

from .assessment_dependencies import (
    get_assessment_roles,
    get_report_builder,
    require_assessment_user,
)
from .catalog import (
    BLUEPRINT,
    DEFAULT_ROLE_ID,
    DIMENSION_IDS,
    DIMENSION_NAMES,
    MODEL_VERSION,
)
from .db import dump, now_iso, transaction
from .models import AnswersInput, AttemptInput, QuestionInput, SubmitAttemptInput
from .reports import parse_report_snapshot, read_report, report_score_summary
from .scoring import CURRENT_MODEL, CURRENT_ROLE_MODEL
from .security import get_db
from .wrongbook import collect_wrong_questions

router = APIRouter(prefix="/api", tags=["assessments"])


def owned_attempt(con, attempt_id: str, user_id: str):
    row = con.execute("SELECT * FROM attempts WHERE id=? AND user_id=?", (attempt_id, user_id)).fetchone()
    if row is None:
        raise HTTPException(404, "测评不存在")
    return row


def question_view(question: dict) -> dict:
    # Construct nested allowlists; future internal metadata stays private.
    return {
        "id": question["id"], "dimension": question["dimension"],
        "type": question["type"], "stem": question["stem"],
        "options": [{"id": option["id"], "text": option["text"]} for option in question["options"]],
    }


def parse_uncertain_marks(row, valid_ids: list[str]) -> list[str]:
    raw = row["uncertain_marks_json"]
    if not raw:
        return []
    marks = json.loads(raw)
    if not isinstance(marks, list):
        return []
    mark_set = {qid for qid in marks if isinstance(qid, str)}
    return [qid for qid in valid_ids if qid in mark_set]


def attempt_view(row) -> dict:
    raw_questions = json.loads(row["questions_json"])
    questions = [question_view(question) for question in raw_questions]
    answers = json.loads(row["answers_json"])
    uncertain_marks = parse_uncertain_marks(row, [question["id"] for question in raw_questions])
    return {
        "id": row["id"], "roleId": row["role_id"], "roleName": row["role_name"],
        "status": row["status"], "createdAt": row["created_at"], "submittedAt": row["submitted_at"],
        "questionCount": len(questions), "answeredCount": sum(bool(value) for value in answers.values()),
        "questions": questions, "answers": answers, "answersVersion": row["answers_version"],
        "uncertainMarks": uncertain_marks,
    }


def history_item(row) -> dict:
    report_id = row["id"] if row["status"] == "submitted" else None
    score = dimensions = None
    if report_id is not None:
        try:
            report = parse_report_snapshot(row["report_json"], report_id)
            score, dimensions = report_score_summary(report)
        except (TypeError, ValueError):
            # Keep other history entries available if this report is damaged.
            pass
    return {
        "id": row["id"], "roleId": row["role_id"], "roleName": row["role_name"],
        "status": row["status"], "createdAt": row["created_at"], "submittedAt": row["submitted_at"],
        "reportId": report_id, "score": score, "dimensions": dimensions,
        "modelVersion": row["model_version"], "questionBankVersion": row["question_bank_version"],
        "blueprintVersion": row["blueprint_version"], "reusedQuestionCount": row["reused_question_count"],
    }


def sample_questions(con, user_id: str, topic_ids: dict[str, list[str]] | None) -> tuple[list[dict], int]:
    role_topics = {dimension: set(ids) for dimension, ids in topic_ids.items()} if topic_ids is not None else None
    strata = defaultdict(list)
    for row in con.execute("SELECT content_json FROM questions WHERE status='published' ORDER BY id"):
        try:
            question = QuestionInput.model_validate_json(row["content_json"]).model_dump()
        except ValidationError as exc:
            raise HTTPException(503, "已发布题库数据无效，暂时无法创建测评") from exc
        if question["status"] != "published":
            raise HTTPException(503, "题库发布状态不一致，暂时无法创建测评")
        dimension = question["dimension"]
        if role_topics is not None and question.get("topicId") not in role_topics.get(dimension, set()):
            continue
        strata[(dimension, question["difficulty"])].append(question)
    seen = {
        question["id"]
        for row in con.execute("SELECT questions_json FROM attempts WHERE user_id=?", (user_id,))
        for question in json.loads(row["questions_json"])
    }
    # Keep report reuse statistics limited to previous assessments.
    avoid = seen | {row[0] for row in con.execute(
        "SELECT question_id FROM learning_practice WHERE user_id=?", (user_id,)
    )}
    questions = []
    rng = random.SystemRandom()
    # Reserve hard slots where a second easy question is unavailable.
    eligible = [d for d in DIMENSION_IDS if strata[(d, "hard")]]
    required = {d for d in eligible if len(strata[(d, "easy")]) < 2}
    limit = BLUEPRINT["maxHardDimensions"]
    if len(required) > limit:
        raise HTTPException(503, "简单题不足，无法在困难题上限内组卷")
    optional = [d for d in eligible if d not in required]
    hard = required.union(rng.sample(optional, min(limit - len(required), len(optional))))
    for dimension in DIMENSION_IDS:
        hard_count = int(dimension in hard)
        for difficulty, count in (("easy", 2 - hard_count), ("medium", 1), ("hard", hard_count)):
            if count == 0:
                continue
            candidates = strata[(dimension, difficulty)]
            if len(candidates) < count:
                prefix = "已发布题库中" if role_topics is None else "该岗位知识点的已发布题库中"
                raise HTTPException(503, f"{prefix}{DIMENSION_NAMES[dimension]}的{difficulty}题不足{count}道，暂时无法创建测评")
            unseen = [q for q in candidates if q["id"] not in avoid]
            selected = rng.sample(unseen, min(count, len(unseen)))
            selected_ids = {q["id"] for q in selected}
            remaining = [q for q in candidates if q["id"] not in selected_ids]
            selected.extend(rng.sample(remaining, count - len(selected)))
            questions.extend(selected)
    return questions, sum(q["id"] in seen for q in questions)


@router.post("/attempts")
def start_attempt(
    payload: AttemptInput, user_id: str = Depends(require_assessment_user),
    con=Depends(get_db), roles=Depends(get_assessment_roles),
):
    role = roles.get(payload.roleId)
    if role is None:
        raise HTTPException(422, "未找到该岗位的测评配置，请重新选择岗位")
    if not role["enabled"]:
        raise HTTPException(422, "该岗位暂未开放测评")
    with transaction(con):
        active = con.execute("SELECT * FROM attempts WHERE user_id=? AND status='in_progress'", (user_id,)).fetchone()
        if active:
            if active["role_id"] != payload.roleId:
                raise HTTPException(409, "请先完成当前测评，再切换岗位")
            return attempt_view(active)
        questions, reused = sample_questions(con, user_id, role["topicIds"])
        model_version = CURRENT_MODEL if role["id"] == DEFAULT_ROLE_ID else CURRENT_ROLE_MODEL
        role_snapshot = {**role, "version": MODEL_VERSION, "scoringVersion": model_version}
        attempt_id = str(uuid4())
        con.execute(
            "INSERT INTO attempts(id,user_id,role_id,role_name,status,created_at,blueprint_version,"
            "model_version,questions_json,role_json,resources_json,reused_question_count,question_bank_version) "
            "VALUES(?,?,?,?,'in_progress',?,?,?,?,?,?,?,(SELECT bank_version FROM question_bank_state WHERE id=1))",
            (attempt_id, user_id, role["id"], role["name"], now_iso(), BLUEPRINT["version"], model_version,
             dump(questions), dump(role_snapshot), "[]", reused),
        )
        return attempt_view(owned_attempt(con, attempt_id, user_id))


@router.get("/attempts/history")
def list_attempt_history(
    roleId: str | None = None, status: Literal["in_progress", "submitted"] | None = None,
    limit: int | None = Query(None, ge=1, le=100),
    offset: int | None = Query(None, ge=0, le=9223372036854775807),
    user_id: str = Depends(require_assessment_user), con=Depends(get_db),
):
    filters = " FROM attempts WHERE user_id=?"
    parameters = [user_id]
    if roleId is not None:
        filters += " AND role_id=?"
        parameters.append(roleId)
    if status is not None:
        filters += " AND status=?"
        parameters.append(status)
    query = (
        "SELECT id,role_id,role_name,status,created_at,submitted_at,report_json,"
        "model_version,question_bank_version,blueprint_version,reused_question_count"
        + filters + " ORDER BY created_at DESC,id DESC"
    )
    if limit is None and offset is None:
        return {"items": [history_item(row) for row in con.execute(query, parameters)]}

    limit = 20 if limit is None else limit
    offset = 0 if offset is None else offset
    # Count and page must see the same SQLite snapshot, including empty pages.
    con.execute("BEGIN")
    try:
        total = con.execute("SELECT COUNT(*)" + filters, parameters).fetchone()[0]
        rows = con.execute(query + " LIMIT ? OFFSET ?", [*parameters, limit, offset]).fetchall()
    finally:
        con.rollback()
    return {"items": [history_item(row) for row in rows], "total": total, "limit": limit, "offset": offset}


@router.get("/attempts/{attempt_id}")
def get_attempt(attempt_id: str, user_id: str = Depends(require_assessment_user), con=Depends(get_db)):
    return attempt_view(owned_attempt(con, attempt_id, user_id))


@router.get("/attempts/{attempt_id}/review")
def get_attempt_review(attempt_id: str, user_id: str = Depends(require_assessment_user), con=Depends(get_db)):
    row = owned_attempt(con, attempt_id, user_id)
    if row["status"] != "submitted":
        raise HTTPException(409, "请提交测评后再回看作答")

    raw_questions = json.loads(row["questions_json"])
    answers = json.loads(row["answers_json"])
    uncertain_marks = set(parse_uncertain_marks(row, [question["id"] for question in raw_questions]))
    questions = []
    for question in raw_questions:
        selected = answers.get(question["id"], [])
        correct = question["correct"]
        questions.append({
            **question_view(question),
            "selected": selected, "correct": correct, "isCorrect": set(selected) == set(correct),
            "isUncertain": question["id"] in uncertain_marks,
            "explanation": question.get("explanation"),
        })
    return {"id": row["id"], "questions": questions}


@router.put("/attempts/{attempt_id}/answers")
def save_answers(
    attempt_id: str, payload: AnswersInput,
    user_id: str = Depends(require_assessment_user), con=Depends(get_db),
):
    with transaction(con):
        row = owned_attempt(con, attempt_id, user_id)
        if row["status"] != "in_progress":
            raise HTTPException(409, "已提交的测评不可修改")
        if payload.expectedVersion != row["answers_version"]:
            raise HTTPException(409, {
                "code": "answers_version_conflict", "message": "答案版本已更新，请同步后重新保存",
            })
        raw_questions = json.loads(row["questions_json"])
        questions = {q["id"]: q for q in raw_questions}
        answers = json.loads(row["answers_json"])
        for question_id, selected in payload.answers.items():
            if question_id not in questions:
                raise HTTPException(422, "答案包含不属于本次测评的题目")
            question = questions[question_id]
            if question["type"] not in {"single", "multiple"}:
                raise HTTPException(503, "测评题型无效，暂时无法保存答案")
            if question["type"] == "single" and len(selected) > 1:
                raise HTTPException(422, "单选题只能选择一个选项")
            if not set(selected) <= {option["id"] for option in question["options"]}:
                raise HTTPException(422, "答案包含不存在的选项")
            if selected:
                answers[question_id] = sorted(selected)
            else:
                answers.pop(question_id, None)
        if payload.uncertainMarks is None:
            uncertain_marks_json = row["uncertain_marks_json"]
        else:
            if any(question_id not in questions for question_id in payload.uncertainMarks):
                raise HTTPException(422, "不确定标记包含不属于本次测评的题目")
            mark_set = set(payload.uncertainMarks)
            ordered_marks = [q["id"] for q in raw_questions if q["id"] in mark_set]
            uncertain_marks_json = dump(ordered_marks)
        con.execute(
            "UPDATE attempts SET answers_json=?,uncertain_marks_json=?,answers_version=answers_version+1 "
            "WHERE id=? AND user_id=?",
            (dump(answers), uncertain_marks_json, attempt_id, user_id),
        )
        return attempt_view(owned_attempt(con, attempt_id, user_id))


@router.post("/attempts/{attempt_id}/submit")
def submit_attempt(
    attempt_id: str,
    payload: SubmitAttemptInput | None = None,
    user_id: str = Depends(require_assessment_user),
    con=Depends(get_db), build_report=Depends(get_report_builder),
):
    with transaction(con):
        row = owned_attempt(con, attempt_id, user_id)
        if row["status"] == "submitted":
            return read_report(con, attempt_id, user_id)
        if payload is not None and payload.expectedVersion != row["answers_version"]:
            raise HTTPException(409, {
                "code": "answers_version_conflict",
                "message": "答案版本已更新，请同步确认最新答案后再提交",
            })
        questions = json.loads(row["questions_json"])
        answers = json.loads(row["answers_json"])
        if not questions or any(not answers.get(q["id"]) for q in questions):
            raise HTTPException(422, "请完成全部题目后再提交")
        submitted_at = now_iso()
        report = build_report(
            {"id": row["id"], "questions": questions, "answers": answers,
             "role": json.loads(row["role_json"]), "createdAt": row["created_at"]},
            submitted_at,
        )
        # Persist state, authoritative scoring version, timestamp and report together.
        con.execute(
            "UPDATE attempts SET status='submitted',submitted_at=?,report_json=?,model_version=? "
            "WHERE id=? AND user_id=?",
            (submitted_at, dump(report), report["modelVersion"], attempt_id, user_id),
        )
        collect_wrong_questions(con, row, submitted_at)
        from .population import refresh_population
        refresh_population(con, row["role_id"])
        return report
