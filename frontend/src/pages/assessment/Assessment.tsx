import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError, getAttempt, saveAnswers, submitAttempt } from '../../api'
import {
  acceptAllRemoteConflicts,
  acceptRemoteForQuestion,
  applyLocalChoice,
  buildSavePayload,
  confirmSentAnswers,
  dropConfirmedEdits,
  formatChoiceLabel,
  hasLocalEdits,
  mergeConflictSummary,
  mergeDisplayAnswers,
  mergeUncertainMarks,
  reconcileRemoteAttempt,
  resolveConflictEdits,
  resumeIndex,
  sameChoice,
  unansweredQuestionNumbers,
  updateConflictAfterLocalEdit,
  updateLocalEdits,
  type ConflictSummary,
} from '../../lib/assessment'
import type { Answers, Attempt } from './types'
import './assessment.css'

type AssessmentProps = {
  attemptId: string
  onResult: (id: string) => void
  onBack: () => void
  registerNavigationGuard: (guard: (() => boolean) | null) => void
}

type SyncState = 'saved' | 'unsaved' | 'saving' | 'submitting' | 'failed' | 'conflict' | 'submitted'

function SyncIcon({ state }: { state: SyncState }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }

  if (state === 'saving' || state === 'submitting') {
    return (
      <svg {...common} className="assessment-sync-icon is-spinning">
        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
      </svg>
    )
  }

  if (state === 'conflict') {
    return (
      <svg {...common} className="assessment-sync-icon">
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      </svg>
    )
  }

  if (state === 'failed') {
    return (
      <svg {...common} className="assessment-sync-icon">
        <path d="m2 2 20 20" />
        <path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193" />
        <path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07" />
      </svg>
    )
  }

  if (state === 'unsaved') {
    return (
      <svg {...common} className="assessment-sync-icon">
        <path d="M12 13v8" />
        <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
        <path d="m8 17 4-4 4 4" />
      </svg>
    )
  }

  return (
    <svg {...common} className="assessment-sync-icon is-check-in">
      <path d="m17 15-5.5 5.5L9 18" />
      <path d="M5 17.743A7 7 0 1 1 15.71 10h1.79a4.5 4.5 0 0 1 1.5 8.742" />
    </svg>
  )
}

function Assessment(props: AssessmentProps) {
  return <AssessmentContent key={props.attemptId} {...props} />
}

function AssessmentContent({ attemptId, onResult, onBack, registerNavigationGuard }: AssessmentProps) {
  const [current, setCurrent] = useState(0)
  const [localEdits, setLocalEdits] = useState<Answers>({})
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<'auto' | 'manual' | null>(null)
  const [autoSavedAt, setAutoSavedAt] = useState('')
  const [failedSave, setFailedSave] = useState<'auto' | 'manual' | null>(null)
  const [conflict, setConflict] = useState<ConflictSummary | null>(null)
  const [showMissingPrompt, setShowMissingPrompt] = useState(false)
  const [marks, setMarkState] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [saveUnconfirmed, setSaveUnconfirmed] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const pending = useRef(false)
  const request = useRef<AbortController | null>(null)
  const resultShown = useRef(false)
  const localEditsRef = useRef<Answers>({})
  const marksRef = useRef<string[]>([])
  const pendingMarkEdits = useRef(new Set<string>())

  function setMarks(next: string[]) {
    marksRef.current = next
    setMarkState(next)
  }

  function setEdits(next: Answers) {
    localEditsRef.current = next
    setLocalEdits(next)
  }

  const questions = attempt?.questions ?? []
  const answers = attempt ? mergeDisplayAnswers(questions, attempt.answers, localEdits) : {}
  const total = questions.length
  const index = Math.max(0, Math.min(current, total - 1))
  const question = questions[index]
  const selected = question ? answers[question.id] ?? [] : []
  const answered = questions.filter((item) => (answers[item.id]?.length ?? 0) > 0).length
  const missingNumbers = unansweredQuestionNumbers(questions, answers)
  const progress = total > 0 ? Math.round((answered / total) * 100) : 0
  const hasEdits = Boolean(attempt && (hasLocalEdits(questions, localEdits) || !sameChoice(marks, attempt.uncertainMarks)))
  const changed = saveUnconfirmed || hasEdits
  const submitted = attempt?.status === 'submitted'
  const busy = saving !== null || submitting
  const locked = saving === 'manual' || submitting || submitted
  const marked = Boolean(question && marks.includes(question.id))
  const remaining = total - answered
  const hasSameQuestionConflict = (conflict?.conflicting.length ?? 0) > 0
  const conflictQuestionIds = new Set(conflict?.conflicting.map((item) => item.questionId) ?? [])

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    getAttempt(attemptId, controller.signal).then((data) => {
      if (controller.signal.aborted) return
      setAttempt(data)
      setMarks(data.uncertainMarks ?? [])
      pendingMarkEdits.current.clear()
      setEdits({})
      setConflict(null)
      setShowMissingPrompt(false)
      setSaveUnconfirmed(false)
      setFailedSave(null)
      setCurrent(resumeIndex(data))
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : '加载测评失败，请重试')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [attemptId, retry])

  useEffect(() => {
    if ((!changed && !busy && !hasSameQuestionConflict) || submitted) return
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [changed, busy, hasSameQuestionConflict, submitted])

  useEffect(() => {
    registerNavigationGuard(() => {
      if (pending.current) {
        setError('正在保存或提交，请等待完成后再离开。')
        return false
      }
      if (hasSameQuestionConflict && !submitted) {
        setError('存在未处理的多端作答冲突，请先确认处理后再离开。')
        return false
      }
      if (changed && !submitted) {
        setError('有未保存的作答修改，请先保存后再离开。')
        return false
      }
      return true
    })
    return () => registerNavigationGuard(null)
  }, [changed, hasSameQuestionConflict, submitted, registerNavigationGuard])

  useEffect(() => {
    if (!submitted || !attempt || resultShown.current) return
    resultShown.current = true
    onResult(attempt.id)
  }, [submitted, attempt, onResult])

  function reload() {
    setLoading(true)
    setError('')
    setRetry((value) => value + 1)
  }

  function applyAnswerChange(questionId: string, nextChoice: string[]) {
    if (!attempt || locked) return
    setFailedSave(null)
    setError('')
    const nextEdits = pending.current || saveUnconfirmed
      ? { ...localEditsRef.current, [questionId]: nextChoice }
      : updateLocalEdits(localEditsRef.current, attempt.answers, questionId, nextChoice)
    setEdits(nextEdits)
    if (conflict) {
      setConflict((prev) => updateConflictAfterLocalEdit(prev, questionId, nextChoice))
    }
    if (showMissingPrompt) {
      const nextAnswers = mergeDisplayAnswers(questions, attempt.answers, nextEdits)
      if (unansweredQuestionNumbers(questions, nextAnswers).length === 0) {
        setShowMissingPrompt(false)
      }
    }
  }

  function chooseOption(optionId: string) {
    if (!question || locked) return
    const nextChoice = applyLocalChoice(question, selected, optionId)
    applyAnswerChange(question.id, nextChoice)
  }

  function clearCurrentQuestion() {
    if (!question || locked) return
    applyAnswerChange(question.id, [])
  }

  function toggleMark() {
    if (!question || locked) return
    setFailedSave(null)
    setError('')
    if (pending.current || saveUnconfirmed) pendingMarkEdits.current.add(question.id)
    setMarks(marked ? marksRef.current.filter((id) => id !== question.id) : [...marksRef.current, question.id])
  }

  async function storeAnswers(source: 'save' | 'submit', signal?: AbortSignal) {
    if (!attempt) return null
    const baseAttempt = attempt
    const sentEdits = buildSavePayload(questions, localEditsRef.current)
    const baseMarks = baseAttempt.uncertainMarks ?? []
    const sentMarks = marksRef.current
    const marksChanged = !sameChoice(baseMarks, sentMarks) || pendingMarkEdits.current.size > 0
    if (Object.keys(sentEdits).length === 0 && !marksChanged && !saveUnconfirmed) {
      return baseAttempt
    }

    setSaveUnconfirmed(true)
    let data: Attempt
    try {
      data = await saveAnswers(baseAttempt.id, sentEdits, baseAttempt.answersVersion, signal, marksChanged ? sentMarks : undefined)
    } catch (err) {
      if (signal?.aborted || (err instanceof ApiError && err.status === 401)) throw err
      const latest = await getAttempt(baseAttempt.id, signal).catch(() => null)
      if (signal?.aborted) return null
      if (latest) {
        if (latest.status === 'submitted') {
          setAttempt(latest)
          setMarks(latest.uncertainMarks ?? [])
          pendingMarkEdits.current.clear()
          setEdits({})
          setConflict(null)
          setSaveUnconfirmed(false)
          return null
        }
        const isConflictError = err instanceof ApiError && err.status === 409
          && (err.code === 'answers_version_conflict' || latest.answersVersion > baseAttempt.answersVersion)
        if (!isConflictError && latest.answersVersion > baseAttempt.answersVersion
          && confirmSentAnswers(questions, baseAttempt.answers, sentEdits, latest.answers)
          && sameChoice(sentMarks, latest.uncertainMarks)) {
          setAttempt(latest)
          setMarks(mergeUncertainMarks(questions, sentMarks, marksRef.current, latest.uncertainMarks ?? []))
          pendingMarkEdits.current.clear()
          setEdits(dropConfirmedEdits(localEditsRef.current, sentEdits, latest.answers))
          setSaveUnconfirmed(false)
          setConflict((current) => resolveConflictEdits(current, latest.answersVersion))
          return latest
        }
        if (isConflictError || latest.answersVersion > baseAttempt.answersVersion) {
          const { nextLocalEdits, conflict: nextConflict } = reconcileRemoteAttempt(
            questions,
            baseAttempt.answers,
            latest.answers,
            localEditsRef.current,
            latest.answersVersion,
            source,
          )
          setAttempt(latest)
          setMarks(mergeUncertainMarks(questions, baseMarks, marksRef.current, latest.uncertainMarks ?? [], pendingMarkEdits.current))
          pendingMarkEdits.current.clear()
          setEdits(nextLocalEdits)
          setConflict((current) => mergeConflictSummary(current, nextConflict))
          setSaveUnconfirmed(false)
          setFailedSave(null)
          setError('')
          return null
        }
        setAttempt(latest)
        setSaveUnconfirmed(latest.answersVersion <= baseAttempt.answersVersion)
      }
      throw err
    }

    if (signal?.aborted) return null
    if (data.roleId !== baseAttempt.roleId || data.questions.length !== total
      || data.questions.some((item) => !questions.some((q) => q.id === item.id))) {
      throw new Error('服务器返回的题目与当前测评不一致，请重新进入测评')
    }
    if (data.status === 'submitted') throw new Error('测评已经提交，不能再保存答案')
    const allSentConfirmed = Object.entries(sentEdits)
      .every(([qid, choice]) => sameChoice(choice, data.answers[qid]))
    if (!allSentConfirmed || (marksChanged && !sameChoice(sentMarks, data.uncertainMarks))) {
      throw new Error('服务器尚未确认全部答案，请重新保存')
    }
    setAttempt(data)
    setMarks(mergeUncertainMarks(questions, sentMarks, marksRef.current, data.uncertainMarks ?? []))
    pendingMarkEdits.current.clear()
    setEdits(dropConfirmedEdits(localEditsRef.current, sentEdits, data.answers))
    setSaveUnconfirmed(false)
    setConflict((current) => resolveConflictEdits(current, data.answersVersion))
    return data
  }

  async function save(mode: 'auto' | 'manual') {
    if (!attempt || !question || submitted || pending.current) return
    const signal = request.current?.signal
    pending.current = true
    setSaving(mode)
    setFailedSave(null)
    setError('')
    try {
      const savedAttempt = await storeAnswers('save', signal)
      if (savedAttempt && !signal?.aborted) {
        setAutoSavedAt(mode === 'auto' ? new Date().toLocaleTimeString('zh-CN', { hour12: false }) : '')
        setError('')
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof ApiError && err.status === 401)) return
      setFailedSave(mode)
      setError(err instanceof Error ? err.message : '保存答案失败，请重试')
    } finally {
      pending.current = false
      if (!signal?.aborted) setSaving(null)
    }
  }

  const autoSave = useEffectEvent(() => save('auto'))

  useEffect(() => {
    if (!changed || busy || submitted || failedSave || conflict) return
    const timer = window.setTimeout(() => void autoSave(), 800)
    return () => window.clearTimeout(timer)
  }, [localEdits, marks, changed, busy, submitted, failedSave, conflict])

  async function submit(confirmedAfterConflict = false) {
    if (!attempt || !question || submitted || pending.current) return
    if (hasSameQuestionConflict && conflict) {
      setCurrent(conflict.conflicting[0].number - 1)
      setError(`第 ${conflict.conflicting[0].number} 题存在多端作答冲突，请先处理冲突后再提交测评`)
      return
    }
    if (conflict && !confirmedAfterConflict) {
      if (hasEdits) {
        setError('请先在上方提示中保存本页修改或放弃修改，再提交测评')
      } else {
        setError('其他端已更新答案，请先核对后点击“已核对，继续提交”')
      }
      return
    }
    if (missingNumbers.length > 0) {
      setCurrent(missingNumbers[0] - 1)
      setShowMissingPrompt(true)
      setError('')
      return
    }

    const signal = request.current?.signal
    pending.current = true
    setSubmitting(true)
    setFailedSave(null)
    setShowMissingPrompt(false)
    setError('')
    let confirmedAttempt: Attempt | null = attempt
    try {
      if (hasLocalEdits(questions, localEditsRef.current) || !sameChoice(marksRef.current, attempt.uncertainMarks) || saveUnconfirmed) {
        confirmedAttempt = await storeAnswers('submit', signal)
        if (!confirmedAttempt || signal?.aborted) return
      }
      await submitAttempt(confirmedAttempt.id, confirmedAttempt.answersVersion, signal)
      if (!signal?.aborted) {
        setConflict(null)
        setAttempt({ ...confirmedAttempt, status: 'submitted' })
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof ApiError && err.status === 401)) return
      // 请求中断或版本变化时，再查询一次确认最新状态与版本。
      const latest = await getAttempt(attempt.id, signal).catch(() => null)
      if (signal?.aborted) return
      if (latest?.status === 'submitted') {
        setAttempt(latest)
        setMarks(latest.uncertainMarks ?? [])
        pendingMarkEdits.current.clear()
        setEdits({})
        setConflict(null)
        return
      }
      const base = confirmedAttempt ?? attempt
      const isVersionConflict = err instanceof ApiError && err.status === 409
        && (err.code === 'answers_version_conflict' || (latest !== null && latest.answersVersion > base.answersVersion))
      if (latest && (isVersionConflict || latest.answersVersion > base.answersVersion)) {
        const { nextLocalEdits, conflict: nextConflict } = reconcileRemoteAttempt(
          questions,
          base.answers,
          latest.answers,
          localEditsRef.current,
          latest.answersVersion,
          'submit',
        )
        setAttempt(latest)
        setMarks(mergeUncertainMarks(questions, base.uncertainMarks ?? [], marksRef.current, latest.uncertainMarks ?? [], pendingMarkEdits.current))
        pendingMarkEdits.current.clear()
        setEdits(nextLocalEdits)
        setConflict((current) => mergeConflictSummary(current, nextConflict))
        setSaveUnconfirmed(false)
        setFailedSave(null)
        setError('')
        return
      }
      setFailedSave('manual')
      setError(err instanceof Error ? err.message : '提交测评失败，请重试')
    } finally {
      pending.current = false
      if (!signal?.aborted) setSubmitting(false)
    }
  }

  function handleAcceptRemoteQuestion(questionId: string) {
    if (!conflict || busy) return
    const { nextLocalEdits, nextConflict } = acceptRemoteForQuestion(localEditsRef.current, conflict, questionId)
    setEdits(nextLocalEdits)
    setConflict(nextConflict)
    setError('')
  }

  function handleAcceptAllRemote() {
    if (!conflict || busy) return
    const { nextLocalEdits, nextConflict } = acceptAllRemoteConflicts(localEditsRef.current, conflict)
    setEdits(nextLocalEdits)
    setConflict(nextConflict)
    setSaveUnconfirmed(false)
    setFailedSave(null)
    setError('')
  }

  function handleDiscardLocalEdits() {
    if (busy) return
    setMarks(attempt?.uncertainMarks ?? [])
    pendingMarkEdits.current.clear()
    setEdits({})
    setConflict((current) => resolveConflictEdits(current))
    setSaveUnconfirmed(false)
    setFailedSave(null)
    setError('')
  }

  const syncState: SyncState = submitted
    ? 'submitted'
    : submitting ? 'submitting'
    : saving ? 'saving'
    : conflict ? 'conflict'
    : saveUnconfirmed || (failedSave && changed) ? 'failed'
    : changed ? 'unsaved'
    : 'saved'

  const submitNote = submitted
    ? '测评已提交，答案不可再修改。'
    : submitting ? '正在保存答案并提交测评…'
    : saving ? '正在保存答案…'
    : hasSameQuestionConflict ? '请先处理多端冲突，再保存或提交'
    : conflict ? '已同步其他端最新答案，请确认后再提交'
    : question ? '提交前将自动保存并校验当前答案版本'
    : '题目加载完成后才可保存和提交。'

  const saveDisabled = loading || !question || busy || submitted || !changed || hasSameQuestionConflict
  const visibleMissing = missingNumbers.slice(0, 8)
  const hiddenMissingCount = missingNumbers.length - visibleMissing.length

  return (
    <div className="assessment">
      <header className="assessment-topbar">
        <div className="assessment-topbar-inner">
          <div className="assessment-topbar-left">
            <button type="button" className="assessment-back-btn" disabled={busy} onClick={onBack}>
              <span aria-hidden="true">←</span>
              <span>返回岗位选择</span>
            </button>
            <span className="assessment-topbar-divider" aria-hidden="true" />
            <div className="assessment-topbar-title-group">
              <h1>能力测评</h1>
              {attempt && <span className="assessment-role-pill">{attempt.roleName}</span>}
            </div>
          </div>

          {!loading && question && (
            <div className={`assessment-sync-status is-${syncState}`} aria-live="polite" key={syncState}>
              <SyncIcon state={syncState} />
              {syncState === 'failed' ? (
                <span className="assessment-sync-text">
                  {failedSave === 'auto' ? '自动保存失败' : '保存失败'}
                  <span className="assessment-sync-sep" aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="assessment-sync-retry"
                    disabled={busy || submitted}
                    onClick={() => save('manual')}
                  >
                    重新保存
                  </button>
                </span>
              ) : (
                <span className="assessment-sync-text">
                  {syncState === 'submitted'
                    ? '已提交测评'
                    : syncState === 'submitting' ? '正在提交…'
                    : saving === 'auto' ? '自动保存中…'
                    : syncState === 'saving' ? '正在保存…'
                    : syncState === 'conflict'
                      ? (hasSameQuestionConflict ? '版本冲突 · 待处理' : '检测到其他端更新')
                    : syncState === 'unsaved' ? '有修改尚未保存'
                    : autoSavedAt ? `已自动保存 ${autoSavedAt}` : '已保存'}
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="assessment-main">
        <div className="assessment-container">
          {conflict && (
            <section className="assessment-conflict" role="alert" aria-label="多端作答版本冲突提示">
              <div className="assessment-conflict-head">
                <strong>
                  {hasSameQuestionConflict
                    ? `检测到第 ${conflict.conflicting.map((item) => item.number).join('、')} 题存在多端作答冲突`
                    : conflict.source === 'submit'
                      ? '提交前检测到其他端更新了答案'
                      : '检测到其他端已更新部分题目'}
                </strong>
                <span className="assessment-conflict-ver">服务器版本 v{conflict.serverVersion}</span>
              </div>

              <p className="assessment-conflict-desc">
                {hasSameQuestionConflict
                  ? '为避免静默覆盖其他端已保存的答案，已暂停自动保存。请逐题或统一选择处理方式：'
                  : conflict.source === 'submit'
                    ? '页面已同步服务器最新答案，为确保按你确认的答案评分，请先核对变更题目再继续提交。'
                    : '其他端修改的题目已自动同步到当前页面，不会影响你本页修改的其他题目。'}
              </p>

              {conflict.remoteUpdated.length > 0 && (
                <div className="assessment-conflict-section">
                  <span className="assessment-conflict-label">其他端已更新（已自动同步）：</span>
                  <div className="assessment-jump-list">
                    {conflict.remoteUpdated.map((item) => (
                      <button
                        type="button"
                        key={item.questionId}
                        className="assessment-jump-chip"
                        onClick={() => setCurrent(item.number - 1)}
                      >
                        第 {item.number} 题
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {conflict.conflicting.length > 0 && (
                <ul className="assessment-conflict-list">
                  {conflict.conflicting.map((item) => {
                    const target = questions.find((q) => q.id === item.questionId)
                    return (
                      <li className="assessment-conflict-item" key={item.questionId}>
                        <div className="assessment-conflict-item-main">
                          <button
                            type="button"
                            className="assessment-jump-chip is-conflict"
                            onClick={() => setCurrent(item.number - 1)}
                          >
                            第 {item.number} 题
                          </button>
                          <span className="assessment-conflict-compare">
                            本页选择：<strong>{formatChoiceLabel(target, item.local)}</strong>
                            <span className="assessment-conflict-sep" aria-hidden="true"> / </span>
                            其他端已保存：<strong>{formatChoiceLabel(target, item.remote)}</strong>
                          </span>
                        </div>
                        <button
                          type="button"
                          className="assessment-conflict-mini-btn"
                          disabled={busy}
                          onClick={() => handleAcceptRemoteQuestion(item.questionId)}
                        >
                          采用其他端
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}

              <div className="assessment-conflict-actions">
                {hasSameQuestionConflict ? (
                  <>
                    <button
                      type="button"
                      className="assessment-conflict-btn is-secondary"
                      disabled={busy}
                      onClick={handleAcceptAllRemote}
                    >
                      采用其他端答案
                    </button>
                    <button
                      type="button"
                      className="assessment-conflict-btn is-primary"
                      disabled={busy}
                      onClick={() => save('manual')}
                    >
                      以当前页答案覆盖保存
                    </button>
                  </>
                ) : hasEdits ? (
                  <>
                    <button
                      type="button"
                      className="assessment-conflict-btn is-primary"
                      disabled={busy}
                      onClick={() => save('manual')}
                    >
                      保存本页修改
                    </button>
                    <button
                      type="button"
                      className="assessment-conflict-btn is-secondary"
                      disabled={busy}
                      onClick={handleDiscardLocalEdits}
                    >
                      放弃本页修改
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="assessment-conflict-btn is-primary"
                      disabled={busy || missingNumbers.length > 0}
                      onClick={() => submit(true)}
                    >
                      已核对，继续提交
                    </button>
                    {conflict.source === 'save' && (
                      <button
                        type="button"
                        className="assessment-conflict-btn is-secondary"
                        disabled={busy}
                        onClick={() => setConflict(null)}
                      >
                        我知道了，继续检查
                      </button>
                    )}
                  </>
                )}
              </div>
            </section>
          )}

          {showMissingPrompt && missingNumbers.length > 0 && (
            <div className="assessment-missing-banner" role="alert">
              <div className="assessment-missing-text">
                还有 {missingNumbers.length} 题未作答，请先完成第 {missingNumbers[0]} 题后再提交：
              </div>
              <div className="assessment-jump-list">
                {visibleMissing.map((num) => (
                  <button
                    type="button"
                    key={num}
                    className="assessment-jump-chip"
                    onClick={() => setCurrent(num - 1)}
                  >
                    第 {num} 题
                  </button>
                ))}
                {hiddenMissingCount > 0 && (
                  <span className="assessment-missing-more">等共 {missingNumbers.length} 题</span>
                )}
              </div>
            </div>
          )}

          {error && (
            <p className="assessment-error" role="alert">
              {error}
            </p>
          )}

          {loading ? (
            <section className="assessment-panel assessment-empty" role="status">
              正在加载测评…
            </section>
          ) : !question ? (
            <section className="assessment-panel assessment-empty" role="status">
              <h2>{error ? '测评加载失败' : attempt ? '暂无测评题目' : '尚未加载测评'}</h2>
              <p>{attempt ? '接口未返回题目，暂时无法作答或提交。' : '请重试加载，或返回岗位选择。'}</p>
              <button type="button" className="assessment-btn-primary" onClick={reload}>重新加载</button>
            </section>
          ) : (
            <div className="assessment-layout">
              <section className="assessment-panel assessment-question" aria-label="当前题目">
                <div className="assessment-question-head">
                  <div className="assessment-meta">
                    <span className="assessment-question-index">
                      第 {index + 1} <span>/ {total} 题</span>
                    </span>
                    <span className={`assessment-type-badge ${question.type === 'single' ? 'is-single' : 'is-multiple'}`}>
                      {question.type === 'single' ? '单选题' : '多选题'}
                    </span>
                    {conflictQuestionIds.has(question.id) && (
                      <span className="assessment-type-badge is-conflict">存在多端冲突</span>
                    )}
                  </div>
                  <div className="assessment-question-actions">
                    <button
                      type="button"
                      className="assessment-btn-ghost assessment-mark"
                      aria-pressed={marked}
                      disabled={locked}
                      onClick={toggleMark}
                    >
                      <span aria-hidden="true">{marked ? '★' : '☆'} </span>
                      {marked ? '取消标记' : '标记不确定'}
                    </button>
                    <button
                      type="button"
                      className="assessment-btn-ghost"
                      disabled={locked || selected.length === 0}
                      onClick={clearCurrentQuestion}
                    >
                      清空本题
                    </button>
                  </div>
                </div>

                <h2 className="assessment-title">{question.stem}</h2>

                <fieldset className="assessment-options" key={question.id} disabled={locked}>
                  <legend>
                    {question.type === 'single' ? '请选择一个选项' : '可选择多个选项'}
                  </legend>
                  {question.options.map((option) => {
                    const isSelected = selected.includes(option.id)
                    const isDisabled = locked
                    return (
                      <label
                        className={`assessment-option${isSelected ? ' selected' : ''}${isDisabled ? ' disabled' : ''}`}
                        key={option.id}
                      >
                        <input
                          type={question.type === 'single' ? 'radio' : 'checkbox'}
                          name={`question-${question.id}`}
                          value={option.id}
                          checked={isSelected}
                          onChange={() => chooseOption(option.id)}
                        />
                        <span>{option.text}</span>
                      </label>
                    )
                  })}
                </fieldset>

                <div className="assessment-nav-actions">
                  <button
                    type="button"
                    className="assessment-btn-nav"
                    disabled={loading || !question || index === 0}
                    onClick={() => setCurrent(index - 1)}
                  >
                    上一题
                  </button>
                  <button
                    type="button"
                    className="assessment-btn-nav"
                    disabled={loading || !question || index === total - 1}
                    onClick={() => setCurrent(index + 1)}
                  >
                    下一题
                  </button>
                </div>
              </section>

              <aside className="assessment-sidebar" aria-label="答题进度与答题卡">
                <section className="assessment-panel assessment-progress" aria-label="答题进度">
                  <div className="assessment-progress-head" aria-live="polite">
                    <span className="assessment-side-title">答题进度</span>
                    <span className="assessment-progress-value">{progress}%</span>
                  </div>
                  <progress aria-label="已作答题数" value={answered} max={total} />
                  <div className="assessment-progress-counts">
                    <span>已答 {answered} 题</span>
                    <span>未答 {remaining} 题</span>
                  </div>
                </section>

                <section className="assessment-panel assessment-card" aria-label="答题卡">
                  <div className="assessment-card-head">
                    <h2>答题卡</h2>
                    <span className="assessment-card-remain">
                      {remaining === 0 ? '已全部作答' : `共 ${total} 题`}
                    </span>
                  </div>

                  <nav className="assessment-numbers" aria-label="题号导航">
                    {questions.map((item, position) => {
                      const flagged = marks.includes(item.id)
                      const done = (answers[item.id]?.length ?? 0) > 0
                      const hasConflict = conflictQuestionIds.has(item.id)
                      const className = [
                        done ? 'answered' : '',
                        hasConflict ? 'conflict' : '',
                        position === index ? 'current' : '',
                      ].filter(Boolean).join(' ')

                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={className}
                          aria-label={`第 ${position + 1} 题，${done ? '已作答' : '未作答'}${flagged ? '，标记不确定' : ''}${hasConflict ? '，存在冲突' : ''}`}
                          aria-current={position === index ? 'step' : undefined}
                          onClick={() => setCurrent(position)}
                        >
                          {position + 1}
                          {flagged && <span className="assessment-star" aria-hidden="true">★</span>}
                        </button>
                      )
                    })}
                  </nav>

                  <div className="assessment-legend" aria-hidden="true">
                    <span className="assessment-legend-item">
                      <span className="assessment-legend-swatch is-unanswered" />
                      未答
                    </span>
                    <span className="assessment-legend-item">
                      <span className="assessment-legend-swatch is-answered" />
                      已答
                    </span>
                    <span className="assessment-legend-item">
                      <span className="assessment-legend-swatch is-current" />
                      当前题
                    </span>
                    <span className="assessment-legend-item">
                      <span className="assessment-legend-swatch is-uncertain" aria-hidden="true">★</span>
                      不确定
                    </span>
                    {hasSameQuestionConflict && (
                      <span className="assessment-legend-item">
                        <span className="assessment-legend-swatch is-conflict" />
                        冲突题
                      </span>
                    )}
                  </div>

                  <div className="assessment-submit-area" aria-label="提交测评">
                    <button
                      type="button"
                      className="assessment-btn-save"
                      disabled={saveDisabled}
                      onClick={() => save('manual')}
                      aria-describedby="assessment-submit-note"
                    >
                      {saving ? (
                        '保存中…'
                      ) : !changed && !submitted ? (
                        <span className="assessment-btn-saved-label">
                          <svg
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                          已保存
                        </span>
                      ) : (
                        '保存答案'
                      )}
                    </button>
                    <button
                      type="button"
                      className="assessment-btn-primary"
                      disabled={loading || !question || busy || submitted}
                      onClick={() => submit(false)}
                      aria-describedby="assessment-submit-note"
                    >
                      {submitting ? '提交中…' : '提交测评'}
                    </button>
                    <p id="assessment-submit-note" className="assessment-submit-note" role="status">
                      {submitNote}
                    </p>
                  </div>
                </section>
              </aside>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

export default Assessment
