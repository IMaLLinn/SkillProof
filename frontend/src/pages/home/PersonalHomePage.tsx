import { useEffect, useState } from 'react'
import { DimensionBars } from '../../components/reports/DimensionBars'
import { RadarChart } from '../../components/reports/RadarChart'
import { fetchHistory, type HistoryLoadResult } from '../../lib/historyApi'
import { summarizeHistory } from '../../lib/homeSummary'
import { orderDimensions, scoreText } from '../../lib/reportUtils'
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
}

export default function PersonalHomePage({
  userName, onLogout, isLoggingOut, accountError, onStart, onContinue, onOpenReport, onOpenHistory, onOpenWrongbook,
}: PersonalHomePageProps) {
  const [result, setResult] = useState<HistoryLoadResult | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void fetchHistory(controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult(data)
    }).catch(() => {
      // 历史接口在主动取消时抛出异常，页面已经卸载。
    })
    return () => controller.abort()
  }, [retryCount])

  const summary = result?.ok ? summarizeHistory(result.items) : null
  const latest = summary?.latest
  const pending = summary?.pending
  const reportId = latest?.score != null ? latest.reportId : null
  const dimensions = latest?.dimensions ? orderDimensions(latest.dimensions) : null

  function retry() {
    setResult(null)
    setRetryCount((count) => count + 1)
  }

  return (
    <main className="home-page">
      <div className="home-content">
        <header className="home-header">
          <div>
            <h1>个人首页</h1>
            <p>你好，{userName}</p>
          </div>
          <button className="home-link" type="button" disabled={isLoggingOut} onClick={onLogout}>
            {isLoggingOut ? '退出中…' : '退出登录'}
          </button>
        </header>
        {accountError && <p role="alert">{accountError}</p>}

        <section className="home-card" aria-labelledby="home-summary-title" aria-busy={result === null}>
          <h2 id="home-summary-title">测评概况</h2>
          {result === null && <p role="status">正在加载测评概况…</p>}
          {result && !result.ok && (
            <>
              <p role="alert">{result.error.message}</p>
              <button className="home-link" type="button" onClick={retry}>重新加载</button>
            </>
          )}
          {summary && (
            <>
              <dl className="home-stats">
                <div>
                  <dt>已完成测评</dt>
                  <dd>{summary.completed} 次</dd>
                </div>
                <div>
                  <dt>最近成绩</dt>
                  {latest && <dd>{latest.score === null ? '分数不可用' : `${scoreText(latest.score)} 分`}</dd>}
                  <dd className={latest ? 'home-stat-detail' : undefined}>{latest?.roleName ?? '暂无'}</dd>
                </div>
              </dl>
              {!latest && !pending && <p>开始你的首次测评。</p>}
              {pending && <p>进行中的测评：{pending.roleName}</p>}
            </>
          )}
          <div className="home-actions">
            {pending && (
              <button className="home-primary" type="button" onClick={() => onContinue(pending.id)}>继续测评</button>
            )}
            <button className={pending ? 'home-link' : 'home-primary'} type="button" onClick={onStart}>开始测评</button>
            {reportId && (
              <button className="home-link" type="button" onClick={() => onOpenReport(reportId)}>查看最近报告</button>
            )}
          </div>
        </section>

        {latest && (
          <section className="home-card home-profile" aria-labelledby="home-profile-title">
            <h2 id="home-profile-title">最近一次六维得分</h2>
            {dimensions ? (
              <div className="home-profile-charts">
                <RadarChart dimensions={dimensions} showCaption={false} />
                <DimensionBars dimensions={dimensions} />
              </div>
            ) : <p>暂无六维数据</p>}
          </section>
        )}

        <nav className="home-actions" aria-label="测评记录">
          <button className="home-link" type="button" onClick={onOpenHistory}>历史测评记录</button>
          <button className="home-link" type="button" onClick={onOpenWrongbook}>错题本</button>
        </nav>
      </div>
    </main>
  )
}
