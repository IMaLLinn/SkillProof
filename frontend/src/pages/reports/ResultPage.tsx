import { useEffect, useRef, useState } from 'react'
import { AttemptReview, type AttemptReviewHandle } from '../../components/reports/AttemptReview'
import { PopulationComparison } from '../../components/reports/PopulationComparison'
import { DimensionBars } from '../../components/reports/DimensionBars'
import { LearningRecommendations } from '../../components/reports/LearningRecommendations'
import type { ReactNode } from 'react'
import TopNav, { type SharedTopNavConfig } from '../../components/TopNav'
import { fetchReport } from '../../lib/reportApi'
import type { ReportLoadError } from '../../lib/reportApi'
import {
  compareDimensionRatios,
  dateText,
  orderDimensions,
  rankLabels,
  scoreText,
  selectWeakDimensions,
} from '../../lib/reportUtils'
import type { Report } from '../../types/report'
import '../../styles/report.css'

type PageState =
  | { status: 'loading' }
  | { status: 'ready'; report: Report; attemptId: string }
  | { status: 'error'; error: ReportLoadError; attemptId: string }

const ERROR_TITLE: Record<ReportLoadError['kind'], string> = {
  unauthorized: '需要登录后查看',
  forbidden: '无权查看这份报告',
  notFound: '没有找到这份报告',
  conflict: '这次测评还没有结果',
  server: '报告加载失败',
  network: '网络连接失败',
}

interface ResultPageProps {
  attemptId: string
  /** 打开历史测评记录页；未传入时不显示该入口，保持组件可独立使用。 */
  onOpenHistory?: () => void
  onOpenWrongbook?: () => void
  topNav?: SharedTopNavConfig
}

export function ResultPage({ attemptId, onOpenHistory, onOpenWrongbook, topNav }: ResultPageProps) {
  const [state, setState] = useState<PageState>({ status: 'loading' })
  const [reloadToken, setReloadToken] = useState(0)
  const attemptReviewRef = useRef<AttemptReviewHandle>(null)

  useEffect(() => {
    const controller = new AbortController()

    fetchReport(attemptId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setState(
          result.ok
            ? { status: 'ready', report: result.report, attemptId }
            : { status: 'error', error: result.error, attemptId },
        )
      })
      .catch(() => {
        // 主动取消（切换报告或组件卸载）不更新界面。
      })

    return () => controller.abort()
  }, [attemptId, reloadToken])

  /** 重试时先回到加载态，再触发一次请求。 */
  const handleRetry = () => {
    setState({ status: 'loading' })
    setReloadToken((value) => value + 1)
  }

  const wrapWithShell = (content: ReactNode) => {
    if (!topNav) return content
    return (
      <div className="app-shell">
        <TopNav active="report" {...topNav} />
        {topNav.accountError && (
          <div className="app-account-alert-wrap">
            <p className="app-alert" role="alert">{topNav.accountError}</p>
          </div>
        )}
        {content}
      </div>
    )
  }

  if (state.status === 'loading' || ('attemptId' in state && state.attemptId !== attemptId)) {
    return wrapWithShell(
      <main className="result-page" aria-busy="true">
        <p className="result-state__hint">正在加载测评报告…</p>
        <div className="result-skeleton result-skeleton--title" />
        <div className="result-skeleton" />
        <div className="result-skeleton result-skeleton--chart" />
      </main>,
    )
  }

  if (state.status === 'error') {
    const { error } = state
    const retryable = error.kind === 'network' || error.kind === 'server'
    return wrapWithShell(
      <main className="result-page">
        <div className="result-state" role="alert">
          <h1 className="result-state__title">{ERROR_TITLE[error.kind]}</h1>
          <p className="result-state__message">{error.message}</p>
          {error.kind === 'unauthorized' && (
            <p className="result-state__hint">请返回登录页重新登录后，再打开这份测评报告。</p>
          )}
          {retryable && (
            <button type="button" className="result-state__action" onClick={handleRetry}>
              重新加载
            </button>
          )}
        </div>
      </main>,
    )
  }

  const { report } = state
  const dimensions = orderDimensions(report.dimensions)

  if (dimensions.length === 0) {
    return wrapWithShell(
      <main className="result-page">
        <div className="result-state" role="alert">
          <h1 className="result-state__title">报告数据不完整</h1>
          <p className="result-state__message">
            这份报告没有返回知识维度得分，暂时无法生成能力画像，请稍后重试或联系管理员。
          </p>
        </div>
      </main>,
    )
  }

  const weakItems = selectWeakDimensions(report.weakDimensions, 3)
  const weakNumbers = rankLabels(weakItems)
  const allFullScore = report.weakDimensions.length === 0

  return wrapWithShell(
    <main className="result-page">
      <header className="result-header">
        <p className="result-header__eyebrow">测评报告</p>
        <h1 className="result-header__title">{report.roleName} · 能力画像</h1>
        <p className="result-header__meta">
          提交时间 {dateText(report.submittedAt)}
          {' · '}评分模型 {report.modelVersion}
        </p>
      </header>

      <section className="result-stat-band" aria-label="总分概览">
        <div className="result-stat">
          <span className="result-stat__label">综合分</span>
          <strong className="result-stat__value">{scoreText(report.score)}</strong>
          <span className="result-stat__note">
            {['role-difficulty-1-2-5-v1', 'role-difficulty-1-2-3-v2'].includes(report.modelVersion) ? '岗位与题目难度加权分' : '题目难度加权分'}
            ，0–100，不设及格线
          </span>
        </div>
        <div className="result-stat">
          <span className="result-stat__label">正确题数</span>
          <strong className="result-stat__value">
            {report.correctCount} / {report.questionCount}
          </strong>
          <span className="result-stat__note">多选题按正确选项集合完整计分</span>
        </div>
        <div className="result-stat">
          <span className="result-stat__label">测评题数</span>
          <strong className="result-stat__value">{report.questionCount} 道</strong>
          <span className="result-stat__note">六个知识维度均需有实际题目</span>
        </div>
      </section>

      <p className="result-notice">
        本页只描述本次抽取题目的作答表现，不代表完整工程能力、岗位胜任力或就业概率。
      </p>

      <AttemptReview key={`review-${attemptId}`} attemptId={attemptId} reviewRef={attemptReviewRef} />

      <section className="result-section" aria-labelledby="result-charts-title">
        <h2 className="result-section__title" id="result-charts-title">
          六维知识表现
        </h2>
        <div className="result-charts">
          <PopulationComparison key={report.id} roleId={report.roleId} dimensions={dimensions} />
          <DimensionBars dimensions={dimensions} />
        </div>
      </section>

      <section className="result-section" aria-labelledby="result-weak-title">
        <h2 className="result-section__title" id="result-weak-title">
          薄弱维度与优先提升方向
        </h2>
        {allFullScore ? (
          <p className="result-empty">六个维度均为满分，本次没有需要优先补强的维度。</p>
        ) : (
          <ol className="result-weak">
            {weakItems.map((item, index) => {
              const previous = weakItems[index - 1]
              const next = weakItems[index + 1]
              const tied =
                (previous !== undefined && compareDimensionRatios(previous, item) === 0) ||
                (next !== undefined && compareDimensionRatios(item, next) === 0)
              return (
                <li className="result-weak__item" key={item.id}>
                  <span className="result-weak__rank" aria-hidden="true">
                    {weakNumbers[index]}
                  </span>
                  <div className="result-weak__body">
                    <p className="result-weak__name">
                      {item.name}
                      <span className="result-weak__score">维度分 {scoreText(item.score)}</span>
                      {tied && <span className="result-weak__tie">并列</span>}
                    </p>
                    <p className="result-weak__detail">
                      答对 {item.correct} / {item.total}{' '}
                      题，建议优先复习该维度的知识点与错题解析。
                    </p>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        <p className="result-hint">
          排序依据：后端按未舍入维度分从低到高排列，并列时按固定维度顺序；第 3 名后的同分项会一并列出，因此条目可能多于三项。排序只描述本次测评结果，不代表学习效果或所需时间。
        </p>
      </section>

      <LearningRecommendations
        key={`recommendations-${attemptId}`}
        attemptId={attemptId}
        onOpenWrongReview={() => attemptReviewRef.current?.openWrongQuestions()}
        onOpenWrongbook={onOpenWrongbook}
      />

      <section className="result-section" aria-labelledby="result-table-title">
        <h2 className="result-section__title" id="result-table-title">
          维度得分明细
        </h2>
        <div className="result-table-wrap">
          <table className="result-table">
            <caption className="result-visually-hidden">六个知识维度的答对数与维度分</caption>
            <thead>
              <tr>
                <th scope="col">知识维度</th>
                <th scope="col">答对 / 题数</th>
                <th scope="col">维度分</th>
              </tr>
            </thead>
            <tbody>
              {dimensions.map((dimension) => (
                <tr key={dimension.id}>
                  <th scope="row">{dimension.name}</th>
                  <td>
                    {dimension.correct} / {dimension.total}
                  </td>
                  <td>{scoreText(dimension.score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="result-table-hint">表格可左右滑动查看完整列</p>
      </section>

      {(onOpenWrongbook || onOpenHistory) && (
        <div className="result-footer">
          {onOpenWrongbook && (
            <button type="button" className="result-footer__btn result-footer__btn--primary" onClick={onOpenWrongbook}>
              查看错题本
            </button>
          )}
          {onOpenHistory && (
            <button type="button" className="result-footer__btn" onClick={onOpenHistory}>
              查看历史测评记录
            </button>
          )}
          {onOpenHistory && (
            <span className="result-footer__note">可在历史记录页复测同一岗位并对比两次结果。</span>
          )}
        </div>
      )}
    </main>,
  )
}
