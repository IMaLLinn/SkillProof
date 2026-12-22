import { useId, useEffect, useState } from 'react'
import {
  checkLearningAnswer,
  fetchRecommendations,
  type LearningQuestion,
  type RecommendationsResponse,
} from '../../lib/reportApi'
import { buildGroupMeta } from '../../lib/reportUtils'
import '../../styles/recommendations.css'

type State =
  | { status: 'loading' }
  | ({ status: 'ready' } & RecommendationsResponse)
  | { status: 'error' }

interface LearningRecommendationsProps {
  attemptId: string
  onOpenWrongReview?: () => void
  onOpenWrongbook?: () => void
}

function buildUnmatchedMessage(
  hasMatchedItems: boolean,
  wrongCount: number | null,
  unmatchedQuestionNumbers: number[],
): string {
  const numberLabel = unmatchedQuestionNumbers.length > 0
    ? `（第 ${unmatchedQuestionNumbers.join('、')} 题）`
    : ''
  if (hasMatchedItems) {
    return `另有 ${unmatchedQuestionNumbers.length} 道错题${numberLabel}暂未匹配到对应学习资料（可能尚无对应资料或题库版本已更新），系统不推荐无关资料。`
  }
  if (wrongCount !== null && wrongCount > 0) {
    return `本次答错 ${wrongCount} 道题${numberLabel}，但当前题库版本中暂未匹配到对应的学习资料，系统不推荐无关资料。`
  }
  return '本次错题暂未匹配到对应的学习资料（可能尚无对应资料或题库版本已更新），系统不推荐无关资料。'
}

export function LearningRecommendations({
  attemptId,
  onOpenWrongReview,
  onOpenWrongbook,
}: LearningRecommendationsProps) {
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

  const showUnmatchedNotice =
    state.status === 'ready' &&
    !state.allCorrect &&
    (state.items.length === 0 || state.unmatchedQuestionNumbers.length > 0)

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
      {state.status === 'ready' && state.allCorrect && state.items.length === 0 && (
        <p className="result-empty" role="status">本次全部答对，暂无需要复习的考点。</p>
      )}
      {state.status === 'ready' && state.items.map((dimension, index) => {
        const showResourceNumbers = dimension.resources.length > 1
        return (
          <div
            className="learning-group"
            hidden={!expanded && index >= 3}
            key={`${dimension.id}-${dimension.resources[0]?.topicId ?? ''}-${dimension.resources[0]?.title ?? index}`}
          >
            <header className="learning-group-header">
              <h3>{dimension.name}</h3>
              <p>{buildGroupMeta(dimension)}</p>
            </header>
            <ul className="learning-list">
              {dimension.resources.map((resource) => (
                <li className="learning-resource" key={resource.topicId + resource.title}>
                  <div className="learning-resource-main">
                    <h4>{resource.title}</h4>
                    {showResourceNumbers && resource.questionNumbers && resource.questionNumbers.length > 0 && (
                      <p className="learning-resource-meta">
                        关联第 {resource.questionNumbers.join('、')} 题
                      </p>
                    )}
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
        )
      })}
      {state.status === 'ready' && state.items.length > 3 && (
        <button className="learning-fold" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起 ⌃' : `展开其余${state.items.length - 3}条建议 ﹀`}
        </button>
      )}
      {showUnmatchedNotice && (
        <div className="result-empty learning-fallback" role="status">
          <p className="learning-fallback__message">
            {buildUnmatchedMessage(
              state.items.length > 0,
              state.wrongCount,
              state.unmatchedQuestionNumbers,
            )}
          </p>
          <p className="learning-fallback__hint">
            建议先查看本次错题解析，或前往错题本复习与重练。
          </p>
          {(onOpenWrongReview || onOpenWrongbook) && (
            <div className="learning-fallback__actions">
              {onOpenWrongReview && (
                <button type="button" className="result-state__action" onClick={onOpenWrongReview}>
                  查看错题解析
                </button>
              )}
              {onOpenWrongbook && (
                <button type="button" className="result-state__action" onClick={onOpenWrongbook}>
                  进入错题本
                </button>
              )}
            </div>
          )}
        </div>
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
