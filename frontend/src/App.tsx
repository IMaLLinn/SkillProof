import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, createAttempt, getCurrentUser, logoutUser, setCsrfToken, type AuthResponse, type User } from './api'
import AuthLayout from './components/auth/AuthLayout'
import Brand from './components/auth/Brand'
import LoginPage from './pages/auth/LoginPage'
import RegisterPage from './pages/auth/RegisterPage'
import JobSelectionPage from './pages/jobs/JobSelectionPage'
import Assessment from './pages/assessment/Assessment'
import { ResultPage } from './pages/reports/ResultPage'
import { HistoryPage } from './pages/reports/HistoryPage'
import { WrongbookPage } from './pages/reports/WrongbookPage'
import SiteFooter from './components/SiteFooter'
import PersonalHomePage from './pages/home/PersonalHomePage'
import { stripBasePath, withBasePath } from './lib/basePath'
import './styles/app-shell.css'

const ATTEMPT_PATH = /^\/attempts\/([^/]+)\/?$/
const REPORT_PATH = /^\/reports\/([^/]+)\/?$/
const HISTORY_PATH = /^\/history\/?$/
const WRONGBOOK_PATH = /^\/wrongbook\/?$/
const JOBS_PATH = /^\/jobs\/?$/

function isProtectedPath(path: string) {
  return JOBS_PATH.test(path) || ATTEMPT_PATH.test(path) || REPORT_PATH.test(path)
    || HISTORY_PATH.test(path) || WRONGBOOK_PATH.test(path)
}

function authenticatedPath(path: string) {
  if (JOBS_PATH.test(path)) return '/jobs'
  return ATTEMPT_PATH.test(path) || REPORT_PATH.test(path) || HISTORY_PATH.test(path) || WRONGBOOK_PATH.test(path) ? path : '/'
}

function decodeReportId(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value)
    return decoded.trim() ? decoded : null
  } catch {
    return null
  }
}

function AppRoutes() {
  const [path, setPath] = useState(() => stripBasePath(window.location.pathname))
  const [user, setUser] = useState<User | null>(null)
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [sessionError, setSessionError] = useState('')
  const [sessionRetry, setSessionRetry] = useState(0)
  const [message, setMessage] = useState('')
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [accountError, setAccountError] = useState('')
  const [assessmentError, setAssessmentError] = useState('')
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null)
  const [isStarting, setIsStarting] = useState(false)
  const creationRequest = useRef<AbortController | null>(null)
  const navigationGuard = useRef<(() => boolean) | null>(null)
  const historyIndex = useRef<number>(window.history.state?.skillproofIndex ?? 0)
  const restoringHistory = useRef(false)

  const clearSession = useCallback((notice: string) => {
    creationRequest.current?.abort()
    creationRequest.current = null
    setIsStarting(false)
    setCsrfToken(null)
    setUser(null)
    setSelectedRoleId(null)
    setAssessmentError('')
    setMessage(notice)
    setAccountError('')
    setPath('/login')
  }, [])

  useEffect(() => {
    window.history.replaceState({ ...window.history.state, skillproofIndex: historyIndex.current }, '')
    function updatePath() {
      if (restoringHistory.current) {
        restoringHistory.current = false
        return
      }
      const nextIndex = window.history.state?.skillproofIndex
      if (navigationGuard.current && !navigationGuard.current()) {
        if (typeof nextIndex === 'number' && nextIndex !== historyIndex.current) {
          restoringHistory.current = true
          window.history.go(historyIndex.current - nextIndex)
        } else {
          window.history.replaceState({ skillproofIndex: historyIndex.current }, '', withBasePath(path))
        }
        return
      }
      historyIndex.current = typeof nextIndex === 'number' ? nextIndex : historyIndex.current
      creationRequest.current?.abort()
      creationRequest.current = null
      setIsStarting(false)
      let nextPath = stripBasePath(window.location.pathname)
      if (!isCheckingSession && !sessionError) {
        nextPath = user ? authenticatedPath(nextPath) : nextPath === '/register' ? '/register' : '/login'
        const nextUrl = withBasePath(nextPath)
        if (window.location.pathname !== nextUrl) window.history.replaceState(window.history.state, '', nextUrl)
      }
      setPath(nextPath)
    }

    window.addEventListener('popstate', updatePath)
    return () => window.removeEventListener('popstate', updatePath)
  }, [user, isCheckingSession, sessionError, path])

  useEffect(() => {
    const controller = new AbortController()
    getCurrentUser(controller.signal, false)
      .then((data) => {
        if (controller.signal.aborted) return
        setCsrfToken(data.csrfToken)
        setUser(data.user)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) {
          const initialPath = stripBasePath(window.location.pathname)
          setMessage(isProtectedPath(initialPath) ? '请先登录' : '')
        } else {
          setSessionError(error instanceof Error ? error.message : '登录状态查询失败，请重试')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsCheckingSession(false)
      })
    return () => controller.abort()
  }, [sessionRetry])

  useEffect(() => {
    function handleSessionExpired() {
      clearSession('会话已失效，请重新登录')
    }

    window.addEventListener('session-expired', handleSessionExpired)
    return () => window.removeEventListener('session-expired', handleSessionExpired)
  }, [clearSession])

  const userId = user?.id

  useEffect(() => {
    if (!userId) return
    let controller: AbortController | undefined

    function checkSession() {
      if (document.visibilityState !== 'visible') return
      controller?.abort()
      const request = new AbortController()
      controller = request
      getCurrentUser(request.signal)
        .then((data) => {
          if (request.signal.aborted) return
          setCsrfToken(data.csrfToken)
          setUser(data.user)
          setAccountError('')
        })
        .catch((error: unknown) => {
          if (request.signal.aborted || (error instanceof ApiError && error.status === 401)) return
          setAccountError(error instanceof Error ? error.message : '登录状态查询失败，请重试')
        })
    }

    window.addEventListener('focus', checkSession)
    document.addEventListener('visibilitychange', checkSession)
    return () => {
      controller?.abort()
      window.removeEventListener('focus', checkSession)
      document.removeEventListener('visibilitychange', checkSession)
    }
  }, [userId])

  const page = user ? authenticatedPath(path) : path === '/register' ? '/register' : '/login'

  useEffect(() => {
    if (isCheckingSession || sessionError) return
    const pageUrl = withBasePath(page)
    if (window.location.pathname !== pageUrl) window.history.replaceState(window.history.state, '', pageUrl)
  }, [page, isCheckingSession, sessionError])

  function navigate(next: string, replace = false) {
    if (navigationGuard.current && !navigationGuard.current()) return
    if (replace) {
      window.history.replaceState({ skillproofIndex: historyIndex.current }, '', withBasePath(next))
    } else {
      historyIndex.current += 1
      window.history.pushState({ skillproofIndex: historyIndex.current }, '', withBasePath(next))
    }
    setPath(next)
  }

  const registerNavigationGuard = useCallback((guard: (() => boolean) | null) => {
    navigationGuard.current = guard
  }, [])

  function finishLogin(data: AuthResponse) {
    setCsrfToken(data.csrfToken)
    setUser(data.user)
    setMessage('')
    setPath('/')
  }

  async function logout() {
    if (navigationGuard.current && !navigationGuard.current()) return
    setIsLoggingOut(true)
    setAccountError('')
    try {
      await logoutUser()
      clearSession('已退出登录')
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSession('登录状态已失效，请重新登录')
      } else {
        setAccountError(error instanceof Error ? error.message : '退出失败，请重试')
      }
    } finally {
      setIsLoggingOut(false)
    }
  }

  async function selectRole(roleId: string) {
    setAccountError('')
    setAssessmentError('')
    try {
      const data = await getCurrentUser()
      setCsrfToken(data.csrfToken)
      setUser(data.user)
      setSelectedRoleId(roleId)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        setAccountError(error instanceof Error ? error.message : '登录状态查询失败，请重试')
      }
    }
  }

  async function startAssessment() {
    if (!selectedRoleId || creationRequest.current || isLoggingOut) return
    const controller = new AbortController()
    creationRequest.current = controller
    setIsStarting(true)
    setAccountError('')
    setAssessmentError('')
    try {
      const data = await getCurrentUser(controller.signal)
      if (controller.signal.aborted) return
      setCsrfToken(data.csrfToken)
      setUser(data.user)
      const attempt = await createAttempt(selectedRoleId, controller.signal)
      if (!controller.signal.aborted) navigate(`/attempts/${encodeURIComponent(attempt.id)}`)
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof ApiError && error.status === 401)) {
        setAssessmentError(error instanceof Error ? error.message : '创建测评失败，请重试')
      }
    } finally {
      if (creationRequest.current === controller) {
        creationRequest.current = null
        setIsStarting(false)
      }
    }
  }

  /**
   * 从历史记录页发起复测。
   * 复用与「开始 / 继续测评」相同的创建接口：该岗位有进行中测评时继续作答，
   * 其他岗位有进行中测评时后端返回 409，由历史页展示提示。
   */
  async function startRetest(roleId: string) {
    if (creationRequest.current || isLoggingOut) return
    const controller = new AbortController()
    creationRequest.current = controller
    try {
      const data = await getCurrentUser(controller.signal)
      if (controller.signal.aborted) return
      setCsrfToken(data.csrfToken)
      setUser(data.user)
      const attempt = await createAttempt(roleId, controller.signal)
      if (!controller.signal.aborted) navigate(`/attempts/${encodeURIComponent(attempt.id)}`)
    } finally {
      if (creationRequest.current === controller) creationRequest.current = null
    }
  }

  function retrySession() {
    setIsCheckingSession(true)
    setSessionError('')
    setSessionRetry(sessionRetry + 1)
  }

  if (isCheckingSession || sessionError) {
    return (
      <AuthLayout>
        <div className="auth-box">
          <div style={{ marginBottom: 18 }}>
            <Brand />
          </div>
          {isCheckingSession ? (
            <p className="form-desc">正在恢复登录状态…</p>
          ) : (
            <>
              <p className="form-message form-message--error" role="alert">{sessionError}</p>
              <button className="primary-button" type="button" onClick={retrySession}>重试</button>
            </>
          )}
        </div>
      </AuthLayout>
    )
  }

  if (user) {
    const sharedTopNav = {
      userName: user.name,
      onLogout: logout,
      isLoggingOut,
      accountError,
      onOpenHome: () => navigate('/'),
      onOpenJobs: () => navigate('/jobs'),
      onOpenHistory: () => navigate('/history'),
      onOpenWrongbook: () => navigate('/wrongbook'),
    }

    if (page === '/') {
      return (
        <PersonalHomePage
          key={user.id}
          userName={user.name}
          onLogout={logout}
          isLoggingOut={isLoggingOut}
          accountError={accountError}
          onStart={() => navigate('/jobs')}
          onContinue={(id) => navigate(`/attempts/${encodeURIComponent(id)}`)}
          onOpenReport={(id) => navigate(`/reports/${encodeURIComponent(id)}`)}
          onOpenHistory={() => navigate('/history')}
          onOpenWrongbook={() => navigate('/wrongbook')}
          onRetest={startRetest}
        />
      )
    }
    if (WRONGBOOK_PATH.test(page)) {
      return (
        <WrongbookPage
          key={user.id}
          onBack={() => navigate('/jobs')}
          onOpenReport={(id) => navigate(`/reports/${encodeURIComponent(id)}`)}
          topNav={sharedTopNav}
        />
      )
    }
    if (HISTORY_PATH.test(page)) {
      return (
        <HistoryPage
          key={user.id}
          onBack={() => navigate('/jobs')}
          onOpenReport={(id) => navigate(`/reports/${encodeURIComponent(id)}`)}
          onOpenAttempt={(id) => navigate(`/attempts/${encodeURIComponent(id)}`)}
          onRetest={startRetest}
          topNav={sharedTopNav}
        />
      )
    }
    const attemptMatch = ATTEMPT_PATH.exec(page)
    if (attemptMatch) {
      return <Assessment key={`${user.id}:${attemptMatch[1]}`} attemptId={attemptMatch[1]}
        onResult={(id) => navigate(`/reports/${encodeURIComponent(id)}`, true)}
        onBack={() => navigate('/jobs')} registerNavigationGuard={registerNavigationGuard} />
    }
    const reportMatch = REPORT_PATH.exec(page)
    if (reportMatch) {
      const attemptId = decodeReportId(reportMatch[1])
      if (!attemptId) {
        return (
          <main className="result-page">
            <div className="result-state" role="alert">
              <h1 className="result-state__title">报告链接无效</h1>
              <p className="result-state__message">报告地址无法解析，请检查链接后重试。</p>
            </div>
          </main>
        )
      }
      return (
        <ResultPage
          key={`${user.id}:${attemptId}`}
          attemptId={attemptId}
          onOpenHistory={() => navigate('/history')}
          onOpenWrongbook={() => navigate('/wrongbook')}
          topNav={sharedTopNav}
        />
      )
    }
    return (
      <JobSelectionPage
        key={user.id}
        user={user}
        logout={logout}
        isLoggingOut={isLoggingOut}
        accountError={accountError}
        selectedRoleId={selectedRoleId}
        onSelectRole={selectRole}
        onStartAssessment={startAssessment}
        assessmentError={assessmentError}
        isStarting={isStarting}
        onOpenHistory={() => navigate('/history')}
        onOpenWrongbook={() => navigate('/wrongbook')}
        onOpenHome={() => navigate('/')}
      />
    )
  }

  return (
    <AuthLayout>
      <div key={page} className="auth-form-stage">
        {page === '/register'
          ? <RegisterPage embedded navigate={navigate} onAuthenticated={finishLogin} />
          : <LoginPage embedded navigate={navigate} onAuthenticated={finishLogin} notice={message} />}
      </div>
    </AuthLayout>
  )
}

function App() {
  return (
    <>
      <AppRoutes />
      <SiteFooter />
    </>
  )
}

export default App
