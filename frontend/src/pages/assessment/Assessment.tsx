import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError, getAttempt, saveAnswers, submitAttempt } from '../../api'
import type { Answers, Attempt, Question } from './types'
import { readMarks, resumeIndex } from '../../lib/assessment'
import './assessment.css'

type AssessmentProps = {
  attemptId: string
  onResult: (id: string) => void
  onBack: () => void
  registerNavigationGuard: (guard: (() => boolean) | null) => void
}

type SyncState = 'saved' | 'unsaved' | 'saving' | 'submitting' | 'failed' | 'submitted'

function sameAnswers(questions: Question[], left: Answers, right: Answers) {
  return questions.every((question) => {
    const a = left[question.id] ?? []
    const b = right[question.id] ?? []
    return a.length === b.length && a.every((id) => b.includes(id))
  })
}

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
  const [answers, setAnswers] = useState<Answers>({})
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<'auto' | 'manual' | null>(null)
  const [autoSavedAt, setAutoSavedAt] = useState('')
  const [failedSave, setFailedSave] = useState<'auto' | 'manual' | null>(null)
  const markKey = `assessment-marks:${attemptId}`
  const [marks, setMarks] = useState(() => readMarks(markKey))
  const [submitting, setSubmitting] = useState(false)
  const [saveUnconfirmed, setSaveUnconfirmed] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const pending = useRef(false)
  const request = useRef<AbortController | null>(null)
  const resultShown = useRef(false)
  const questions = attempt?.questions ?? []
  const total = questions.length
  const index = Math.max(0, Math.min(current, total - 1))
  const question = questions[index]
  const selected = question ? answers[question.id] ?? [] : []
  const answered = questions.filter((item) => (answers[item.id]?.length ?? 0) > 0).length
  const progress = total > 0 ? Math.round((answered / total) * 100) : 0
  const changed = saveUnconfirmed || (attempt ? !sameAnswers(questions, answers, attempt.answers) : false)
  const submitted = attempt?.status === 'submitted'
  const busy = saving !== null || submitting
  const locked = saving === 'manual' || submitting || submitted
  const marked = question && marks.includes(question.id)
  const remaining = total - answered

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    getAttempt(attemptId, controller.signal).then((data) => {
      if (controller.signal.aborted) return
      setAttempt(data)
      setAnswers(data.answers)
      setCurrent(resumeIndex(data))
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : '加载测评失败，请重试')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [attemptId, retry])

  useEffect(() => {
    if ((!changed && !busy) || submitted) return
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [changed, busy, submitted])

  useEffect(() => {
    registerNavigationGuard(() => {
      if (pending.current) {
        setError('正在保存或提交，请等待完成后再离开。')
        return false
      }
      if (changed && !submitted) {
        setError('有未保存的答案，请先保存后再离开。')
        return false
      }
      return true
    })
    return () => registerNavigationGuard(null)
  }, [changed, submitted, registerNavigationGuard])

  useEffect(() => {
    if (!submitted || !attempt || resultShown.current) return
    resultShown.current = true
    onResult(attempt.id)
  }, [submitted, attempt, onResult])

  useEffect(() => {
    try {
      if (submitted || !marks.length) sessionStorage.removeItem(markKey)
      else sessionStorage.setItem(markKey, JSON.stringify(marks))
    } catch {
      // 浏览器禁用存储时，标记仍可在当前页面使用。
    }
  }, [markKey, marks, submitted])

  const autoSave = useEffectEvent(() => save('auto'))

  useEffect(() => {
    if (!changed || busy || submitted || failedSave) return
    const timer = window.setTimeout(() => void autoSave(), 800)
    return () => window.clearTimeout(timer)
  }, [answers, changed, busy, submitted, failedSave])

  function reload() {
    setLoading(true)
    setError('')
    setRetry((value) => value + 1)
  }

  function chooseOption(optionId: string) {
    if (!question || locked) return
    setFailedSave(null)
    setError('')

    setAnswers((prev) => {
      const old = prev[question.id] ?? []
      let next: string[]

      if (question.type === 'single') {
        next = [optionId]
      } else if (old.includes(optionId)) {
        next = old.filter((id) => id !== optionId)
      } else {
        next = [...old, optionId]
      }

      return { ...prev, [question.id]: next }
    })
  }

  async function storeAnswers(signal?: AbortSignal) {
    if (!attempt) return null
    // 空数组也要发送，服务器才会清除该题原来保存的答案。
    const choices = Object.fromEntries(questions.map((item) => [item.id, answers[item.id] ?? []]))
    setSaveUnconfirmed(true)
    let data: Attempt
    try {
      data = await saveAnswers(attempt.id, choices, attempt.answersVersion, signal)
    } catch (error) {
      if (signal?.aborted || (error instanceof ApiError && error.status === 401)) throw error
      const latest = await getAttempt(attempt.id, signal).catch(() => null)
      if (signal?.aborted) return null
      if (latest) {
        setAttempt(latest)
        // 版本前进后，仍在执行的旧请求不能再覆盖这份状态。
        setSaveUnconfirmed(latest.answersVersion <= attempt.answersVersion)
        if (latest.status === 'submitted') {
          setAnswers(latest.answers)
          return null
        }
        if (latest.answersVersion > attempt.answersVersion && sameAnswers(questions, choices, latest.answers)) {
          return latest
        }
      }
      throw error
    }
    if (signal?.aborted) return null
    if (data.roleId !== attempt.roleId || data.questions.length !== total
      || data.questions.some((item) => !questions.some((question) => question.id === item.id))) {
      throw new Error('服务器返回的题目与当前测评不一致，请重新进入测评')
    }
    if (data.status === 'submitted') throw new Error('测评已经提交，不能再保存答案')
    if (!sameAnswers(questions, choices, data.answers)) {
      throw new Error('服务器尚未确认全部答案，请重新保存')
    }
    setAttempt(data)
    setSaveUnconfirmed(false)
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
      const savedAttempt = await storeAnswers(signal)
      if (savedAttempt && !signal?.aborted) {
        setAutoSavedAt(mode === 'auto' ? new Date().toLocaleTimeString('zh-CN', { hour12: false }) : '')
        setError('')
      }
    } catch (error) {
      if (signal?.aborted || (error instanceof ApiError && error.status === 401)) return
      setFailedSave(mode)
      setError(error instanceof Error ? error.message : '保存答案失败，请重试')
    } finally {
      pending.current = false
      if (!signal?.aborted) setSaving(null)
    }
  }

  async function submit() {
    if (!attempt || !question || submitted || pending.current) return
    const missing = questions.findIndex((item) => !(answers[item.id]?.length))
    if (missing !== -1) {
      setCurrent(missing)
      setError(`还有 ${total - answered} 题未作答，请先完成第 ${missing + 1} 题`)
      return
    }
    const signal = request.current?.signal
    pending.current = true
    setSubmitting(true)
    setFailedSave(null)
    setError('')
    try {
      const data = await storeAnswers(signal)
      if (!data || signal?.aborted) return
      await submitAttempt(data.id, signal)
      if (!signal?.aborted) setAttempt({ ...data, status: 'submitted' })
    } catch (error) {
      if (signal?.aborted || (error instanceof ApiError && error.status === 401)) return
      // 请求中断时服务器可能已经提交成功，再查询一次确认状态。
      const latest = await getAttempt(attempt.id, signal).catch(() => null)
      if (signal?.aborted) return
      if (latest?.status === 'submitted') {
        setAttempt(latest)
        setAnswers(latest.answers)
        return
      }
      setFailedSave('manual')
      setError(error instanceof Error ? error.message : '提交测评失败，请重试')
    } finally {
      pending.current = false
      if (!signal?.aborted) setSubmitting(false)
    }
  }

  const syncState: SyncState = submitted
    ? 'submitted'
    : submitting ? 'submitting'
    : saving ? 'saving'
    : saveUnconfirmed || (failedSave && changed) ? 'failed'
    : changed ? 'unsaved'
    : 'saved'

  const submitNote = submitted
    ? '测评已提交，答案不可再修改。'
    : submitting ? '正在保存答案并提交测评…'
    : saving ? '正在保存答案…'
    : question ? '提交前将自动保存答案'
    : '题目加载完成后才可保存和提交。'

  const saveDisabled = loading || !question || busy || submitted || !changed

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
                  </div>
                  <div className="assessment-question-actions">
                    <button
                      type="button"
                      className="assessment-btn-ghost assessment-mark"
                      aria-pressed={marked}
                      disabled={submitted}
                      onClick={() => setMarks(marked
                        ? marks.filter((id) => id !== question.id)
                        : [...marks, question.id])}
                    >
                      <span aria-hidden="true">{marked ? '★' : '☆'} </span>
                      {marked ? '取消标记' : '标记不确定'}
                    </button>
                    <button
                      type="button"
                      className="assessment-btn-ghost"
                      disabled={locked || selected.length === 0}
                      onClick={() => {
                        setFailedSave(null)
                        setAnswers((prev) => ({ ...prev, [question.id]: [] }))
                        setError('')
                      }}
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

                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={`${done ? 'answered' : ''}${position === index ? ' current' : ''}`}
                          aria-label={`第 ${position + 1} 题，${done ? '已作答' : '未作答'}${flagged ? '，标记不确定' : ''}`}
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
                      onClick={submit}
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
