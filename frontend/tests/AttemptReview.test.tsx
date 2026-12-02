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
    selected: ['A'], correct: ['A'], isCorrect: true, explanation: null,
  },
  {
    id: 'multiple', dimension: 'database', type: 'multiple', stem: '示例多选题', options,
    selected: ['A'], correct: ['A', 'B'], isCorrect: false, explanation: '漏选了选项 B。',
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
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  test('rejects responses with unusable question details', async () => {
    const valid = questions[1]
    const invalidQuestions = [
      null, { ...valid, id: 1 }, { ...valid, stem: null }, { ...valid, type: 'essay' },
      { ...valid, options: {} }, { ...valid, options: [null] }, { ...valid, options: [{ id: 'A' }] },
      { ...valid, selected: 'A' }, { ...valid, correct: [1] }, { ...valid, isCorrect: 'false' },
      { ...valid, explanation: {} },
    ]
    const fetchMock = stubFetch().mockResolvedValueOnce(Response.json({ id: 'other-report', questions }))
    await expect(fetchAttemptReview(attemptId)).rejects.toMatchObject({ status: 200 })
    for (const question of invalidQuestions) {
      fetchMock.mockResolvedValueOnce(Response.json({ id: attemptId, questions: [question] }))
      await expect(fetchAttemptReview(attemptId)).rejects.toMatchObject({ status: 200 })
    }
  })
})
