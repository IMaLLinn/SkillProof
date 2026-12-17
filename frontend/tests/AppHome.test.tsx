import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import App from '../src/App'
import type { Attempt } from '../src/pages/assessment/types'
import { inProgressAttempt, makeDimensions, submittedAttempt } from './historyFixtures'
import { stubFetch } from './stubFetch'

const session = { user: { id: 'user-1', name: '测试用户', email: 'user@example.com' }, csrfToken: 'test-csrf' }

test('logs in to the empty home and starts an assessment from job selection', async () => {
  window.history.replaceState(null, '', '/login')
  const attempt: Attempt = {
    id: 'new-attempt', roleId: 'backend', roleName: '后端开发', status: 'in_progress',
    questionCount: 1, answeredCount: 0, answersVersion: 1, answers: {},
    questions: [{
      id: 'q1', dimension: 'programming', stem: '队列的出队顺序是什么？', type: 'single',
      options: [{ id: 'a', text: '先进先出' }, { id: 'b', text: '后进先出' }],
    }],
  }
  const fetchMock = stubFetch().mockImplementation(async (url, options) => {
    if (url === '/api/auth/login') return Response.json(session)
    if (url === '/api/auth/me') {
      return fetchMock.mock.calls.some(([path]) => path === '/api/auth/login')
        ? Response.json(session)
        : Response.json({ detail: '请先登录' }, { status: 401 })
    }
    if (url === '/api/attempts/history') return Response.json({ items: [] })
    if (url === '/api/catalog') {
      return Response.json({
        dimensions: [],
        roles: [{ id: 'backend', name: '后端开发', description: '服务端程序', enabled: true, topics: {} }],
      })
    }
    if (url === '/api/attempts' && options?.method === 'POST') return Response.json(attempt)
    if (url === '/api/attempts/new-attempt') return Response.json(attempt)
    throw new Error(`Unexpected request: ${url}`)
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: session.user.email } })
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: '登录' }))
  await screen.findByRole('heading', { name: '个人首页' })
  expect(window.location.pathname).toBe('/')
  expect(await screen.findByText('0 次')).toBeTruthy()
  expect(screen.getByText(/首次测评/)).toBeTruthy()
  expect(screen.queryByRole('region', { name: '最近一次六维得分' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: '开始测评' }))
  fireEvent.click(await screen.findByRole('button', { name: '选择该岗位' }))
  fireEvent.click(await screen.findByRole('button', { name: '开始 / 继续测评' }))
  await waitFor(() => expect(window.location.pathname).toBe('/attempts/new-attempt'))
  expect(await screen.findByText(attempt.questions[0].stem)).toBeTruthy()
  expect(fetchMock).toHaveBeenCalledWith('/api/attempts', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ roleId: 'backend' }),
  }))
})

test('retries the summary and opens the latest submitted report, history, wrongbook and pending attempt', async () => {
  window.history.replaceState(null, '', '/')
  let historyRequests = 0
  const fetchMock = stubFetch().mockImplementation(async (url) => {
    if (url === '/api/auth/me') return Response.json(session)
    if (url === '/api/attempts/history') {
      historyRequests++
      if (historyRequests === 1) return Response.json({ detail: '暂时无法查询测评' }, { status: 503 })
      return Response.json({ items: [
        inProgressAttempt(),
        submittedAttempt({ id: 'older-report', createdAt: '2026-01-02T10:00:00Z' }),
        submittedAttempt({
          id: 'latest-report', submittedAt: '2026-01-03T10:00:00Z', roleName: '前端开发', score: 0,
          dimensions: makeDimensions({ programming: 0, network: 66.67 }).reverse(),
        }),
      ] })
    }
    return Response.json({ detail: '测试仅验证入口' }, { status: 404 })
  })

  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toBe('暂时无法查询测评')
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
  expect(await screen.findByText('2 次')).toBeTruthy()
  expect(screen.getByText('前端开发')).toBeTruthy()
  expect(screen.getByText('0 分')).toBeTruthy()
  const profile = within(screen.getByRole('region', { name: '最近一次六维得分' }))
  expect(profile.getByRole('img', { name: /^六维知识表现：程序设计 0 分/ })).toBeTruthy()
  expect(profile.getAllByRole('meter')).toHaveLength(6)
  expect(profile.getByRole('meter', { name: '程序设计 维度分' }).getAttribute('aria-valuenow')).toBe('0')
  expect(profile.getByText('66.67')).toBeTruthy()

  for (const [button, path] of [
    ['查看最近报告', '/reports/latest-report'],
    ['历史测评记录', '/history'],
    ['错题本', '/wrongbook'],
    ['继续测评', '/attempts/attempt-pending'],
  ]) {
    fireEvent.click(await screen.findByRole('button', { name: button }))
    expect(window.location.pathname).toBe(path)
    expect(screen.getByRole('contentinfo')).toBeTruthy()
    window.history.back()
    await screen.findByRole('heading', { name: '个人首页' })
  }
  expect(fetchMock).not.toHaveBeenCalledWith('/api/attempts', expect.objectContaining({ method: 'POST' }))
})
