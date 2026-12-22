import { useEffect, useState } from 'react'
import { ApiError, getAttempt } from '../../api'
import TopNav from '../../components/TopNav'
import { DimensionBars } from '../../components/reports/DimensionBars'
import { RadarChart } from '../../components/reports/RadarChart'
import { fetchHistory, type HistoryLoadResult } from '../../lib/historyApi'
import { LIMITATION_TEXT, deltaKind, deltaText, statusText } from '../../lib/historyUtils'
import {
  masteryPercentage,
  resolveNextAction,
  summarizeHistory,
  type ScoreComparisonSummary,
  type TrendPoint,
} from '../../lib/homeSummary'
import { dateText, orderDimensions, scoreText } from '../../lib/reportUtils'
import { fetchWrongQuestions, type WrongList } from '../../lib/wrongbookApi'
import '../../styles/app-shell.css'
import '../../styles/report.css'
import '../../styles/home.css'

interface PersonalHomePageProps {
  userName: string
  onLogout: () => void
  isLoggingOut: boolean
  accountError: string
  onStart: () => void
  onContinue: (id: string) => void
  onOpenReport: (id: string) => void
  onOpenHistory: () => void
  onOpenWrongbook: () => void
  onRetest?: (roleId: string) => Promise<void>
}

type WrongState =
  | { status: 'loading' }
  | { status: 'ready'; data: WrongList }
  | { status: 'error'; message: string }

type PendingProgress = {
  attemptId: string
  answeredCount: number
  questionCount: number
}

function shortDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}/${day}`
}

function ScoreTrendChart({ series, roleName }: { series: TrendPoint[]; roleName: string }) {
  if (series.length < 2) return null

  const width = 460
  const height = 136
  const padX = 34
  const padTop = 24
  const padBottom = 26
  const innerWidth = width - padX * 2
  const innerHeight = height - padTop - padBottom

  const points = series.map((point, index) => {
    const x = series.length === 1 ? width / 2 : padX + (innerWidth * index) / (series.length - 1)
    const clamped = Math.max(0, Math.min(100, point.score))
    const y = padTop + innerHeight * (1 - clamped / 100)
    return { ...point, x, y }
  })

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const area = `${points[0].x.toFixed(1)},${(padTop + innerHeight).toFixed(1)} ${polyline} ${points[points.length - 1].x.toFixed(1)},${(padTop + innerHeight).toFixed(1)}`
  const ariaSummary = series
    .map((point, idx) => `第${idx + 1}次 ${scoreText(point.score)} 分`)
    .join('，')

  return (
    <div className="home-trend-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${roleName}同版本历史成绩变化：${ariaSummary}`}
      >
        {[0, 50, 100].map((mark) => {
          const y = padTop + innerHeight * (1 - mark / 100)
          return (
            <g key={mark}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                className="home-trend-grid"
              />
              <text x={padX - 8} y={y + 3} textAnchor="end" className="home-trend-axis">
                {mark}
              </text>
            </g>
          )
        })}
        <polygon points={area} className="home-trend-area" />
        <polyline points={polyline} className="home-trend-line" />
        {points.map((point, index) => {
          const isLatest = index === points.length - 1
          return (
            <g key={point.id}>
              <circle
                cx={point.x}
                cy={point.y}
                r={isLatest ? 4.5 : 3.5}
                className={`home-trend-dot${isLatest ? ' is-latest' : ''}`}
              />
              <text
                x={point.x}
                y={Math.max(12, point.y - 9)}
                textAnchor="middle"
                className={`home-trend-value${isLatest ? ' is-latest' : ''}`}
              >
                {scoreText(point.score)}
              </text>
              <text
                x={point.x}
                y={height - 6}
                textAnchor="middle"
                className="home-trend-date"
              >
                {shortDate(point.submittedAt)}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function ComparisonDeltaBadge({ comparison }: { comparison: ScoreComparisonSummary | null }) {
  if (!comparison) return null
  if (comparison.status === 'comparable') {
    const kind = deltaKind(comparison.scoreDelta)
    const label = kind === 'flat' ? '较上次持平' : `较上次 ${deltaText(comparison.scoreDelta)} 分`
    return <span className={`home-delta-pill is-${kind}`}>{label}</span>
  }
  if (comparison.status === 'incompatible_version') {
    return <span className="home-delta-pill is-muted">评分版本不同，不直接对比</span>
  }
  if (comparison.status === 'single_attempt') {
    return <span className="home-delta-pill is-muted">该岗位首次成绩</span>
  }
  return null
}

export default function PersonalHomePage({
  userName,
  onLogout,
  isLoggingOut,
  accountError,
  onStart,
  onContinue,
  onOpenReport,
  onOpenHistory,
  onOpenWrongbook,
  onRetest,
}: PersonalHomePageProps) {
  const [result, setResult] = useState<HistoryLoadResult | null>(null)
  const [retryCount, setRetryCount] = useState(0)
  const [wrongState, setWrongState] = useState<WrongState>({ status: 'loading' })
  const [wrongRetry, setWrongRetry] = useState(0)
  const [pendingProgress, setPendingProgress] = useState<PendingProgress | null>(null)
  const [retesting, setRetesting] = useState(false)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void fetchHistory(controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult(data)
    }).catch(() => {
      // 历史接口在主动取消时抛出异常，页面已经卸载。
    })
    return () => controller.abort()
  }, [retryCount])

  useEffect(() => {
    const controller = new AbortController()
    fetchWrongQuestions(
      { roleId: '', dimension: '', topicId: '', status: 'review', offset: 0 },
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setWrongState({ status: 'ready', data })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setWrongState({
            status: 'error',
            message: error instanceof Error ? error.message : '错题概况加载失败，请重试',
          })
        }
      })
    return () => controller.abort()
  }, [wrongRetry])

  const summary = result?.ok ? summarizeHistory(result.items) : null
  const latest = summary?.latest
  const pending = summary?.pending
  const pendingId = pending?.id

  useEffect(() => {
    if (!pendingId) return
    const controller = new AbortController()
    getAttempt(pendingId, controller.signal)
      .then((attempt) => {
        if (!controller.signal.aborted) {
          setPendingProgress({
            attemptId: attempt.id,
            answeredCount: attempt.answeredCount,
            questionCount: attempt.questionCount,
          })
        }
      })
      .catch(() => {
        // 附加进度读取失败时不阻塞首页展示。
      })
    return () => controller.abort()
  }, [pendingId])

  const reportId = latest?.score != null ? latest.reportId : null
  const dimensions = latest?.dimensions ? orderDimensions(latest.dimensions) : null
  const wrongCounts = wrongState.status === 'ready' ? wrongState.data.counts : null
  const masteryRate = wrongCounts ? masteryPercentage(wrongCounts) : null
  const activePendingProgress =
    pendingId && pendingProgress?.attemptId === pendingId ? pendingProgress : null
  const pendingPercent =
    activePendingProgress && activePendingProgress.questionCount > 0
      ? Math.round((activePendingProgress.answeredCount / activePendingProgress.questionCount) * 100)
      : null
  const nextAction = summary ? resolveNextAction(summary, wrongCounts) : null

  function retryHistory() {
    setResult(null)
    setRetryCount((count) => count + 1)
  }

  function retryWrongbook() {
    setWrongState({ status: 'loading' })
    setWrongRetry((count) => count + 1)
  }

  async function handleRetest(roleId: string) {
    if (!onRetest) {
      onStart()
      return
    }
    if (retesting || isLoggingOut) return
    setRetesting(true)
    setActionError('')
    try {
      await onRetest(roleId)
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : '复测创建失败，请稍后重试')
    } finally {
      setRetesting(false)
    }
  }

  return (
    <div className="app-shell home-shell">
      <TopNav
        active="home"
        userName={userName}
        onLogout={onLogout}
        isLoggingOut={isLoggingOut}
        disabled={retesting}
        onOpenJobs={onStart}
        onOpenHistory={onOpenHistory}
        onOpenWrongbook={onOpenWrongbook}
      />

      <main className="home-main">
        <div className="home-content">
          {accountError && <p className="app-alert home-alert" role="alert">{accountError}</p>}
          {actionError && <p className="app-alert home-alert" role="alert">{actionError}</p>}

          <div className="home-hero">
            <div>
              <h1>个人首页</h1>
              <p className="home-subtitle">
                你好，{userName}。追踪最近测评表现、六维能力画像与错题复习进度。
              </p>
            </div>
            <div className="home-hero-actions">
              {pending ? (
                <button
                  type="button"
                  className="sp-btn-primary"
                  disabled={retesting || isLoggingOut}
                  onClick={() => onContinue(pending.id)}
                >
                  继续测评
                </button>
              ) : (
                <button
                  type="button"
                  className="sp-btn-primary"
                  disabled={retesting || isLoggingOut}
                  onClick={onStart}
                >
                  开始测评
                </button>
              )}
              {reportId && (
                <button
                  type="button"
                  className="sp-btn-secondary"
                  disabled={retesting || isLoggingOut}
                  onClick={() => onOpenReport(reportId)}
                >
                  查看最近报告
                </button>
              )}
            </div>
          </div>

          {result === null && (
            <section className="home-card home-state-card" aria-busy="true">
              <p role="status">正在加载测评概况…</p>
            </section>
          )}

          {result && !result.ok && (
            <section className="home-card home-state-card home-state-card--error">
              <p role="alert">{result.error.message}</p>
              <button type="button" className="sp-btn-secondary" onClick={retryHistory}>
                重新加载
              </button>
            </section>
          )}

          {summary && (
            <>
              {/* 场景化下一步行动引导卡片：首次登录 / 测评进行中 / 复习错题 / 复测 */}
              {nextAction === 'first_assessment' && (
                <section className="home-card home-action-banner home-action-banner--welcome" aria-labelledby="home-next-title">
                  <div className="home-action-main">
                    <span className="home-badge">开始首次测评</span>
                    <h2 id="home-next-title">选择目标岗位，生成你的第一份六维能力画像</h2>
                    <p className="home-action-desc">
                      当前还没有测评记录。完成一次 18 题的基础能力自测后，这里会展示你的六维得分、薄弱维度、错题复习进度与同岗位成绩变化。
                    </p>
                    <div className="home-action-buttons">
                      <button type="button" className="sp-btn-primary" onClick={onStart}>
                        选择岗位并开始首次测评
                      </button>
                    </div>
                  </div>
                  <ol className="home-onboarding-steps">
                    <li>
                      <span className="home-step-num">01</span>
                      <div>
                        <strong>选择目标岗位</strong>
                        <p>支持后端、前端、算法与测试开发四个方向</p>
                      </div>
                    </li>
                    <li>
                      <span className="home-step-num">02</span>
                      <div>
                        <strong>完成 18 题自测</strong>
                        <p>作答自动保存，离开页面可随时继续</p>
                      </div>
                    </li>
                    <li>
                      <span className="home-step-num">03</span>
                      <div>
                        <strong>复习错题与复测</strong>
                        <p>查看六维画像、按考点重练并对比进步</p>
                      </div>
                    </li>
                  </ol>
                </section>
              )}

              {nextAction === 'continue' && pending && (
                <section className="home-card home-action-banner home-action-banner--progress" aria-labelledby="home-next-title">
                  <div className="home-action-head">
                    <div>
                      <span className="home-badge">测评进行中</span>
                      <h2 id="home-next-title">继续「{pending.roleName}」能力测评</h2>
                      <p className="home-action-desc">
                        创建于 {dateText(pending.createdAt)}，已保存的答案会完整保留，提交后将立即生成六维能力报告。
                      </p>
                    </div>
                    <div className="home-action-buttons">
                      <button
                        type="button"
                        className="sp-btn-primary"
                        onClick={() => onContinue(pending.id)}
                      >
                        继续作答
                      </button>
                      <button
                        type="button"
                        className="sp-btn-secondary"
                        onClick={onStart}
                      >
                        查看岗位说明
                      </button>
                    </div>
                  </div>
                  {activePendingProgress && pendingPercent !== null && (
                    <div className="home-progress-strip">
                      <div className="home-progress-meta">
                        <span>
                          当前进度：已答 <strong>{activePendingProgress.answeredCount}</strong> / {activePendingProgress.questionCount} 题
                        </span>
                        <span className="home-progress-percent">{pendingPercent}%</span>
                      </div>
                      <div
                        className="home-progress-track"
                        role="progressbar"
                        aria-label="进行中测评答题进度"
                        aria-valuemin={0}
                        aria-valuemax={activePendingProgress.questionCount}
                        aria-valuenow={activePendingProgress.answeredCount}
                      >
                        <span className="home-progress-fill" style={{ width: `${pendingPercent}%` }} />
                      </div>
                    </div>
                  )}
                </section>
              )}

              {nextAction === 'review_wrongbook' && latest && wrongCounts && (
                <section className="home-card home-action-banner" aria-labelledby="home-next-title">
                  <div className="home-action-head">
                    <div>
                      <span className="home-badge">建议下一步 · 复习错题</span>
                      <h2 id="home-next-title">你有 {wrongCounts.review} 道待复习错题</h2>
                      <p className="home-action-desc">
                        {summary.weakDimensions.length > 0
                          ? `最近一次「${latest.roleName}」测评中，${summary.weakDimensions.slice(0, 2).map((d) => d.name).join('、')}有待加强。先重练错题并确认掌握，再复测检验巩固效果。`
                          : '先通过错题本重练巩固，再进行同岗位复测对比变化。'}
                      </p>
                    </div>
                    <div className="home-action-buttons">
                      <button type="button" className="sp-btn-primary" onClick={onOpenWrongbook}>
                        去复习错题
                      </button>
                      <button
                        type="button"
                        className="sp-btn-secondary"
                        disabled={retesting || isLoggingOut}
                        onClick={() => void handleRetest(latest.roleId)}
                      >
                        {retesting ? '正在创建复测…' : `复测${latest.roleName}`}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {nextAction === 'retest' && latest && (
                <section className="home-card home-action-banner" aria-labelledby="home-next-title">
                  <div className="home-action-head">
                    <div>
                      <span className="home-badge">建议下一步 · 复测巩固</span>
                      <h2 id="home-next-title">
                        {wrongCounts && wrongCounts.all > 0
                          ? `已标记掌握全部 ${wrongCounts.mastered} 道错题，可以复测验证`
                          : `已完成「${latest.roleName}」测评，可复测或体验其他岗位`}
                      </h2>
                      <p className="home-action-desc">
                        同岗位复测会优先抽取未测题目，提交后可在首页与历史记录页对比两次六维变化。
                      </p>
                    </div>
                    <div className="home-action-buttons">
                      <button
                        type="button"
                        className="sp-btn-primary"
                        disabled={retesting || isLoggingOut}
                        onClick={() => void handleRetest(latest.roleId)}
                      >
                        {retesting ? '正在创建复测…' : `复测${latest.roleName}`}
                      </button>
                      <button type="button" className="sp-btn-secondary" onClick={onStart}>
                        选择其他岗位
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* 关键真实指标概览 */}
              <section className="home-kpi-grid" aria-label="学习数据概览">
                <article className="home-kpi-card">
                  <span className="home-kpi-label">最近测评成绩</span>
                  <div className="home-kpi-value-row">
                    <strong className="home-kpi-value">
                      {latest
                        ? latest.score === null ? '分数不可用' : `${scoreText(latest.score)} 分`
                        : '暂无'}
                    </strong>
                  </div>
                  <div className="home-kpi-meta">
                    <span>
                      {latest
                        ? `${latest.roleName} · ${shortDate(latest.submittedAt ?? latest.createdAt)}`
                        : '完成首次测评后显示'}
                    </span>
                    <ComparisonDeltaBadge comparison={summary.comparison} />
                  </div>
                </article>

                <article className="home-kpi-card">
                  <span className="home-kpi-label">已完成测评</span>
                  <strong className="home-kpi-value">{summary.completed} 次</strong>
                  <div className="home-kpi-meta">
                    <span>
                      {summary.completed > 0
                        ? `覆盖 ${summary.testedRoleCount} 个岗位${pending ? ' · 另有 1 场进行中' : ''}`
                        : pending ? '当前有 1 场进行中测评' : '尚未提交任何测评'}
                    </span>
                  </div>
                </article>

                <article className="home-kpi-card">
                  <span className="home-kpi-label">待复习错题</span>
                  <strong className="home-kpi-value">
                    {wrongState.status === 'ready'
                      ? `${wrongState.data.counts.review} 题`
                      : wrongState.status === 'loading' ? '加载中…' : '—'}
                  </strong>
                  <div className="home-kpi-meta">
                    <span>
                      {wrongState.status === 'ready'
                        ? wrongState.data.counts.all > 0
                          ? `累计收集 ${wrongState.data.counts.all} 道错题`
                          : '暂无已收集错题'
                        : '读取错题本统计'}
                    </span>
                  </div>
                </article>

                <article className="home-kpi-card">
                  <span className="home-kpi-label">错题掌握进度</span>
                  <strong className="home-kpi-value">
                    {wrongState.status === 'ready'
                      ? masteryRate === null ? '暂无错题' : `${masteryRate}%`
                      : wrongState.status === 'loading' ? '加载中…' : '—'}
                  </strong>
                  {wrongCounts && wrongCounts.all > 0 ? (
                    <div className="home-kpi-progress">
                      <div
                        className="home-mini-track"
                        role="progressbar"
                        aria-label="错题已掌握比例"
                        aria-valuemin={0}
                        aria-valuemax={wrongCounts.all}
                        aria-valuenow={wrongCounts.mastered}
                      >
                        <span className="home-mini-fill" style={{ width: `${masteryRate ?? 0}%` }} />
                      </div>
                      <span className="home-kpi-meta-text">
                        已掌握 {wrongCounts.mastered} / {wrongCounts.all} 题
                      </span>
                    </div>
                  ) : (
                    <div className="home-kpi-meta">
                      <span>提交测评后自动收集错题</span>
                    </div>
                  )}
                </article>
              </section>

              {/* 主仪表盘两栏内容区 */}
              <div className={`home-dashboard-grid${latest ? '' : ' is-single'}`}>
                <div className="home-col-primary">
                  {latest && (
                    <section className="home-card home-profile" aria-labelledby="home-profile-title">
                      <div className="home-card-head">
                        <div>
                          <div className="home-card-title-row">
                            <h2 id="home-profile-title">最近一次六维得分</h2>
                            <span className="home-role-pill">{latest.roleName}</span>
                          </div>
                          <p className="home-card-sub">
                            提交于 {dateText(latest.submittedAt)} · 评分规则 {latest.modelVersion}
                          </p>
                        </div>
                        {reportId && (
                          <button
                            type="button"
                            className="sp-btn-ghost"
                            onClick={() => onOpenReport(reportId)}
                          >
                            报告详情 →
                          </button>
                        )}
                      </div>

                      {dimensions ? (
                        <>
                          <div className="home-profile-charts">
                            <RadarChart dimensions={dimensions} showCaption={false} />
                            <DimensionBars dimensions={dimensions} />
                          </div>
                          <div className="home-weak-strip">
                            {summary.weakDimensions.length > 0 ? (
                              <>
                                <span className="home-weak-label">优先补强维度：</span>
                                <div className="home-weak-tags">
                                  {summary.weakDimensions.map((dim) => (
                                    <span className="home-weak-tag" key={dim.id}>
                                      {dim.name} <strong>{scoreText(dim.score)} 分</strong>
                                    </span>
                                  ))}
                                </div>
                              </>
                            ) : (
                              <span className="home-weak-label">本次六个知识维度全部满分。</span>
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="home-empty-inline">暂无六维数据</p>
                      )}
                    </section>
                  )}

                  {latest && summary.comparison && (
                    <section className="home-card home-trend-card" aria-labelledby="home-trend-title">
                      <div className="home-card-head">
                        <div>
                          <h2 id="home-trend-title">同岗位成绩变化</h2>
                          <p className="home-card-sub">
                            仅对比「{summary.comparison.roleName}」相同评分规则与抽题蓝图的历史成绩
                          </p>
                        </div>
                        <button type="button" className="sp-btn-ghost" onClick={onOpenHistory}>
                          完整对比 →
                        </button>
                      </div>

                      {summary.comparison.status === 'comparable' && (
                        <>
                          <div className="home-trend-summary">
                            <div>
                              <span className="home-trend-meta-label">上一次同版本成绩</span>
                              <strong>{scoreText(summary.comparison.previous.score)} 分</strong>
                              <span className="home-trend-meta-date">
                                {dateText(summary.comparison.previous.submittedAt)}
                              </span>
                            </div>
                            <span className="home-trend-arrow" aria-hidden="true">→</span>
                            <div>
                              <span className="home-trend-meta-label">最近一次成绩</span>
                              <strong>{scoreText(summary.comparison.latest.score)} 分</strong>
                              <span className="home-trend-meta-date">
                                {dateText(summary.comparison.latest.submittedAt)}
                              </span>
                            </div>
                            <div className="home-trend-delta-box">
                              <span className="home-trend-meta-label">真实分差</span>
                              <strong className={`home-trend-delta is-${deltaKind(summary.comparison.scoreDelta)}`}>
                                {deltaText(summary.comparison.scoreDelta)} 分
                              </strong>
                            </div>
                          </div>

                          <ScoreTrendChart
                            series={summary.comparison.series}
                            roleName={summary.comparison.roleName}
                          />

                          <div className="home-dim-deltas">
                            {summary.comparison.dimensions.map((dim) => (
                              <div className="home-dim-delta-item" key={dim.id}>
                                <span className="home-dim-delta-name">{dim.name}</span>
                                <span className={`home-dim-delta-val is-${deltaKind(dim.delta)}`}>
                                  {deltaText(dim.delta)}
                                </span>
                              </div>
                            ))}
                          </div>

                          {summary.comparison.limitations.length > 0 && (
                            <ul className="home-trend-notes">
                              {summary.comparison.limitations.map((item) => (
                                <li key={item}>{LIMITATION_TEXT[item]}</li>
                              ))}
                            </ul>
                          )}
                        </>
                      )}

                      {summary.comparison.status === 'incompatible_version' && (
                        <p className="home-empty-inline">
                          「{summary.comparison.roleName}」共有 {summary.comparison.sameRoleCount} 次已提交测评，但历史记录的评分规则或抽题蓝图版本不同，不直接计算分差。可前往历史测评记录页并列查看。
                        </p>
                      )}

                      {summary.comparison.status === 'single_attempt' && (
                        <p className="home-empty-inline">
                          当前「{summary.comparison.roleName}」仅有 1 次已提交测评，完成同岗位复测后将在此展示真实成绩变化。
                          {summary.comparison.hasOtherRoles ? '（其他岗位的成绩不混合计算。）' : ''}
                        </p>
                      )}

                      {summary.comparison.status === 'unavailable' && (
                        <p className="home-empty-inline">
                          最近一次测评的分数快照不完整，暂时无法计算成绩变化。
                        </p>
                      )}
                    </section>
                  )}

                  {!latest && pending && (
                    <section className="home-card home-empty-profile" aria-labelledby="home-empty-profile-title">
                      <h2 id="home-empty-profile-title">六维能力画像</h2>
                      <p className="home-empty-inline">
                        完成当前进行中的「{pending.roleName}」测评并提交后，将在此展示你的六维雷达图与薄弱项分析。
                      </p>
                    </section>
                  )}
                </div>

                <div className="home-col-secondary">
                  {/* 错题复习与掌握进度卡片 */}
                  <section className="home-card" aria-labelledby="home-wrongbook-title">
                    <div className="home-card-head">
                      <div>
                        <h2 id="home-wrongbook-title">待复习错题</h2>
                        <p className="home-card-sub">
                          {wrongState.status === 'ready'
                            ? wrongState.data.counts.all > 0
                              ? `待复习 ${wrongState.data.counts.review} 题 · 已掌握 ${wrongState.data.counts.mastered} 题`
                              : '提交测评中的错题会自动收录到这里'
                            : '同步错题本记录'}
                        </p>
                      </div>
                      <button type="button" className="sp-btn-ghost" onClick={onOpenWrongbook}>
                        进入错题本 →
                      </button>
                    </div>

                    {wrongState.status === 'loading' && (
                      <p className="home-empty-inline" role="status">正在加载错题列表…</p>
                    )}

                    {wrongState.status === 'error' && (
                      <div className="home-inline-error">
                        <p role="alert">{wrongState.message}</p>
                        <button type="button" className="sp-btn-secondary" onClick={retryWrongbook}>
                          重试加载错题
                        </button>
                      </div>
                    )}

                    {wrongState.status === 'ready' && wrongState.data.counts.all === 0 && (
                      <p className="home-empty-inline">
                        当前还没有错题记录。完成一次测评后，答错的题目会自动收集供你按考点重练。
                      </p>
                    )}

                    {wrongState.status === 'ready' && wrongState.data.counts.all > 0 && wrongState.data.counts.review === 0 && (
                      <p className="home-empty-inline">
                        全部 {wrongState.data.counts.all} 道错题均已标记掌握，可前往错题本回看或直接复测巩固。
                      </p>
                    )}

                    {wrongState.status === 'ready' && wrongState.data.items.length > 0 && (
                      <ul className="home-wrong-list">
                        {wrongState.data.items.slice(0, 3).map((item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              className="home-wrong-item"
                              onClick={onOpenWrongbook}
                            >
                              <div className="home-wrong-meta">
                                <span className="home-wrong-dim">{item.dimensionName}</span>
                                <span className="home-wrong-topic">{item.topic}</span>
                              </div>
                              <p className="home-wrong-stem">{item.stem}</p>
                              <div className="home-wrong-foot">
                                <span>{item.roleName}</span>
                                <span>已重练 {item.practiceCount} 次</span>
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {/* 最近测评记录卡片 */}
                  {summary.recentAttempts.length > 0 && (
                    <section className="home-card" aria-labelledby="home-recent-title">
                      <div className="home-card-head">
                        <div>
                          <h2 id="home-recent-title">最近测评记录</h2>
                          <p className="home-card-sub">按创建时间从新到旧展示最近 {summary.recentAttempts.length} 条</p>
                        </div>
                        <button type="button" className="sp-btn-ghost" onClick={onOpenHistory}>
                          查看全部 →
                        </button>
                      </div>
                      <ul className="home-recent-list">
                        {summary.recentAttempts.map((item) => (
                          <li className="home-recent-item" key={item.id}>
                            <div className="home-recent-info">
                              <div className="home-recent-top">
                                <span className={`home-status-pill is-${item.status}`}>
                                  {statusText(item)}
                                </span>
                                <strong>{item.roleName}</strong>
                              </div>
                              <span className="home-recent-time">
                                {dateText(item.submittedAt ?? item.createdAt)}
                              </span>
                            </div>
                            <div className="home-recent-right">
                              <span className="home-recent-score">
                                {item.status === 'submitted'
                                  ? item.score === null ? '不可用' : `${scoreText(item.score)} 分`
                                  : '进行中'}
                              </span>
                              {item.status === 'in_progress' && (
                                <button
                                  type="button"
                                  className="sp-btn-ghost"
                                  onClick={() => onContinue(item.id)}
                                >
                                  继续
                                </button>
                              )}
                              {item.status === 'submitted' && item.reportId && item.score !== null && (
                                <button
                                  type="button"
                                  className="sp-btn-ghost"
                                  onClick={() => onOpenReport(item.reportId!)}
                                >
                                  报告
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
