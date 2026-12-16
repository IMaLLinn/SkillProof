import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import LoginPage from '../src/pages/auth/LoginPage'
import RegisterPage from '../src/pages/auth/RegisterPage'
import { stubFetch } from './stubFetch'

const AUTH_RESPONSE = {
  user: { id: 'u-1', name: '测试同学', email: 'student@example.com' },
  csrfToken: 'csrf-token-1',
}

describe('AuthPages', () => {
  test('LoginPage distinguishes status notice from validation/API errors and handles normal & duplicate submit', async () => {
    let resolveLogin!: (value: Response) => void
    const fetchMock = stubFetch().mockImplementation(async (url) => {
      if (url === '/api/auth/login') {
        return await new Promise<Response>((resolve) => {
          resolveLogin = resolve
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const navigate = vi.fn()
    const onAuthenticated = vi.fn()

    render(<LoginPage navigate={navigate} onAuthenticated={onAuthenticated} notice="已退出登录" />)

    // Ordinary status notice uses role="status" and notice style.
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('已退出登录')
    expect(status.className).toContain('form-message--notice')

    const emailInput = screen.getByLabelText<HTMLInputElement>('邮箱')
    const passwordInput = screen.getByLabelText<HTMLInputElement>('密码')
    const submitBtn = screen.getByRole<HTMLButtonElement>('button', { name: '登录' })
    const registerBtn = screen.getByRole<HTMLButtonElement>('button', { name: '注册新账号' })

    // Invalid email triggers alert style and aria-invalid without calling API.
    fireEvent.change(emailInput, { target: { value: 'invalid-email' } })
    fireEvent.click(submitBtn)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('请输入有效的电子邮箱地址')
    expect(alert.className).toContain('form-message--error')
    expect(emailInput.getAttribute('aria-invalid')).toBe('true')
    expect(screen.queryByRole('status')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    // Editing clears error and restores notice.
    fireEvent.change(emailInput, { target: { value: '  Student@Example.com  ' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(emailInput.getAttribute('aria-invalid')).toBeNull()

    // Empty password triggers password error.
    fireEvent.click(submitBtn)
    expect(screen.getByRole('alert').textContent).toBe('请输入密码')
    expect(passwordInput.getAttribute('aria-invalid')).toBe('true')

    // Valid submit enters loading state and blocks duplicate submits.
    fireEvent.change(passwordInput, { target: { value: 'valid-password-123' } })
    const form = submitBtn.closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(submitBtn.disabled).toBe(true)
    expect(submitBtn.textContent).toContain('登录中…')
    expect(emailInput.disabled).toBe(true)
    expect(passwordInput.disabled).toBe(true)
    expect(registerBtn.disabled).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'student@example.com', password: 'valid-password-123' }),
      }),
    )

    resolveLogin(Response.json(AUTH_RESPONSE))
    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(AUTH_RESPONSE))

    fireEvent.click(registerBtn)
    expect(navigate).toHaveBeenCalledWith('/register')
  })

  test('RegisterPage validates inputs, prevents duplicate submit, and surfaces server errors', async () => {
    let resolveRegister!: (value: Response) => void
    let callCount = 0
    const fetchMock = stubFetch().mockImplementation(async (url) => {
      if (url === '/api/auth/register') {
        callCount += 1
        if (callCount === 1) {
          return await new Promise<Response>((resolve) => {
            resolveRegister = resolve
          })
        }
        return Response.json(AUTH_RESPONSE, { status: 201 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const navigate = vi.fn()
    const onAuthenticated = vi.fn()

    render(<RegisterPage navigate={navigate} onAuthenticated={onAuthenticated} />)

    const emailInput = screen.getByLabelText<HTMLInputElement>('邮箱')
    const nameInput = screen.getByLabelText<HTMLInputElement>('姓名')
    const passwordInput = screen.getByLabelText<HTMLInputElement>('密码')
    const submitBtn = screen.getByRole<HTMLButtonElement>('button', { name: '注册' })
    const loginBtn = screen.getByRole<HTMLButtonElement>('button', { name: '返回登录' })

    // Invalid name and short password are caught client-side.
    fireEvent.change(emailInput, { target: { value: 'student@example.com' } })
    fireEvent.click(submitBtn)
    expect(screen.getByRole('alert').textContent).toBe('姓名需为 1–50 个字符')
    expect(nameInput.getAttribute('aria-invalid')).toBe('true')

    fireEvent.change(nameInput, { target: { value: '测试同学' } })
    fireEvent.change(passwordInput, { target: { value: 'too-short' } })
    fireEvent.click(submitBtn)
    expect(screen.getByRole('alert').textContent).toBe('密码需为 15–128 个字符')
    expect(passwordInput.getAttribute('aria-invalid')).toBe('true')
    expect(fetchMock).not.toHaveBeenCalled()

    // Valid submit blocks duplicate submit while pending and handles server error.
    fireEvent.change(passwordInput, { target: { value: 'strong-password-12345' } })
    const form = submitBtn.closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(submitBtn.disabled).toBe(true)
    expect(submitBtn.textContent).toContain('注册中…')
    expect(loginBtn.disabled).toBe(true)

    resolveRegister(Response.json({ detail: '该邮箱已注册' }, { status: 409 }))
    expect((await screen.findByRole('alert')).textContent).toBe('该邮箱已注册')
    expect(submitBtn.disabled).toBe(false)

    // Retry succeeds and triggers onAuthenticated.
    fireEvent.click(submitBtn)
    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(AUTH_RESPONSE))

    fireEvent.click(loginBtn)
    expect(navigate).toHaveBeenCalledWith('/login')
  })
})
