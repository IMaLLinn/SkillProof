import { type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import {
  classifyReviewQuestion,
  fetchAttemptReview,
  selectReviewQuestions,
  type ReviewCategory,
  type ReviewFilter,
  type ReviewQuestion,
} from '../../lib/attemptReview'
import '../../styles/attempt-review.css'

type ReviewState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; questions: ReviewQuestion[] }

const FILTER_OPTIONS: { value: ReviewFilter; label: string }[] = [
  { value: 'all', label: '全部题目' },
  { value: 'wrong', label: '只看错题' },
  { value: 'uncertain', label: '不确定题' },
  { value: 'uncertain_correct', label: '不确定但答对' },
  { value: 'uncertain_wrong', label: '不确定且答错' },
  { value: 'plain_wrong', label: '普通错题' },
]

const EMPTY_TEXT: Record<ReviewFilter, string> = {
  all: '本次没有可回看的题目。',
  wrong: '本次没有错题。',
  uncertain: '本次没有标记不确定的题目。',
  uncertain_correct: '本次没有不确定但答对的题目。',
  uncertain_wrong: '本次没有不确定且答错的题目。',
  plain_wrong: '本次没有普通错题。',
}

const CATEGORY_BADGE: Partial<Record<ReviewCategory, { label: string; className: string }>> = {
  uncertain_correct: { label: '★ 不确定但答对', className: 'is-uncertain-correct' },
  uncertain_wrong: { label: '★ 不确定且答错', className: 'is-uncertain-wrong' },
  plain_wrong: { label: '普通错题', className: 'is-plain-wrong' },
}

export interface AttemptReviewHandle {
  openWrongQuestions: () => void
}

interface AttemptReviewProps {
  attemptId: string
  reviewRef?: Ref<AttemptReviewHandle>
}

export function AttemptReview({ attemptId, reviewRef }: AttemptReviewProps) {
  const [expanded, setExpanded] = useState(false)
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [state, setState] = useState<ReviewState>({ status: 'idle' })
  const sectionRef = useRef<HTMLElement | null>(null)
  const panelId = useId()
  const loading = state.status === 'loading'

  useImperativeHandle(reviewRef, () => ({
    openWrongQuestions() {
      setExpanded(true)
      setFilter('wrong')
      setState((current) => (current.status === 'idle' || current.status === 'error' ? { status: 'loading' } : current))
      if (typeof sectionRef.current?.scrollIntoView === 'function') {
        sectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    },
  }))

  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    fetchAttemptReview(attemptId, controller.signal)
      .then(({ questions }) => {
        if (!controller.signal.aborted) setState({ status: 'ready', questions })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [attemptId, loading])

  function toggleReview() {
    if (state.status === 'idle') setState({ status: 'loading' })
    setExpanded(!expanded)
  }

  const readyQuestions = state.status === 'ready' ? state.questions : []
  const visibleQuestions = state.status === 'ready' ? selectReviewQuestions(readyQuestions, filter) : []
  const uncertainCorrectCount = readyQuestions.filter((q) => classifyReviewQuestion(q) === 'uncertain_correct').length
  const uncertainWrongCount = readyQuestions.filter((q) => classifyReviewQuestion(q) === 'uncertain_wrong').length
  const plainWrongCount = readyQuestions.filter((q) => classifyReviewQuestion(q) === 'plain_wrong').length

  return (
    <section ref={sectionRef} className="result-section attempt-review" aria-labelledby={`${panelId}-title`}>
      <h2 className="attempt-review__heading" id={`${panelId}-title`}>
        <button
          type="button"
          className="attempt-review__toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={toggleReview}
        >
          {expanded ? '收起本次作答' : '查看本次作答'}
          <span className="attempt-review__chevron" aria-hidden="true" />
        </button>
      </h2>
      <div id={panelId} hidden={!expanded} className="attempt-review__panel">
        {loading && <p role="status" className="result-empty">正在加载本次作答…</p>}
        {state.status === 'error' && (
          <div className="result-empty">
            <p role="alert">暂时无法加载本次作答。</p>
            <button type="button" className="result-state__action" onClick={() => setState({ status: 'loading' })}>
              重试
            </button>
          </div>
        )}
        {state.status === 'ready' && (
          <>
            <div className="attempt-review__toolbar">
              <div className="attempt-review__filters" role="group" aria-label="题目筛选">
                {FILTER_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p role="status">共 {visibleQuestions.length} 道题</p>
            </div>
            <p className="attempt-review__summary">
              复盘分类：不确定但答对 {uncertainCorrectCount} 题 · 不确定且答错 {uncertainWrongCount} 题 · 普通错题 {plainWrongCount} 题
            </p>
            {visibleQuestions.length === 0 ? (
              <p className="result-empty">{EMPTY_TEXT[filter]}</p>
            ) : (
              <ol className="attempt-review__questions" aria-label="作答明细" role="list">
                {visibleQuestions.map(({ question, number }) => (
                  <li key={question.id}><QuestionCard question={question} number={number} /></li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function QuestionCard({ question, number }: { question: ReviewQuestion; number: number }) {
  const category = classifyReviewQuestion(question)
  const badge = CATEGORY_BADGE[category]

  return (
    <article className="attempt-review__card" data-review-category={category}>
      <div className="attempt-review__meta">
        <span>第 {number} 题 · {question.type === 'single' ? '单选题' : '多选题'}</span>
        <div className="attempt-review__status">
          {badge && (
            <span className={`attempt-review__badge ${badge.className}`}>
              {badge.label}
            </span>
          )}
          <strong className="attempt-review__verdict" data-correct={question.isCorrect}>
            {question.isCorrect ? '答对' : '答错'}
          </strong>
        </div>
      </div>
      <h3>{question.stem}</h3>
      <ul className="attempt-review__options" aria-label="选项" role="list">
        {question.options.map((option) => (
          <li key={option.id}>
            <span className="attempt-review__option-id">{option.id}.</span>
            <span className="attempt-review__option-text">{option.text}</span>
            <span className="attempt-review__marks">
              {question.selected.includes(option.id) && <span>本人选择</span>}
              {question.correct.includes(option.id) && <strong>正确选项</strong>}
            </span>
          </li>
        ))}
      </ul>
      <div className="attempt-review__explanation">
        <strong>解析</strong>
        <p>{question.explanation || '暂无解析。'}</p>
      </div>
    </article>
  )
}
