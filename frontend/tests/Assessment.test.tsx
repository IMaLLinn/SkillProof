import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { setCsrfToken } from '../src/api'
import Assessment from '../src/pages/assessment/Assessment'
import type { Attempt } from '../src/pages/assessment/types'
import { stubFetch } from './stubFetch'

const baseAttempt: Attempt = {
  id: 'attempt-96',
  roleId: 'frontend',
  roleName: '前端开发',
  status: 'in_progress',
  questionCount: 2,
  answeredCount: 0,
  answersVersion: 1,
  answers: {},
  questions: [
    {
      id: 'q1',
      dimension: 'programming',
      type: 'single',
      stem: '以下哪项用于声明块级作用域变量？',
      options: [
        { id: 'a', text: 'let' },
        { id: 'b', text: 'var' },
      ],
    },
    {
      id: 'q2',
      dimension: 'programming',
      type: 'multiple',
      stem: '以下哪些属于语义化 HTML 标签？',
      options: [
        { id: 'a', text: 'main' },
        { id: 'b', text: 'aside' },
        { id: 'c', text: 'div' },
      ],
    },
  ],
}

function makeAttempt(answers: Record<string, string[]>, version: number): Attempt {
  const answeredCount = Object.values(answers).filter((items) => items.length > 0).length
  return { ...baseAttempt, answers, answeredCount, answersVersion: version }
}

describe('Assessment page', () => {
  beforeEach(() => {
    setCsrfToken('test-csrf')
  })

  test('supports single/multiple choice, navigation, clearing, saving and answer-card states', async () => {
    let savedAnswers: Record<string, string[]> = {}
    let version = 1
    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(savedAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        savedAnswers = body.answers
        version += 1
        return Response.json(makeAttempt(savedAnswers, version))
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(
      <Assessment
        attemptId="attempt-96"
        onResult={vi.fn()}
        onBack={vi.fn()}
        registerNavigationGuard={vi.fn()}
      />,
    )

    expect(await screen.findByText('前端开发')).toBeTruthy()
    expect(screen.getByText('已答 0 题')).toBeTruthy()
    expect(screen.getByText('未答 2 题')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: '第 1 题，未作答' }).getAttribute('aria-current')).toBe('step')

    const optionA = screen.getByRole('radio', { name: 'let' })
    fireEvent.click(optionA)
    expect(screen.getByText('有修改尚未保存')).toBeTruthy()
    expect(screen.getByText('已答 1 题')).toBeTruthy()
    expect(screen.getByText('未答 1 题')).toBeTruthy()
    expect(screen.getByRole('button', { name: '第 1 题，已作答' }).className).toContain('answered')

    const saveBtn = screen.getByRole<HTMLButtonElement>('button', { name: '保存答案' })
    expect(saveBtn.disabled).toBe(false)
    fireEvent.click(saveBtn)
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: '下一题' }))
    expect(screen.getByText('多选题')).toBeTruthy()
    expect(screen.getByRole('button', { name: '第 2 题，未作答' }).getAttribute('aria-current')).toBe('step')

    fireEvent.click(screen.getByRole('checkbox', { name: 'main' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'aside' }))
    expect(screen.getByRole('button', { name: '第 2 题，已作答' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '清空本题' }))
    expect(screen.getByRole('button', { name: '第 2 题，未作答' })).toBeTruthy()
  })

  test('shows save failure state and validates missing answers before submit', async () => {
    const onResult = vi.fn()
    let failSave = true
    let savedAnswers: Record<string, string[]> = {}
    let version = 1

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(savedAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        if (failSave) {
          return Response.json({ detail: '保存服务暂时不可用' }, { status: 500 })
        }
        const body = JSON.parse(String(options.body))
        savedAnswers = body.answers
        version += 1
        return Response.json(makeAttempt(savedAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/submit' && options?.method === 'POST') {
        return Response.json({
          id: 'attempt-96',
          roleId: 'frontend',
          roleName: '前端开发',
          submittedAt: '2026-12-16T10:00:00Z',
          overallScore: 80,
          dimensions: [
            { id: 'programming', name: '程序设计', score: 80 },
            { id: 'algorithms', name: '算法基础', score: 80 },
            { id: 'database', name: '数据库', score: 80 },
            { id: 'network', name: '计算机网络', score: 80 },
            { id: 'os', name: '操作系统', score: 80 },
            { id: 'software', name: '软件工程', score: 80 },
          ],
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(
      <Assessment
        attemptId="attempt-96"
        onResult={onResult}
        onBack={vi.fn()}
        registerNavigationGuard={vi.fn()}
      />,
    )

    fireEvent.click(await screen.findByRole('radio', { name: 'let' }))
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))
    expect((await screen.findByRole('alert')).textContent).toBe('保存服务暂时不可用')
    expect(screen.getByText('保存失败')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重新保存' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))
    expect((await screen.findByRole('alert')).textContent).toContain('还有 1 题未作答')
    expect(screen.getByRole('button', { name: '第 2 题，未作答' }).getAttribute('aria-current')).toBe('step')

    failSave = false
    fireEvent.click(screen.getByRole('checkbox', { name: 'main' }))
    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledWith('attempt-96'))
  })
})
