import { useState, type FormEvent } from 'react'
import { registerUser, type AuthResponse } from '../../api'
import { validateEmail, validateName, validatePassword } from '../../authValidation'
import AuthLayout from '../../components/auth/AuthLayout'
import Brand from '../../components/auth/Brand'

type RegisterPageProps = {
  navigate: (path: string) => void
  onAuthenticated: (data: AuthResponse) => void
  embedded?: boolean
}

type InvalidField = 'email' | 'name' | 'password' | null

export default function RegisterPage({ navigate, onAuthenticated, embedded = false }: RegisterPageProps) {
  const [error, setError] = useState('')
  const [invalidField, setInvalidField] = useState<InvalidField>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  function clearError() {
    if (error) setError('')
    if (invalidField) setInvalidField(null)
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim().toLowerCase()
    const name = String(form.get('name') ?? '').trim()
    const password = String(form.get('password') ?? '')

    const emailError = validateEmail(email)
    if (emailError) {
      setError(emailError)
      setInvalidField('email')
      return
    }
    const nameError = validateName(name)
    if (nameError) {
      setError(nameError)
      setInvalidField('name')
      return
    }
    const passwordError = validatePassword(password)
    if (passwordError) {
      setError(passwordError)
      setInvalidField('password')
      return
    }

    setError('')
    setInvalidField(null)
    setIsSubmitting(true)
    try {
      onAuthenticated(await registerUser(email, name, password))
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败，请重试')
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
        <h1>创建账号</h1>
        <p className="form-desc">注册后即可选择目标岗位，开始首次测评。</p>
      </div>
      {error && (
        <p className="form-message form-message--error" role="alert">{error}</p>
      )}
      <form onSubmit={register} noValidate aria-busy={isSubmitting}>
        <div className="auth-field">
          <label htmlFor="register-email">邮箱</label>
          <input
            id="register-email"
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
          <label htmlFor="register-name">姓名</label>
          <input
            id="register-name"
            name="name"
            type="text"
            placeholder="请输入姓名"
            autoComplete="name"
            required
            disabled={isSubmitting}
            aria-invalid={invalidField === 'name' ? true : undefined}
            onChange={clearError}
          />
        </div>
        <div className="auth-field">
          <label htmlFor="register-password">密码</label>
          <div className="password-input-wrap">
            <input
              id="register-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              placeholder="请设置密码"
              autoComplete="new-password"
              required
              disabled={isSubmitting}
              aria-invalid={invalidField === 'password' ? true : undefined}
              aria-describedby="register-password-hint"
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
          <p className="field-hint" id="register-password-hint">密码长度为 15–128 个字符</p>
        </div>
        <button
          className={`primary-button${isSubmitting ? ' is-loading' : ''}`}
          type="submit"
          disabled={isSubmitting}
        >
          {isSubmitting && <span className="button-spinner" aria-hidden="true" />}
          <span>{isSubmitting ? '注册中…' : '注册'}</span>
        </button>
      </form>
      <p className="auth-switch">
        <span>已有账号？</span>
        <button
          className="switch-link"
          type="button"
          disabled={isSubmitting}
          onClick={() => navigate('/login')}
        >
          返回登录
        </button>
      </p>
    </div>
  )

  return embedded ? content : <AuthLayout>{content}</AuthLayout>
}
