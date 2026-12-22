import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import App from '../src/App'
import type { WrongList } from '../src/lib/wrongbookApi'
import type { Attempt } from '../src/pages/assessment/types'
import type { Report } from '../src/types/report'
import { inProgressAttempt, makeDimensions, submittedAttempt } from './historyFixtures'
import { stubFetch } from './stubFetch'

const session = { user: { id: 'user-1', name: '测试用户', email: 'user@example.com' }, csrfToken: 'test-csrf' }

const attempt: Attempt = {
  id: 'new-attempt', roleId: 'backend', roleName: '后端开发', status: 'in_progress',
  questionCount: 1, answeredCount: 0, answersVersion: 1, answers: {},
  questions: [{
    id: 'q1', dimension: 'programming', stem: '队列的出队顺序是什么？', type: 'single',
    options: [{ id: 'a', text: '先进先出' }, { id: 'b', text: '后进先出' }],
  }],
}

const emptyWrongList: WrongList = {
  items: [],
  total: 0,
  limit: 20,
  offset: 0,
  counts: { all: 0, review: 0, mastered: 0 },
  filters: [],
}

afterEach(() => vi.unstubAllEnvs())

async function loginAndStartAssessment(prefix: string) {
  vi.stubEnv('BASE_URL', `${prefix}/`)
  window.history.replaceState(null, '', `${prefix}/login`)
  const api = `${prefix}/api`
  const fetchMock = stubFetch().mockImplementation(async (url, options) => {
    if (url === `${api}/auth/login`) return Response.json(session)
    if (url === `${api}/auth/me`) {
      return fetchMock.mock.calls.some(([path]) => path === `${api}/auth/login`)
        ? Response.json(session)
        : Response.json({ detail: '请先登录' }, { status: 401 })
    }
    if (url === `${api}/attempts/history`) return Response.json({ items: [] })
    if (url === `${api}/wrong-questions?status=review&limit=20&offset=0`) return Response.json(emptyWrongList)
    if (url === `${api}/catalog`) {
      return Response.json({
        dimensions: [],
        roles: [{ id: 'backend', name: '后端开发', description: '服务端程序', enabled: true, topics: {} }],
      })
    }
    if (url === `${api}/attempts` && options?.method === 'POST') return Response.json(attempt)
    if (url === `${api}/attempts/new-attempt`) return Response.json(attempt)
    throw new Error(`Unexpected request: ${url}`)
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: session.user.email } })
  // 正常首次进入登录页不展示冗余的“请先登录”提示条。
  expect(screen.queryByText('请先登录')).toBeNull()
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: '登录' }))
  await screen.findByRole('heading', { name: '个人首页' })
  await waitFor(() => expect(window.location.pathname).toBe(`${prefix}/`))
  expect(await screen.findByText('0 次')).toBeTruthy()
  expect(screen.getByRole('heading', { name: /第一份六维能力画像/ })).toBeTruthy()
  expect(screen.queryByRole('region', { name: '最近一次六维得分' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: '开始测评' }))
  expect(window.location.pathname).toBe(`${prefix}/jobs`)
  fireEvent.click(await screen.findByRole('button', { name: '选择该岗位' }))
  fireEvent.click(await screen.findByRole('button', { name: '开始 / 继续测评' }))
  await waitFor(() => expect(window.location.pathname).toBe(`${prefix}/attempts/new-attempt`))
  expect(await screen.findByText(attempt.questions[0].stem)).toBeTruthy()
  expect(fetchMock).toHaveBeenCalledWith(`${api}/attempts`, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ roleId: 'backend' }),
  }))
}

test('logs in and starts an assessment under root', async () => loginAndStartAssessment(''))

test('logs in and starts an assessment under SkillProof base', async () => loginAndStartAssessment('/SkillProof'))

test('shows login notice when directly visiting a protected route while signed out', async () => {
  window.history.replaceState(null, '', '/history')
  stubFetch().mockImplementation(async (url) => {
    if (url === '/api/auth/me') return Response.json({ detail: '请先登录' }, { status: 401 })
    throw new Error(`Unexpected request: ${url}`)
  })

  render(<App />)
  const status = await screen.findByRole('status')
  expect(status.textContent).toBe('请先登录')
})

test('retries the summary and opens the latest submitted report, history, wrongbook and pending attempt', async () => {
  const prefix = '/SkillProof'
  const api = `${prefix}/api`
  vi.stubEnv('BASE_URL', `${prefix}/`)
  window.history.replaceState(null, '', `${prefix}/`)

  const pending = inProgressAttempt()
  const dimensions = makeDimensions().map((dimension) => {
    if (dimension.id === 'programming') return { ...dimension, score: 0, correct: 0 }
    if (dimension.id === 'network') return { ...dimension, score: 66.67, correct: 2, total: 3 }
    return dimension
  })
  const [programming, , , network] = dimensions
  const submittedAt = '2026-01-03T10:00:00Z'
  const latest = submittedAttempt({
    id: 'latest-report', submittedAt, roleId: 'frontend', roleName: '前端开发',
    score: 71.25, dimensions: [...dimensions].reverse(),
  })
  const report: Report = {
    id: latest.id, roleId: latest.roleId, roleName: latest.roleName, createdAt: latest.createdAt,
    submittedAt, modelVersion: latest.modelVersion, score: 71.25,
    questionCount: 23, correctCount: 14, dimensions,
    weakDimensions: [programming, network, ...dimensions.filter((dimension) => dimension.score === 75)],
  }
  const wrongStem = '如何回滚本次数据库事务？'
  const wrongList: WrongList = {
    items: [{
      id: 'wrong-one', attemptId: latest.id, roleId: latest.roleId, roleName: latest.roleName,
      questionId: 'wrong-question', dimension: 'database', dimensionName: '数据库',
      topicId: 'database.transaction', topic: '事务', stem: wrongStem, type: 'single',
      questionVersion: 1, collectedAt: submittedAt, mastered: false,
      masteryUpdatedAt: null, practiceCount: 0, lastPractice: null,
    }],
    total: 1, limit: 20, offset: 0, counts: { all: 2, review: 1, mastered: 1 }, filters: [],
  }
  let historyRequests = 0
  const fetchMock = stubFetch().mockImplementation(async (url) => {
    if (url === `${api}/auth/me`) return Response.json(session)
    if (url === `${api}/attempts/history`) {
      historyRequests++
      if (historyRequests === 1) return Response.json({ detail: '暂时无法查询测评' }, { status: 503 })
      return Response.json({ items: [
        pending,
        submittedAttempt({ id: 'older-report', createdAt: '2026-01-02T10:00:00Z' }),
        latest,
      ] })
    }
    if (url === `${api}/reports/${report.id}`) return Response.json(report)
    if (url === `${api}/reports/${report.id}/recommendations`) return Response.json({ items: [] })
    if (url === `${api}/roles/${report.roleId}/population`) {
      return Response.json({
        roleId: report.roleId, sampleCount: 0, source: 'preset', weight: 1,
        vector: Object.fromEntries(dimensions.map(({ id, score }) => [id, score])),
      })
    }
    if (url === `${api}/wrong-questions?status=review&limit=20&offset=0`) return Response.json(wrongList)
    if (url === `${api}/attempts/${pending.id}`) return Response.json({ ...attempt, id: pending.id })
    throw new Error(`Unexpected request: ${url}`)
  })

  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toBe('暂时无法查询测评')
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
  expect(await screen.findByText('2 次')).toBeTruthy()
  const stats = within(screen.getByRole('region', { name: '学习数据概览' }))
  expect(stats.getByText('71.25 分')).toBeTruthy()
  expect(stats.getByText(/前端开发/)).toBeTruthy()
  expect(stats.getByText('1 题')).toBeTruthy()
  expect(stats.getByText('50%')).toBeTruthy()
  expect(stats.getByText('已掌握 1 / 2 题')).toBeTruthy()

  // 不同岗位（后端开发 vs 前端开发）不混合计算成绩变化。
  const trend = within(screen.getByRole('region', { name: '同岗位成绩变化' }))
  expect(trend.getByText(/其他岗位的成绩不混合计算/)).toBeTruthy()

  const profile = within(screen.getByRole('region', { name: '最近一次六维得分' }))
  expect(profile.getByRole('img', { name: /^六维知识表现：程序设计 0 分/ })).toBeTruthy()
  expect(profile.getAllByRole('meter')).toHaveLength(6)
  expect(profile.getByRole('meter', { name: '程序设计 维度分' }).getAttribute('aria-valuenow')).toBe('0')
  expect(profile.getByText('66.67')).toBeTruthy()

  const links = [
    {
      button: '查看最近报告', path: `/reports/${report.id}`,
      content: async () => within(await screen.findByRole('region', { name: '总分概览' })).getByText('71.25'),
    },
    {
      button: '历史测评记录', path: '/history',
      content: () => screen.findByText('71.25', { exact: true }),
    },
    {
      button: '错题本', path: '/wrongbook',
      content: () => screen.findByText(wrongStem, { exact: true }),
    },
    {
      button: '继续测评', path: `/attempts/${pending.id}`,
      content: () => screen.findByRole('heading', { name: attempt.questions[0].stem }),
    },
  ]
  for (const { button, path, content } of links) {
    fireEvent.click(await screen.findByRole('button', { name: button }))
    expect(window.location.pathname).toBe(`${prefix}${path}`)
    expect(await content()).toBeTruthy()
    expect(screen.getByRole('contentinfo')).toBeTruthy()
    window.history.back()
    await screen.findByRole('heading', { name: '个人首页' })
    expect(window.location.pathname).toBe(`${prefix}/`)
  }
  expect(fetchMock).not.toHaveBeenCalledWith(`${api}/attempts`, expect.objectContaining({ method: 'POST' }))
})
