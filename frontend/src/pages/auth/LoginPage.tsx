import { useState, type FormEvent } from 'react'
import { loginUser, type AuthResponse } from '../../api'
import { validateEmail } from '../../authValidation'
import AuthLayout from '../../components/auth/AuthLayout'
import Brand from '../../components/auth/Brand'

type LoginPageProps = {
  navigate: (path: string) => void
  onAuthenticated: (data: AuthResponse) => void
  notice: string
  embedded?: boolean
}

type InvalidField = 'email' | 'password' | null

export default function LoginPage({ navigate, onAuthenticated, notice, embedded = false }: LoginPageProps) {
  const [error, setError] = useState('')
  const [invalidField, setInvalidField] = useState<InvalidField>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  function clearError() {
    if (error) setError('')
    if (invalidField) setInvalidField(null)
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim().toLowerCase()
    const password = String(form.get('password') ?? '')

    const emailError = validateEmail(email)
    if (emailError) {
      setError(emailError)
      setInvalidField('email')
      return
    }
    if (!password) {
      setError('请输入密码')
      setInvalidField('password')
      return
    }

    setError('')
    setInvalidField(null)
    setIsSubmitting(true)
    try {
      onAuthenticated(await loginUser(email, password))
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  const content = (
    <div className="auth-box">
      <div className="mobile-brand">
        <Brand />
      </div>
      <div className="auth-heading">
        <h1>欢迎回来</h1>
        <p className="form-desc">登录后可继续未完成的测评，或查看历史报告。</p>
      </div>
      {!error && notice && (
        <p className="form-message form-message--notice" role="status">{notice}</p>
      )}
      {error && (
        <p className="form-message form-message--error" role="alert">{error}</p>
      )}
      <form onSubmit={login} noValidate aria-busy={isSubmitting}>
        <div className="auth-field">
          <label htmlFor="email">邮箱</label>
          <input
            id="email"
            name="email"
            type="email"
            placeholder="name@example.com"
            autoComplete="email"
            required
            disabled={isSubmitting}
            aria-invalid={invalidField === 'email' ? true : undefined}
            onChange={clearError}
          />
        </div>
        <div className="auth-field">
          <label htmlFor="password">密码</label>
          <div className="password-input-wrap">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              placeholder="请输入密码"
              autoComplete="current-password"
              required
              disabled={isSubmitting}
              aria-invalid={invalidField === 'password' ? true : undefined}
              onChange={clearError}
            />
            <button
              type="button"
              className="password-toggle"
              disabled={isSubmitting}
              aria-label={showPassword ? '隐藏密码' : '显示密码'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((prev) => !prev)}
            >
              {showPassword ? (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-5 0-9.27-3.11-11-8 1.02-2.89 2.99-5.26 5.5-6.64" />
                  <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 8a11.77 11.77 0 0 1-2.16 3.19" />
                  <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                  <path d="M1 1l22 22" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
        </div>
        <button
          className={`primary-button${isSubmitting ? ' is-loading' : ''}`}
          type="submit"
          disabled={isSubmitting}
        >
          {isSubmitting && <span className="button-spinner" aria-hidden="true" />}
          <span>{isSubmitting ? '登录中…' : '登录'}</span>
        </button>
      </form>
      <p className="auth-switch">
        <span>还没有账号？</span>
        <button
          className="switch-link"
          type="button"
          disabled={isSubmitting}
          onClick={() => navigate('/register')}
        >
          注册新账号
        </button>
      </p>
    </div>
  )

  return embedded ? content : <AuthLayout>{content}</AuthLayout>
}
