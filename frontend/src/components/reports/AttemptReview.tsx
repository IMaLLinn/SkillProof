import { type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import { fetchAttemptReview, selectReviewQuestions, type ReviewQuestion } from '../../lib/attemptReview'
import '../../styles/attempt-review.css'

type ReviewState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; questions: ReviewQuestion[] }

export interface AttemptReviewHandle {
  openWrongQuestions: () => void
}

interface AttemptReviewProps {
  attemptId: string
  reviewRef?: Ref<AttemptReviewHandle>
}

export function AttemptReview({ attemptId, reviewRef }: AttemptReviewProps) {
  const [expanded, setExpanded] = useState(false)
  const [onlyWrong, setOnlyWrong] = useState(false)
  const [state, setState] = useState<ReviewState>({ status: 'idle' })
  const sectionRef = useRef<HTMLElement | null>(null)
  const panelId = useId()
  const loading = state.status === 'loading'

  useImperativeHandle(reviewRef, () => ({
    openWrongQuestions() {
      setExpanded(true)
      setOnlyWrong(true)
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

  const visibleQuestions = state.status === 'ready' ? selectReviewQuestions(state.questions, onlyWrong) : []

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
                <button type="button" aria-pressed={!onlyWrong} onClick={() => setOnlyWrong(false)}>全部题目</button>
                <button type="button" aria-pressed={onlyWrong} onClick={() => setOnlyWrong(true)}>只看错题</button>
              </div>
              <p role="status">共 {visibleQuestions.length} 道题</p>
            </div>
            {visibleQuestions.length === 0 ? (
              <p className="result-empty">{onlyWrong ? '本次没有错题。' : '本次没有可回看的题目。'}</p>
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
  return (
    <article className="attempt-review__card">
      <div className="attempt-review__meta">
        <span>第 {number} 题 · {question.type === 'single' ? '单选题' : '多选题'}</span>
        <strong className="attempt-review__verdict" data-correct={question.isCorrect}>
          {question.isCorrect ? '答对' : '答错'}
        </strong>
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
