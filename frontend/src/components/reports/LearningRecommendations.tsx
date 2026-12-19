import { useId, useEffect, useState } from 'react'
import { checkLearningAnswer, type LearningQuestion, fetchRecommendations, type Recommendation } from '../../lib/reportApi'
import '../../styles/recommendations.css'

type State =
  | { status: 'loading' }
  | { status: 'ready'; items: Recommendation[]; allCorrect: boolean }
  | { status: 'error' }

export function LearningRecommendations({ attemptId }: { attemptId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [expanded, setExpanded] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchRecommendations(attemptId, controller.signal)
      .then((payload) => {
        if (!controller.signal.aborted) setState({ status: 'ready', ...payload })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [attemptId, retry])

  function reload() {
    setState({ status: 'loading' })
    setRetry((value) => value + 1)
  }

  return (
    <section className="result-section" aria-labelledby="result-learning-title">
      <h2 className="result-section__title" id="result-learning-title">学习建议</h2>
      {state.status === 'loading' && (
        <p className="result-empty" role="status">正在加载学习建议…</p>
      )}
      {state.status === 'error' && (
        <div className="result-empty learning-status">
          <p role="status">暂时无法加载学习建议。</p>
          <button type="button" className="result-state__action" onClick={reload}>重试</button>
        </div>
      )}
      {state.status === 'ready' && state.items.length === 0 && (
        <p className="result-empty" role="status">{state.allCorrect ? '本次全部答对，暂无需要复习的考点。' : '本次暂无学习建议。'}</p>
      )}
      {state.status === 'ready' && state.items.map((dimension, index) => (
        <div className="learning-group" hidden={!expanded && index >= 3} key={dimension.id + dimension.resources[0]?.title}>
          <header className="learning-group-header">
            <h3>{dimension.name}</h3>
            <p>{dimension.resources[0]?.questionNumbers?.length ? '关联第' + dimension.resources[0].questionNumbers.join('、') + '题' : dimension.description}</p>
          </header>
          <ul className="learning-list">
            {dimension.resources.map((resource) => (
              <li className="learning-resource" key={resource.topicId}>
                <div className="learning-resource-main">
                  <h4>{resource.title}</h4>
                  <p className="learning-copy">{resource.summary}</p>
                </div>
                <div className="learning-action">
                  <a className="learning-reference" href={resource.url} target="_blank" rel="noopener noreferrer">
                    打开资料 <span aria-hidden="true">↗</span>
                    <span className="result-visually-hidden">（{resource.topic}，在新标签页打开）</span>
                  </a>
                  <p>{resource.source}</p>
                </div>
                {resource.practice && <Practice attemptId={attemptId} question={resource.practice} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {state.status === 'ready' && state.items.length > 3 && (
        <button className="learning-fold" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起 ⌃' : `展开其余${state.items.length - 3}条建议 ﹀`}
        </button>
      )}
    </section>
  )
}

function Practice({ attemptId, question }: { attemptId: string; question: LearningQuestion }) {
  const name = useId()
  const [selected, select] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function check() {
    setBusy(true)
    try {
      const result = await checkLearningAnswer(attemptId, question, selected)
      setMessage((result.isCorrect ? '回答正确。' : '回答有误，正确选项为' + result.correct.join('、') + '。') + result.explanation)
    } catch {
      setMessage('暂时无法核对，请刷新报告后重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="learning-practice">
      <summary>练一道</summary>
      <div className="learning-practice-body">
        <p>{question.stem}</p>
        {question.options.map(option => (
          <label key={option.id}>
            <input type="radio" name={name} disabled={busy} checked={selected === option.id}
              onChange={() => { select(option.id); setMessage('') }} />
            {option.id}. {option.text}
          </label>
        ))}
        <button className="result-state__action" disabled={!selected || busy} onClick={check}>
          {busy ? '核对中…' : '核对答案'}
        </button>
        <p role="status">{message}</p>
      </div>
    </details>
  )
}
