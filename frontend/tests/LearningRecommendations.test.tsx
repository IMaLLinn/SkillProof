import { setCsrfToken } from '../src/api'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { LearningRecommendations } from '../src/components/reports/LearningRecommendations'
import { ResultPage } from '../src/pages/reports/ResultPage'
import type { Recommendation } from '../src/lib/reportApi'
import { makeDimensions } from './historyFixtures'
import { stubFetch } from './stubFetch'

const attemptId = 'attempt-recommendations'
const recommendations: Recommendation[] = [
  {
    id: 'programming',
    name: '程序设计',
    description: '复习控制流与函数。',
    resources: [{
      topicId: 'functions',
      topic: '函数',
      title: '函数基础',
      summary: '通过参数和返回值组织代码。',
      source: 'MDN',
      url: 'https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Guide/Functions',
    }],
  },
  {
    id: 'database',
    name: '数据库',
    description: '复习关系型数据库查询。',
    resources: [{
      topicId: 'joins',
      topic: '连接查询',
      title: '表连接教程',
      summary: '按共同字段组合两张表的数据。',
      source: 'PostgreSQL',
      url: 'https://www.postgresql.org/docs/current/tutorial-join.html',
    }],
  },
]

describe('LearningRecommendations', () => {
  test('renders group headings and resource links that open in new tabs', async () => {
    const fetchMock = stubFetch().mockResolvedValueOnce(Response.json({ items: recommendations }))
    render(<LearningRecommendations attemptId={attemptId} />)

    for (const group of recommendations) {
      expect(await screen.findByRole('heading', { level: 3, name: group.name })).not.toBeNull()
      for (const resource of group.resources) {
        expect(screen.getByRole('heading', { level: 4, name: resource.title })).not.toBeNull()
        const link = screen.getByRole('link', { name: new RegExp(`^打开资料.*${resource.topic}`) })
        expect(link.getAttribute('href')).toBe(resource.url)
        expect(link.getAttribute('target')).toBe('_blank')
      }
    }
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/reports\/attempt-recommendations\/recommendations$/),
      expect.any(Object),
    )
  })

  test('expands after three concepts and keeps practice separate', async () => {
    const items = [1, 2, 3, 4].map(n => ({
      ...recommendations[0],
      resources: [{ ...recommendations[0].resources[0], title: '考点' + n, questionNumbers: [n] }],
    }))
    stubFetch().mockResolvedValueOnce(Response.json({ items, wrongCount: 4 }))
    render(<LearningRecommendations attemptId={attemptId} />)
    const expand = await screen.findByRole('button', { name: /展开其余1条建议/ })
    expect(screen.queryByRole('heading', { name: '考点4' })).toBeNull()
    fireEvent.click(expand)
    expect(screen.getByRole('heading', { name: '考点4' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /收起/ }))
    expect(screen.queryByRole('heading', { name: '考点4' })).toBeNull()
  })

  test('renders merged topic resources in one group with combined header numbers and per-resource labels', async () => {
    const items: Recommendation[] = [
      {
        id: 'os',
        name: '操作系统',
        description: '复习进程与文件系统。',
        resources: [
          {
            topicId: 'os.file-organization',
            topic: 'Linux 路径与文件操作',
            title: 'Linux ln 命令创建符号链接',
            summary: '使用 ln -s 创建符号链接。',
            source: 'Linux man-pages（英文）',
            url: 'https://man7.org/linux/man-pages/man1/ln.1.html',
            questionNumbers: [5, 8],
          },
          {
            topicId: 'os.file-organization',
            topic: 'Linux 路径与文件操作',
            title: 'Linux ls -d 仅列出目录本身',
            summary: '使用 -d 仅列出目录本身。',
            source: 'Linux man-pages（英文）',
            url: 'https://man7.org/linux/man-pages/man1/ls.1.html',
            questionNumbers: [2, 8],
          },
        ],
      },
      {
        ...recommendations[0],
        resources: [{ ...recommendations[0].resources[0], questionNumbers: [1] }],
      },
      {
        ...recommendations[1],
        resources: [{ ...recommendations[1].resources[0], questionNumbers: [3] }],
      },
      {
        id: 'network',
        name: '计算机网络',
        description: '复习网络协议。',
        resources: [{
          topicId: 'network.http',
          topic: 'HTTP 协议',
          title: 'HTTP 状态码参考',
          summary: '梳理常见状态码含义。',
          source: 'MDN',
          url: 'https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Status',
          questionNumbers: [4],
        }],
      },
    ]
    stubFetch().mockResolvedValueOnce(Response.json({ items, wrongCount: 6, matchedWrongCount: 6, unmatchedQuestionNumbers: [] }))
    render(<LearningRecommendations attemptId={attemptId} />)

    expect(await screen.findByText('Linux 路径与文件操作 · 关联第 2、5、8 题')).not.toBeNull()
    expect(screen.getByText('关联第 5、8 题')).not.toBeNull()
    expect(screen.getByText('关联第 2、8 题')).not.toBeNull()
    // Single-resource groups display topic + question numbers in header without duplicating an inner label.
    expect(screen.getByText('函数 · 关联第 1 题')).not.toBeNull()
    expect(screen.queryByText('关联第 1 题')).toBeNull()
    // Other topics remain visible in the default top 3; only the 4th topic is folded.
    expect(screen.getByRole('heading', { level: 4, name: '表连接教程' })).not.toBeNull()
    expect(screen.queryByRole('heading', { level: 4, name: 'HTTP 状态码参考' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /展开其余1条建议/ }))
    expect(screen.getByRole('heading', { level: 4, name: 'HTTP 状态码参考' })).not.toBeNull()
  })

  test('checks a related question and displays the server explanation', async () => {
    const practice = { id: 'q2', version: 1, stem: '选择关键字', options: [{ id: 'A', text: 'return' }] }
    const group = { ...recommendations[0], resources: [{ ...recommendations[0].resources[0], practice }] }
    const mock = stubFetch().mockResolvedValueOnce(Response.json({ items: [group], wrongCount: 1 }))
      .mockResolvedValueOnce(Response.json({ isCorrect: true, correct: ['A'], explanation: '返回函数值。' }))
    setCsrfToken('practice-test')
    try {
      render(<LearningRecommendations attemptId={attemptId} />)
      fireEvent.click(await screen.findByText('练一道'))
      fireEvent.click(screen.getByRole('radio'))
      fireEvent.click(screen.getByRole('button', { name: '核对答案' }))
      expect(await screen.findByText('回答正确。返回函数值。')).not.toBeNull()
      expect(mock).toHaveBeenLastCalledWith(expect.stringMatching(/recommendations\/practice$/),
        expect.objectContaining({ method: 'POST' }))
    } finally {
      setCsrfToken('')
    }
  })

  test('shows the empty message when there are no recommendations', async () => {
    stubFetch().mockResolvedValueOnce(Response.json({
      items: [],
      wrongCount: 2,
      matchedWrongCount: 0,
      unmatchedQuestionNumbers: [2, 5],
    }))
    const onOpenWrongReview = vi.fn()
    const onOpenWrongbook = vi.fn()
    render(
      <LearningRecommendations
        attemptId={attemptId}
        onOpenWrongReview={onOpenWrongReview}
        onOpenWrongbook={onOpenWrongbook}
      />,
    )

    expect(await screen.findByText(/本次答错 2 道题（第 2、5 题）/)).not.toBeNull()
    expect(screen.getByText(/系统不推荐无关资料/)).not.toBeNull()
    expect(screen.queryByRole('link', { name: /^打开资料/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看错题解析' }))
    fireEvent.click(screen.getByRole('button', { name: '进入错题本' }))
    expect(onOpenWrongReview).toHaveBeenCalledTimes(1)
    expect(onOpenWrongbook).toHaveBeenCalledTimes(1)
  })

  test('shows all-correct message without fallback entries when wrongCount is zero', async () => {
    stubFetch().mockResolvedValueOnce(Response.json({
      items: [],
      wrongCount: 0,
      matchedWrongCount: 0,
      unmatchedQuestionNumbers: [],
    }))
    render(
      <LearningRecommendations
        attemptId={attemptId}
        onOpenWrongReview={vi.fn()}
        onOpenWrongbook={vi.fn()}
      />,
    )

    expect(await screen.findByText('本次全部答对，暂无需要复习的考点。')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '查看错题解析' })).toBeNull()
    expect(screen.queryByRole('button', { name: '进入错题本' })).toBeNull()
  })

  test('shows both matched resources and unmatched feedback when only part of wrong questions match', async () => {
    stubFetch().mockResolvedValueOnce(Response.json({
      items: [recommendations[0]],
      wrongCount: 3,
      matchedWrongCount: 1,
      unmatchedQuestionNumbers: [2, 4],
    }))
    const onOpenWrongReview = vi.fn()
    const onOpenWrongbook = vi.fn()
    render(
      <LearningRecommendations
        attemptId={attemptId}
        onOpenWrongReview={onOpenWrongReview}
        onOpenWrongbook={onOpenWrongbook}
      />,
    )

    expect(await screen.findByRole('heading', { level: 4, name: '函数基础' })).not.toBeNull()
    expect(screen.getByText(/另有 2 道错题（第 2、4 题）暂未匹配到对应学习资料/)).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看错题解析' }))
    fireEvent.click(screen.getByRole('button', { name: '进入错题本' }))
    expect(onOpenWrongReview).toHaveBeenCalledTimes(1)
    expect(onOpenWrongbook).toHaveBeenCalledTimes(1)
  })

  test('opens wrong-only review and wrongbook from ResultPage fallback actions', async () => {
    const dimensions = makeDimensions().map((d, idx) => (idx === 0 ? { ...d, score: 50, correct: 1, total: 2 } : { ...d, score: 100, correct: 2, total: 2 }))
    const reportPayload = {
      id: attemptId,
      roleId: 'backend',
      roleName: '后端开发',
      createdAt: '2026-12-21T01:00:00Z',
      submittedAt: '2026-12-21T01:10:00Z',
      modelVersion: 'difficulty-1-2-3-v2',
      score: 91.67,
      correctCount: 11,
      questionCount: 12,
      dimensions,
      weakDimensions: [dimensions[0]],
    }
    const populationPayload = {
      roleId: 'backend',
      sampleCount: 0,
      vector: { programming: 50, algorithms: 50, database: 50, network: 50, os: 50, software: 50 },
      preset: { programming: 50, algorithms: 50, database: 50, network: 50, os: 50, software: 50 },
      weight: 0,
      source: 'preset',
      updatedAt: '2026-12-21T01:10:00Z',
    }
    const reviewPayload = {
      id: attemptId,
      questions: [
        {
          id: 'q-ok', dimension: 'programming', type: 'single', stem: '答对题目',
          options: [{ id: 'A', text: '正确' }, { id: 'B', text: '错误' }],
          selected: ['A'], correct: ['A'], isCorrect: true, explanation: '答对解析。',
        },
        {
          id: 'q-wrong', dimension: 'programming', type: 'single', stem: '未匹配错题题干',
          options: [{ id: 'A', text: '正确' }, { id: 'B', text: '错误' }],
          selected: ['B'], correct: ['A'], isCorrect: false, explanation: '这是错题解析说明。',
        },
      ],
    }

    stubFetch().mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith(`/api/reports/${attemptId}`)) return Response.json(reportPayload)
      if (url.endsWith('/api/roles/backend/population')) return Response.json(populationPayload)
      if (url.endsWith(`/api/reports/${attemptId}/recommendations`)) {
        return Response.json({ items: [], wrongCount: 1, matchedWrongCount: 0, unmatchedQuestionNumbers: [2] })
      }
      if (url.endsWith(`/api/attempts/${attemptId}/review`)) return Response.json(reviewPayload)
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const onOpenWrongbook = vi.fn()
    render(<ResultPage attemptId={attemptId} onOpenWrongbook={onOpenWrongbook} />)

    fireEvent.click(await screen.findByRole('button', { name: '查看错题解析' }))
    expect(await screen.findByText('这是错题解析说明。')).not.toBeNull()
    expect(screen.queryByText('答对题目')).toBeNull()
    expect(screen.getByRole('button', { name: '只看错题' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '进入错题本' }))
    expect(onOpenWrongbook).toHaveBeenCalledTimes(1)
  })

  test('shows a load error and renders resources after a successful retry', async () => {
    const fetchMock = stubFetch().mockResolvedValueOnce(Response.json({ detail: 'Unavailable' }, { status: 503 }))
    render(<LearningRecommendations attemptId={attemptId} />)

    expect(await screen.findByText('暂时无法加载学习建议。')).not.toBeNull()
    fetchMock.mockResolvedValueOnce(Response.json({ items: recommendations }))
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByRole('heading', { name: '函数基础' })).not.toBeNull()
    expect(screen.getAllByRole('link', { name: /^打开资料/ })).toHaveLength(2)
    expect(screen.queryByText('暂时无法加载学习建议。')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('rejects a payload containing a non-HTTPS resource URL', async () => {
    const [first, second] = recommendations
    const unsafeGroup: Recommendation = {
      ...second,
      resources: second.resources.map((resource) => ({ ...resource, url: 'http://example.org/tutorial' })),
    }
    stubFetch().mockResolvedValueOnce(Response.json({ items: [first, unsafeGroup] }))
    render(<LearningRecommendations attemptId={attemptId} />)

    expect(await screen.findByText('暂时无法加载学习建议。')).not.toBeNull()
    expect(screen.queryByRole('link', { name: /^打开资料/ })).toBeNull()
  })
})
