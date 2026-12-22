import { useEffect, useState } from 'react'
import { getCatalog, type Catalog, type User } from '../../api'
import TopNav from '../../components/TopNav'
import { RoleReference } from '../../components/reports/RoleReference'
import '../../styles/app-shell.css'
import '../../styles/jobs.css'

const DEFAULT_VISIBLE_TOPICS = 6

type JobSelectionPageProps = {
  user: User
  logout: () => Promise<void>
  isLoggingOut: boolean
  accountError: string
  selectedRoleId: string | null
  onSelectRole: (roleId: string) => Promise<void>
  onStartAssessment: () => Promise<void>
  assessmentError: string
  isStarting: boolean
  onOpenHistory: () => void
  onOpenWrongbook?: () => void
  onOpenHome?: () => void
}

export default function JobSelectionPage({
  user, logout, isLoggingOut, accountError, selectedRoleId, onSelectRole, onStartAssessment, isStarting,
  assessmentError, onOpenHistory, onOpenWrongbook, onOpenHome,
}: JobSelectionPageProps) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const [isSelecting, setIsSelecting] = useState(false)
  const [referenceRole, setReferenceRole] = useState<string | null>(null)
  const [expandedTopics, setExpandedTopics] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const controller = new AbortController()
    getCatalog(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setCatalog(data)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : '岗位查询失败，请重试')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [retryCount])

  function retry() {
    setIsLoading(true)
    setError('')
    setRetryCount(retryCount + 1)
  }

  async function selectRole(roleId: string) {
    if (isSelecting || isLoggingOut || isStarting) return
    setIsSelecting(true)
    try {
      await onSelectRole(roleId)
    } finally {
      setIsSelecting(false)
    }
  }

  const selectedRole = catalog?.roles.find((role) => role.id === selectedRoleId && role.enabled === true)
  const navDisabled = isLoggingOut || isSelecting || isStarting

  const collapsibleDimensions = selectedRole && catalog
    ? catalog.dimensions.filter((dimension) => (selectedRole.topics?.[dimension.id]?.length ?? 0) > DEFAULT_VISIBLE_TOPICS)
    : []
  const allExpanded =
    collapsibleDimensions.length > 0
    && collapsibleDimensions.every((dimension) => expandedTopics[`${selectedRole?.id}:${dimension.id}`])

  function toggleDimensionTopics(roleId: string, dimensionId: string) {
    const key = `${roleId}:${dimensionId}`
    setExpandedTopics((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function toggleAllTopics() {
    if (!selectedRole || collapsibleDimensions.length === 0) return
    const nextValue = !allExpanded
    setExpandedTopics((prev) => {
      const next = { ...prev }
      for (const dimension of collapsibleDimensions) {
        next[`${selectedRole.id}:${dimension.id}`] = nextValue
      }
      return next
    })
  }

  return (
    <div className="app-shell jobs-page">
      <TopNav
        active="jobs"
        userName={user.name}
        onLogout={logout}
        isLoggingOut={isLoggingOut}
        disabled={navDisabled}
        onOpenHome={onOpenHome}
        onOpenHistory={onOpenHistory}
        onOpenWrongbook={onOpenWrongbook}
      />

      <main className="jobs-main">
        <div className="jobs-content">
          {accountError && <p className="jobs-alert" role="alert">{accountError}</p>}

          <div className="jobs-hero">
            <h1>选择目标岗位</h1>
            <p className="jobs-desc">选择目标岗位，查看对应的六维能力要求并开始测评。</p>
          </div>

          <section aria-label="岗位列表" aria-busy={isLoading}>
            {isLoading && (
              <div className="jobs-state-box">
                <p role="status">正在加载岗位…</p>
              </div>
            )}

            {error && (
              <div className="jobs-state-box jobs-state-error">
                <p role="alert">{error}</p>
                <button
                  className="jobs-btn-secondary"
                  type="button"
                  onClick={retry}
                  disabled={isLoading || isLoggingOut}
                >
                  重新加载
                </button>
              </div>
            )}

            {!isLoading && !error && catalog && (
              <>
                {catalog.roles.length === 0 && (
                  <div className="jobs-state-box">
                    <p role="status">暂无岗位数据，请稍后重新加载。</p>
                    <button
                      className="jobs-btn-secondary"
                      type="button"
                      onClick={retry}
                      disabled={isLoggingOut}
                    >
                      重新加载
                    </button>
                  </div>
                )}

                {catalog.roles.length > 0 && !catalog.roles.some((role) => role.enabled === true) && (
                  <p className="jobs-status-banner" role="status">目前暂无开放岗位。</p>
                )}

                {catalog.roles.length > 0 && (
                  <div className="jobs-workspace">
                    <div className="jobs-sidebar">
                      <div className="jobs-sidebar-header">
                        <span>可选岗位</span>
                        <span className="jobs-sidebar-count">共 {catalog.roles.length} 个方向</span>
                      </div>

                      <div className="jobs-role-list">
                        {catalog.roles.map((role) => {
                          const isSelected = role.id === selectedRole?.id
                          const isDisabled = role.enabled !== true
                          const canSelect = !isDisabled && !navDisabled
                          return (
                            <article
                              className={`job-card${isSelected ? ' is-selected' : ''}${isDisabled ? ' is-disabled' : ''}`}
                              key={role.id}
                              onClick={() => {
                                if (canSelect) void selectRole(role.id)
                              }}
                            >
                              <div className="job-card-body">
                                <div className="job-card-info">
                                  <h2>{role.name}</h2>
                                  <p className="job-card-desc">{role.description}</p>
                                </div>
                                <div className="job-card-action">
                                  <button
                                    className={`job-select-btn${isSelected ? ' is-selected' : ''}${isDisabled ? ' is-closed' : ''}`}
                                    type="button"
                                    disabled={isDisabled || navDisabled}
                                    aria-pressed={isSelected}
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      void selectRole(role.id)
                                    }}
                                  >
                                    {isDisabled
                                      ? '暂未开放'
                                      : isSelecting
                                        ? '正在验证登录状态…'
                                        : isSelected
                                          ? '已选择'
                                          : '选择该岗位'}
                                  </button>
                                </div>
                              </div>
                            </article>
                          )
                        })}
                      </div>
                    </div>

                    <div className="jobs-detail-pane">
                      {!selectedRole ? (
                        <div className="jobs-empty-detail">
                          <p className="jobs-empty-title">选择一个目标岗位</p>
                          <p className="jobs-empty-desc">
                            查看对应的六维能力结构、考察知识点、参考基线与测评入口。
                          </p>
                          <svg
                            className="jobs-empty-radar"
                            viewBox="0 0 360 220"
                            aria-hidden="true"
                          >
                            <g fill="none" stroke="#e4e4e7" strokeWidth="1">
                              <polygon points="180,34 246,72 246,148 180,186 114,148 114,72" />
                              <polygon points="180,62 222,86 222,134 180,158 138,134 138,86" strokeDasharray="3 3" />
                              <line x1="180" y1="34" x2="180" y2="186" stroke="#ececf1" />
                              <line x1="246" y1="72" x2="114" y2="148" stroke="#ececf1" />
                              <line x1="246" y1="148" x2="114" y2="72" stroke="#ececf1" />
                            </g>
                            <g fill="#5b46d6" opacity="0.28">
                              <circle cx="180" cy="34" r="2.5" />
                              <circle cx="246" cy="72" r="2.5" />
                              <circle cx="246" cy="148" r="2.5" />
                              <circle cx="180" cy="186" r="2.5" />
                              <circle cx="114" cy="148" r="2.5" />
                              <circle cx="114" cy="72" r="2.5" />
                            </g>
                            <g fill="#71717a" fontSize="12" textAnchor="middle">
                              <text x="180" y="20">程序设计</text>
                              <text x="260" y="76" textAnchor="start">算法基础</text>
                              <text x="260" y="152" textAnchor="start">数据库</text>
                              <text x="180" y="206">计算机网络</text>
                              <text x="100" y="152" textAnchor="end">操作系统</text>
                              <text x="100" y="76" textAnchor="end">软件工程</text>
                            </g>
                          </svg>
                          <div className="jobs-empty-meta">
                            <span>18 题单选与多选</span>
                            <span aria-hidden="true">·</span>
                            <span>支持随时保存续答</span>
                            <span aria-hidden="true">·</span>
                            <span>生成六维能力画像</span>
                          </div>
                        </div>
                      ) : (
                        <article className="jobs-detail-card" aria-label="已选岗位">
                          <div className="jobs-detail-header">
                            <div className="jobs-detail-intro">
                              <p className="jobs-selected-status" role="status">已选择：{selectedRole.name}</p>
                              <p className="jobs-detail-desc">{selectedRole.description}</p>
                            </div>
                            <div className="jobs-detail-actions">
                              <button
                                className="jobs-btn-secondary jobs-ref-toggle"
                                type="button"
                                aria-expanded={referenceRole === selectedRole.id}
                                onClick={() => setReferenceRole(referenceRole === selectedRole.id ? null : selectedRole.id)}
                              >
                                查看六维参考
                              </button>
                              <button
                                className="jobs-btn-primary"
                                type="button"
                                disabled={navDisabled}
                                onClick={onStartAssessment}
                                aria-describedby="assessment-note"
                              >
                                {isStarting ? '正在创建或恢复测评…' : '开始 / 继续测评'}
                              </button>
                            </div>
                          </div>

                          {assessmentError && (
                            <p className="jobs-alert jobs-detail-alert" role="alert">{assessmentError}</p>
                          )}

                          {referenceRole === selectedRole.id && (
                            <div className="jobs-reference-box">
                              <RoleReference key={selectedRole.id} roleId={selectedRole.id} />
                            </div>
                          )}

                          <div className="jobs-dimensions-section">
                            <div className="jobs-dimensions-header">
                              <div>
                                <h3>六维能力与知识点</h3>
                                <p id="assessment-note" className="jobs-assessment-note">
                                  开始新测评；如有该岗位的进行中测评，将恢复已保存的答案。
                                </p>
                              </div>
                              {collapsibleDimensions.length > 0 && (
                                <button
                                  type="button"
                                  className="jobs-topics-all-toggle"
                                  aria-expanded={allExpanded}
                                  onClick={toggleAllTopics}
                                >
                                  {allExpanded ? '收起全部知识点' : '展开全部知识点'}
                                </button>
                              )}
                            </div>

                            {catalog.dimensions.length === 0 && (
                              <p className="jobs-empty-dims">暂无能力维度数据。</p>
                            )}

                            {catalog.dimensions.length > 0 && (
                              <dl className="job-dimensions">
                                {catalog.dimensions.map((dimension) => {
                                  const weight = selectedRole.id === 'backend' ? undefined : selectedRole.weights?.[dimension.id]
                                  const topics = selectedRole.topics?.[dimension.id] ?? []
                                  const key = `${selectedRole.id}:${dimension.id}`
                                  const isExpanded = Boolean(expandedTopics[key])
                                  const canCollapse = topics.length > DEFAULT_VISIBLE_TOPICS
                                  const visibleTopics = canCollapse && !isExpanded
                                    ? topics.slice(0, DEFAULT_VISIBLE_TOPICS)
                                    : topics
                                  const hiddenCount = topics.length - visibleTopics.length

                                  return (
                                    <div className="job-dimension-card" key={dimension.id}>
                                      <div className="job-dimension-top">
                                        <dt>{dimension.name}</dt>
                                        <div className="job-dimension-meta">
                                          {topics.length > 0 && (
                                            <span className="job-dimension-count">{topics.length} 项考点</span>
                                          )}
                                          {weight !== undefined && (
                                            <dd className="job-dimension-weight">岗位权重 {weight}%</dd>
                                          )}
                                        </div>
                                      </div>
                                      <dd className="job-dimension-desc">{dimension.description}</dd>
                                      <dd className="job-dimension-topics">
                                        {visibleTopics.length > 0 ? (
                                          <>
                                            {visibleTopics.map((topic) => (
                                              <span className="job-topic-tag" key={topic}>{topic}</span>
                                            ))}
                                            {canCollapse && (
                                              <button
                                                type="button"
                                                className="job-topic-toggle"
                                                aria-expanded={isExpanded}
                                                onClick={() => toggleDimensionTopics(selectedRole.id, dimension.id)}
                                              >
                                                {isExpanded ? '收起' : `展开其余 ${hiddenCount} 项`}
                                              </button>
                                            )}
                                          </>
                                        ) : (
                                          <span className="job-topic-empty">暂无知识点</span>
                                        )}
                                      </dd>
                                    </div>
                                  )
                                })}
                              </dl>
                            )}
                          </div>
                        </article>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  )
}
