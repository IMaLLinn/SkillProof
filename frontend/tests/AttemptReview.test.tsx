import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { AttemptReview } from '../src/components/reports/AttemptReview'
import { fetchAttemptReview, type ReviewQuestion } from '../src/lib/attemptReview'
import { stubFetch } from './stubFetch'

const attemptId = 'attempt/review'
const options = [{ id: 'A', text: '选项 A' }, { id: 'B', text: '选项 B' }]
const questions: ReviewQuestion[] = [
  {
    id: 'single', dimension: 'programming', type: 'single', stem: '示例单选题', options,
    selected: ['A'], correct: ['A'], isCorrect: true, isUncertain: false, explanation: null,
  },
  {
    id: 'multiple', dimension: 'database', type: 'multiple', stem: '示例多选题', options,
    selected: ['A'], correct: ['A', 'B'], isCorrect: false, isUncertain: false, explanation: '漏选了选项 B。',
  },
]

const categorizedQuestions: ReviewQuestion[] = [
  {
    id: 'q-normal-correct', dimension: 'programming', type: 'single', stem: '普通答对题', options,
    selected: ['A'], correct: ['A'], isCorrect: true, isUncertain: false, explanation: '基础概念。',
  },
  {
    id: 'q-uncertain-correct', dimension: 'algorithms', type: 'single', stem: '不确定但答对题', options,
    selected: ['A'], correct: ['A'], isCorrect: true, isUncertain: true, explanation: '需巩固边界条件。',
  },
  {
    id: 'q-uncertain-wrong', dimension: 'database', type: 'multiple', stem: '不确定且答错题', options,
    selected: ['A'], correct: ['A', 'B'], isCorrect: false, isUncertain: true, explanation: '事务隔离级别易混淆。',
  },
  {
    id: 'q-plain-wrong', dimension: 'network', type: 'single', stem: '普通错题示例', options,
    selected: ['B'], correct: ['A'], isCorrect: false, isUncertain: false, explanation: '混淆了状态码。',
  },
]

describe('AttemptReview', () => {
  test('loads on first expansion and filters wrong answers in original order', async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(Response.json({ id: attemptId, questions }))
    render(<AttemptReview attemptId={attemptId} />)

    const toggle = screen.getByRole('button', { name: '查看本次作答' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(toggle)

    expect(await screen.findByText('共 2 道题')).not.toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(fetchMock).toHaveBeenCalledWith('/api/attempts/attempt%2Freview/review',
      expect.objectContaining({ credentials: 'include' }))
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['示例单选题', '示例多选题'])
    expect(screen.getByText('答对')).not.toBeNull()
    expect(screen.getByText('暂无解析。')).not.toBeNull()

    const wrong = screen.getByRole('button', { name: '只看错题' })
    fireEvent.click(wrong)
    expect(wrong.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('共 1 道题')).not.toBeNull()
    const [card] = screen.getAllByRole('article')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(within(card).getByText('第 2 题 · 多选题')).not.toBeNull()
    expect(within(card).getByText('答错')).not.toBeNull()
    expect(within(card).getByText('漏选了选项 B。')).not.toBeNull()
    const [first, second] = within(within(card).getByRole('list', { name: '选项' })).getAllByRole('listitem')
    expect(within(first).getByText('本人选择')).not.toBeNull()
    expect(within(first).getByText('正确选项')).not.toBeNull()
    expect(within(second).queryByText('本人选择')).toBeNull()
    expect(within(second).getByText('正确选项')).not.toBeNull()

    fireEvent.click(toggle)
    expect(screen.queryByRole('article')).toBeNull()
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: '全部题目' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('can retry a failed request and shows an empty wrong-answer filter', async () => {
    const fetchMock = stubFetch()
      .mockResolvedValueOnce(Response.json({ detail: 'Unavailable' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ id: attemptId, questions: null }))
      .mockResolvedValueOnce(Response.json({ id: attemptId, questions: [questions[0]] }))
    render(<AttemptReview attemptId={attemptId} />)
    fireEvent.click(screen.getByRole('button', { name: '查看本次作答' }))
    expect(await screen.findByRole('alert')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('alert')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('共 1 道题')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '只看错题' }))
    expect(screen.getByText('本次没有错题。')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '不确定题' }))
    expect(screen.getByText('本次没有标记不确定的题目。')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '不确定但答对' }))
    expect(screen.getByText('本次没有不确定但答对的题目。')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '不确定且答错' }))
    expect(screen.getByText('本次没有不确定且答错的题目。')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '普通错题' }))
    expect(screen.getByText('本次没有普通错题。')).not.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  test('distinguishes and filters uncertain-correct, uncertain-wrong, and plain-wrong questions', async () => {
    stubFetch().mockResolvedValueOnce(Response.json({ id: attemptId, questions: categorizedQuestions }))
    render(<AttemptReview attemptId={attemptId} />)
    fireEvent.click(screen.getByRole('button', { name: '查看本次作答' }))

    expect(await screen.findByText('共 4 道题')).not.toBeNull()
    expect(screen.getByText('复盘分类：不确定但答对 1 题 · 不确定且答错 1 题 · 普通错题 1 题')).not.toBeNull()

    const cards = screen.getAllByRole('article')
    expect(cards.map((card) => card.getAttribute('data-review-category'))).toEqual([
      'correct', 'uncertain_correct', 'uncertain_wrong', 'plain_wrong',
    ])
    expect(within(cards[1]).getByText('★ 不确定但答对')).not.toBeNull()
    expect(within(cards[1]).getByText('答对')).not.toBeNull()
    expect(within(cards[2]).getByText('★ 不确定且答错')).not.toBeNull()
    expect(within(cards[2]).getByText('答错')).not.toBeNull()
    expect(within(cards[3]).getByText('普通错题')).not.toBeNull()
    expect(within(cards[3]).getByText('答错')).not.toBeNull()

    const checks: [string, string[], string[]][] = [
      ['不确定题', ['不确定但答对题', '不确定且答错题'], ['第 2 题 · 单选题', '第 3 题 · 多选题']],
      ['不确定但答对', ['不确定但答对题'], ['第 2 题 · 单选题']],
      ['不确定且答错', ['不确定且答错题'], ['第 3 题 · 多选题']],
      ['普通错题', ['普通错题示例'], ['第 4 题 · 单选题']],
      ['只看错题', ['不确定且答错题', '普通错题示例'], ['第 3 题 · 多选题', '第 4 题 · 单选题']],
    ]
    for (const [label, stems, headers] of checks) {
      const btn = screen.getByRole('button', { name: label })
      fireEvent.click(btn)
      expect(btn.getAttribute('aria-pressed')).toBe('true')
      expect(screen.getByText(`共 ${stems.length} 道题`)).not.toBeNull()
      expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(stems)
      const visibleCards = screen.getAllByRole('article')
      headers.forEach((header, idx) => {
        expect(within(visibleCards[idx]).getByText(header)).not.toBeNull()
      })
    }
  })

  test('defaults omitted isUncertain to false for legacy responses and rejects invalid values', async () => {
    const legacyQuestion = { ...questions[0] } as Record<string, unknown>
    delete legacyQuestion.isUncertain
    const fetchMock = stubFetch()
      .mockResolvedValueOnce(Response.json({ id: attemptId, questions: [legacyQuestion] }))
    const loaded = await fetchAttemptReview(attemptId)
    expect(loaded.questions[0].isUncertain).toBe(false)

    const valid = questions[1]
    const invalidQuestions = [
      null, { ...valid, id: 1 }, { ...valid, stem: null }, { ...valid, type: 'essay' },
      { ...valid, options: {} }, { ...valid, options: [null] }, { ...valid, options: [{ id: 'A' }] },
      { ...valid, selected: 'A' }, { ...valid, correct: [1] }, { ...valid, isCorrect: 'false' },
      { ...valid, isUncertain: 'true' }, { ...valid, isUncertain: null }, { ...valid, explanation: {} },
    ]
    fetchMock.mockResolvedValueOnce(Response.json({ id: 'other-report', questions }))
    await expect(fetchAttemptReview(attemptId)).rejects.toMatchObject({ status: 200 })
    for (const question of invalidQuestions) {
      fetchMock.mockResolvedValueOnce(Response.json({ id: attemptId, questions: [question] }))
      await expect(fetchAttemptReview(attemptId)).rejects.toMatchObject({ status: 200 })
    }
  })
})
