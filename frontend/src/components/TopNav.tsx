import Brand from './auth/Brand'
import '../styles/app-shell.css'

export type NavSection = 'home' | 'jobs' | 'history' | 'wrongbook' | 'report'

export interface SharedTopNavConfig {
  userName: string
  onLogout: () => void
  isLoggingOut?: boolean
  accountError?: string
  onOpenHome?: () => void
  onOpenJobs?: () => void
  onOpenHistory?: () => void
  onOpenWrongbook?: () => void
}

export interface TopNavProps extends Omit<SharedTopNavConfig, 'accountError'> {
  active: NavSection
  disabled?: boolean
}

export default function TopNav({
  active,
  userName,
  onLogout,
  isLoggingOut = false,
  disabled = false,
  onOpenHome,
  onOpenJobs,
  onOpenHistory,
  onOpenWrongbook,
}: TopNavProps) {
  const navDisabled = disabled || isLoggingOut

  return (
    <header className="app-topbar">
      <div className="app-topbar-inner">
        {active !== 'home' && onOpenHome ? (
          <button
            type="button"
            className="app-brand-link"
            disabled={navDisabled}
            aria-label="返回个人首页"
            onClick={onOpenHome}
          >
            <Brand size="sm" />
          </button>
        ) : (
          <div className="app-brand-static">
            <Brand size="sm" />
          </div>
        )}

        <nav className="app-nav" aria-label="主导航">
          {active === 'home' ? (
            <span className="app-nav-current" aria-current="page">个人首页</span>
          ) : onOpenHome ? (
            <button type="button" className="app-nav-btn" disabled={navDisabled} onClick={onOpenHome}>
              个人首页
            </button>
          ) : null}

          {active === 'jobs' ? (
            <span className="app-nav-current" aria-current="page">岗位选择</span>
          ) : onOpenJobs ? (
            <button type="button" className="app-nav-btn" disabled={navDisabled} onClick={onOpenJobs}>
              岗位选择
            </button>
          ) : null}

          {active === 'history' ? (
            <span className="app-nav-current" aria-current="page">历史测评记录</span>
          ) : onOpenHistory ? (
            <button type="button" className="app-nav-btn" disabled={navDisabled} onClick={onOpenHistory}>
              历史测评记录
            </button>
          ) : null}

          {active === 'wrongbook' ? (
            <span className="app-nav-current" aria-current="page">错题本</span>
          ) : onOpenWrongbook ? (
            <button type="button" className="app-nav-btn" disabled={navDisabled} onClick={onOpenWrongbook}>
              错题本
            </button>
          ) : null}
        </nav>

        <div className="app-account">
          <span className="app-user" title={userName}>你好，{userName}</span>
          <span className="app-account-sep" aria-hidden="true">|</span>
          <button
            type="button"
            className="app-logout-btn"
            disabled={navDisabled}
            onClick={onLogout}
          >
            {isLoggingOut ? '退出中…' : '退出登录'}
          </button>
        </div>
      </div>
    </header>
  )
}
