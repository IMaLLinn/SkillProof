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
  uncertainMarks: [],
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

function makeAttempt(
  answers: Record<string, string[]>,
  version: number,
  uncertainMarks: string[] = [],
): Attempt {
  const answeredCount = Object.values(answers).filter((items) => items.length > 0).length
  return { ...baseAttempt, answers, answeredCount, answersVersion: version, uncertainMarks }
}

describe('Assessment page', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setCsrfToken('test-csrf')
  })

  test('supports single/multiple choice, navigation, clearing, saving and answer-card states', async () => {
    let savedAnswers: Record<string, string[]> = {}
    let savedMarks: string[] = []
    let version = 1
    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(savedAnswers, version, savedMarks))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        savedAnswers = { ...savedAnswers, ...body.answers }
        savedMarks = body.uncertainMarks ?? savedMarks
        version += 1
        return Response.json(makeAttempt(savedAnswers, version, savedMarks))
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
    expect(screen.getByText('不确定')).toBeTruthy()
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
    expect(screen.getByRole('button', { name: '第 2 题' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '第 2 题，未作答' }).getAttribute('aria-current')).toBe('step')

    failSave = false
    fireEvent.click(screen.getByRole('checkbox', { name: 'main' }))
    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledWith('attempt-96'))
  })

  test('debounces edits and serializes autosaves without blocking newer choices', async () => {
    const requests: { expectedVersion: number; answers: Attempt['answers']; uncertainMarks?: string[] }[] = []
    let finish!: () => void
    stubFetch().mockImplementation(async (_, options) => {
      if (options?.method !== 'PUT') return Response.json(baseAttempt)
      const body = JSON.parse(String(options.body))
      requests.push(body)
      if (requests.length === 1) await new Promise<void>((resolve) => { finish = resolve })
      return Response.json(makeAttempt(body.answers, body.expectedVersion + 1, body.uncertainMarks ?? []))
    })
    const guard = vi.fn()
    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={guard} />)
    fireEvent.click(await screen.findByLabelText('let'))
    fireEvent.click(screen.getByLabelText('var'))
    expect(requests).toHaveLength(0)
    await screen.findByText('自动保存中…', {}, { timeout: 3000 })
    expect(requests).toEqual([{ expectedVersion: 1, answers: { q1: ['b'] } }])
    fireEvent.click(screen.getByLabelText('let'))
    expect(screen.getByLabelText<HTMLInputElement>('let').checked).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '提交测评' }).disabled).toBe(true)
    finish()
    await screen.findByText('有修改尚未保存')
    await screen.findByText(/^已自动保存 /, {}, { timeout: 3000 })
    expect(requests).toHaveLength(2)
    expect(requests[1]).toEqual({ expectedVersion: 2, answers: { q1: ['a'] } })
    expect(guard.mock.lastCall?.[0]()).toBe(true)
  })

  test('keeps an explicit clear while autosave is in flight', async () => {
    const requests: { expectedVersion: number; answers: Attempt['answers'] }[] = []
    let finish!: () => void
    stubFetch().mockImplementation(async (_, options) => {
      if (options?.method !== 'PUT') return Response.json(baseAttempt)
      const body = JSON.parse(String(options.body))
      requests.push(body)
      if (requests.length === 1) await new Promise<void>((resolve) => { finish = resolve })
      return Response.json(makeAttempt(body.answers, body.expectedVersion + 1))
    })
    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText('let'))
    await screen.findByText('自动保存中…', {}, { timeout: 3000 })
    fireEvent.click(screen.getByRole('button', { name: '清空本题' }))
    finish()
    await screen.findByText(/^已自动保存 /, {}, { timeout: 3000 })
    expect(requests).toHaveLength(2)
    expect(requests[1]).toEqual({ expectedVersion: 2, answers: { q1: [] } })
    expect(screen.getByLabelText<HTMLInputElement>('let').checked).toBe(false)
  })

  test('retains edits after an autosave conflict until manual retry', async () => {
    const fetchMock = stubFetch()
      .mockResolvedValueOnce(Response.json(baseAttempt))
      .mockResolvedValueOnce(Response.json({ detail: '版本冲突' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(makeAttempt({ q1: ['b'] }, 2)))
      .mockResolvedValueOnce(Response.json(makeAttempt({ q1: ['a'] }, 3)))
    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText('let'))
    await screen.findByText('版本冲突 · 待处理', {}, { timeout: 3000 })
    expect(screen.getByLabelText<HTMLInputElement>('let').checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '以当前页答案覆盖保存' }))
    await screen.findByRole('button', { name: '已保存' })
    expect(JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body))).toEqual({
      expectedVersion: 2,
      answers: { q1: ['a'] },
    })
  })

  test('persists uncertain marks to server, restores across reloads, isolates attempts, and retries on conflict', async () => {
    const store: Record<string, { answers: Record<string, string[]>; marks: string[]; version: number }> = {
      'attempt-96': { answers: { q1: ['a'] }, marks: [], version: 2 },
      other: { answers: {}, marks: ['q1'], version: 1 },
    }
    let conflictNext = false

    stubFetch().mockImplementation(async (url, options) => {
      const target = String(url)
      const match = /^\/api\/attempts\/([^/]+)(\/answers)?$/.exec(target)
      if (!match) throw new Error(`Unexpected request: ${target}`)
      const [, id, suffix] = match
      const entry = store[id]
      if (!suffix && (!options?.method || options.method === 'GET')) {
        return Response.json({
          ...makeAttempt(entry.answers, entry.version, entry.marks),
          id,
        })
      }
      if (suffix === '/answers' && options?.method === 'PUT') {
        if (conflictNext) {
          conflictNext = false
          entry.version += 1
          entry.marks = ['q1', 'q2']
          return Response.json(
            { detail: { code: 'answers_version_conflict', message: '答案版本已更新，请同步后重新保存' } },
            { status: 409 },
          )
        }
        const body = JSON.parse(String(options.body))
        expect(body.expectedVersion).toBe(entry.version)
        entry.answers = { ...entry.answers, ...body.answers }
        entry.marks = body.uncertainMarks ?? entry.marks
        entry.version += 1
        return Response.json({
          ...makeAttempt(entry.answers, entry.version, entry.marks),
          id,
        })
      }
      throw new Error(`Unexpected request: ${target}`)
    })

    const props = { onResult: vi.fn(), onBack: vi.fn(), registerNavigationGuard: vi.fn() }
    const first = render(<Assessment {...props} attemptId="attempt-96" />)
    await screen.findByLabelText('main')

    // Toggle uncertain mark and save to server (never relies on sessionStorage).
    fireEvent.click(screen.getByText('标记不确定'))
    expect(screen.getByLabelText('第 2 题，未作答，标记不确定')).toBeTruthy()
    expect(sessionStorage.length).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true))
    expect(store['attempt-96'].marks).toEqual(['q2'])

    // Simulate reload / another device: restore server marks and verify attempt isolation.
    first.unmount()
    const second = render(<Assessment {...props} attemptId="attempt-96" />)
    expect((await screen.findByText('取消标记')).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('第 2 题，未作答，标记不确定')).toBeTruthy()

    // Unmark during a version conflict, keep local change, then manually retry with synced version.
    conflictNext = true
    fireEvent.click(screen.getByText('取消标记'))
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))
    expect((await screen.findByRole('alert')).textContent).toContain('检测到其他端已更新部分题目')
    expect(screen.getByText('标记不确定').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '保存本页修改' }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true))
    expect(store['attempt-96'].marks).toEqual(['q1'])

    // Switching to another attempt shows that attempt's isolated server marks.
    second.rerender(<Assessment {...props} attemptId="other" />)
    await screen.findByLabelText('let')
    expect(screen.getByText('取消标记').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('第 1 题，未作答，标记不确定')).toBeTruthy()
  })

  test('retains a reverted uncertain mark after an unconfirmed autosave timeout', async () => {
    const requests: { expectedVersion: number; answers: Attempt['answers']; uncertainMarks?: string[] }[] = []
    let version = 2
    let remoteMarks: string[] = []
    const answers = { q1: ['a'], q2: ['a'] }

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(answers, version, remoteMarks))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        requests.push(body)
        if (requests.length === 1) throw new Error('network timeout')
        if (body.expectedVersion !== version) {
          return Response.json({ detail: { code: 'answers_version_conflict', message: '答案版本已更新' } }, { status: 409 })
        }
        remoteMarks = body.uncertainMarks ?? remoteMarks
        return Response.json(makeAttempt(answers, ++version, remoteMarks))
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    await screen.findByText('前端开发')
    fireEvent.click(screen.getByRole('button', { name: '第 1 题，已作答' }))
    fireEvent.click(screen.getByRole('button', { name: '标记不确定' }))
    await screen.findByText('自动保存失败', {}, { timeout: 3000 })
    expect(requests[0]).toEqual({ expectedVersion: 2, answers: {}, uncertainMarks: ['q1'] })

    fireEvent.click(screen.getByRole('button', { name: '取消标记' }))
    remoteMarks = ['q1']
    version = 3
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))
    await screen.findByText('检测到其他端已更新部分题目')
    expect(requests[1]).toEqual({ expectedVersion: 2, answers: {}, uncertainMarks: [] })
    expect(screen.getByRole('button', { name: '标记不确定' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '保存本页修改' }))
    await screen.findByRole('button', { name: '已保存' })
    expect(requests[2]).toEqual({ expectedVersion: 3, answers: {}, uncertainMarks: [] })
    expect(remoteMarks).toEqual([])
  })

  test('syncs non-conflicting remote edits without overwriting another device answers', async () => {
    const requests: { expectedVersion: number; answers: Attempt['answers'] }[] = []
    let remoteAnswers: Attempt['answers'] = { q1: ['a'] }
    let remoteVersion = 2

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(requests.length === 0 ? baseAttempt : makeAttempt(remoteAnswers, remoteVersion))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        requests.push(body)
        if (body.expectedVersion !== remoteVersion) {
          return Response.json(
            { detail: { code: 'answers_version_conflict', message: '答案版本已更新，请同步后重新保存' } },
            { status: 409 },
          )
        }
        remoteAnswers = { ...remoteAnswers, ...body.answers }
        remoteVersion += 1
        return Response.json(makeAttempt(remoteAnswers, remoteVersion))
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    await screen.findByText('前端开发')
    fireEvent.click(screen.getByRole('button', { name: '下一题' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'main' }))
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))

    expect(await screen.findByText('检测到其他端已更新部分题目')).toBeTruthy()
    expect(screen.getByRole('button', { name: '第 1 题，已作答' }).className).toContain('answered')
    expect(screen.getByText('已答 2 题')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '保存本页修改' }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true))
    expect(requests).toHaveLength(2)
    expect(requests[1]).toEqual({ expectedVersion: 2, answers: { q2: ['a'] } })
    expect(remoteAnswers).toEqual({ q1: ['a'], q2: ['a'] })
  })

  test('requires explicit resolution for same-question conflict and prevents silent overwrite', async () => {
    const requests: { expectedVersion: number; answers: Attempt['answers'] }[] = []
    let remoteAnswers: Attempt['answers'] = { q1: ['b'] }
    let remoteVersion = 2

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(requests.length === 0 ? baseAttempt : makeAttempt(remoteAnswers, remoteVersion))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        requests.push(body)
        if (body.expectedVersion !== remoteVersion) {
          return Response.json(
            { detail: { code: 'answers_version_conflict', message: '答案版本已更新，请同步后重新保存' } },
            { status: 409 },
          )
        }
        remoteAnswers = { ...remoteAnswers, ...body.answers }
        remoteVersion += 1
        return Response.json(makeAttempt(remoteAnswers, remoteVersion))
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    fireEvent.click(await screen.findByRole('radio', { name: 'let' }))
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))

    expect(await screen.findByText(/存在多端作答冲突/)).toBeTruthy()
    expect(screen.getByText(/本页选择：/)).toBeTruthy()
    expect(screen.getByText(/其他端已保存：/)).toBeTruthy()
    // Cannot silently overwrite via regular save button while conflict is unresolved.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存答案' }).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '采用其他端答案' }))
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('var').checked).toBe(true))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true)
    expect(requests).toHaveLength(1)
  })

  test('blocks submit when another device updates answers in the submit window and sends expectedVersion', async () => {
    const onResult = vi.fn()
    const submitBodies: unknown[] = []
    let version = 2
    let remoteAnswers: Attempt['answers'] = { q1: ['a'], q2: ['a'] }

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(remoteAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/submit' && options?.method === 'POST') {
        const body = options.body ? JSON.parse(String(options.body)) : null
        submitBodies.push(body)
        if (submitBodies.length === 1) {
          remoteAnswers = { q1: ['b'], q2: ['a'] }
          version = 3
          return Response.json(
            { detail: { code: 'answers_version_conflict', message: '答案版本已更新，请同步确认最新答案后再提交' } },
            { status: 409 },
          )
        }
        return Response.json({
          id: 'attempt-96',
          roleId: 'frontend',
          roleName: '前端开发',
          submittedAt: '2026-12-21T10:00:00Z',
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

    render(<Assessment attemptId={baseAttempt.id} onResult={onResult} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    await screen.findByText('前端开发')
    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))

    expect(await screen.findByText(/提交前检测到其他端更新了答案/)).toBeTruthy()
    expect(onResult).not.toHaveBeenCalled()
    expect(submitBodies).toEqual([{ expectedVersion: 2 }])

    fireEvent.click(screen.getByRole('button', { name: '已核对，继续提交' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledWith('attempt-96'))
    expect(submitBodies).toEqual([{ expectedVersion: 2 }, { expectedVersion: 3 }])
  })

  test.each(['保存本页修改', '放弃本页修改'])('retains submit confirmation after %s', async (action) => {
    const submitVersions: number[] = []
    let version = 2
    let remoteAnswers: Attempt['answers'] = { q1: ['a'], q2: ['a'] }

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(remoteAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        expect(body.expectedVersion).toBe(version)
        remoteAnswers = { ...remoteAnswers, ...body.answers }
        return Response.json(makeAttempt(remoteAnswers, ++version))
      }
      if (url === '/api/attempts/attempt-96/submit' && options?.method === 'POST') {
        submitVersions.push(JSON.parse(String(options.body)).expectedVersion)
        if (submitVersions.length === 1) {
          remoteAnswers = { ...remoteAnswers, q1: ['b'] }
          version = 3
          return Response.json({ detail: { code: 'answers_version_conflict', message: '答案版本已更新' } }, { status: 409 })
        }
        return Response.json({
          ...baseAttempt,
          submittedAt: '2026-12-22T10:00:00Z',
          dimensions: ['programming', 'algorithms', 'database', 'network', 'os', 'software']
            .map((id) => ({ id, name: id, score: 80 })),
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    const onResult = vi.fn()
    render(<Assessment attemptId={baseAttempt.id} onResult={onResult} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    await screen.findByText('前端开发')
    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))
    await screen.findByText('提交前检测到其他端更新了答案')
    fireEvent.click(screen.getByRole('checkbox', { name: 'aside' }))
    fireEvent.click(screen.getByRole('button', { name: action }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '已保存' }).disabled).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))
    expect(submitVersions).toEqual([2])
    expect(screen.getByRole('button', { name: '已核对，继续提交' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '我知道了，继续检查' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '已核对，继续提交' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(baseAttempt.id))
    expect(submitVersions).toEqual([2, action === '保存本页修改' ? 4 : 3])
  })

  test('retains a reverted answer after an unconfirmed autosave timeout', async () => {
    const requests: { expectedVersion: number; answers: Attempt['answers'] }[] = []
    let version = 2
    let remoteAnswers: Attempt['answers'] = { q1: ['a'], q2: ['a'] }

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(remoteAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        const body = JSON.parse(String(options.body))
        requests.push(body)
        if (requests.length === 1) throw new Error('network timeout')
        if (body.expectedVersion !== version) {
          return Response.json({ detail: { code: 'answers_version_conflict', message: '答案版本已更新' } }, { status: 409 })
        }
        remoteAnswers = { ...remoteAnswers, ...body.answers }
        return Response.json(makeAttempt(remoteAnswers, ++version))
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<Assessment attemptId={baseAttempt.id} onResult={vi.fn()} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    await screen.findByText('前端开发')
    fireEvent.click(screen.getByRole('button', { name: '第 1 题，已作答' }))
    fireEvent.click(screen.getByRole('radio', { name: 'var' }))
    await screen.findByText('自动保存失败', {}, { timeout: 3000 })
    expect(requests[0]).toEqual({ expectedVersion: 2, answers: { q1: ['b'] } })

    fireEvent.click(screen.getByRole('radio', { name: 'let' }))
    // The timed-out write completes after the client's GET still returned version 2.
    remoteAnswers = { ...remoteAnswers, q1: ['b'] }
    version = 3
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))
    await screen.findByRole('alert')
    expect(requests[1]).toEqual({ expectedVersion: 2, answers: { q1: ['a'] } })
    expect(screen.getByLabelText<HTMLInputElement>('let').checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '以当前页答案覆盖保存' }))
    await screen.findByRole('button', { name: '已保存' })
    expect(requests[2]).toEqual({ expectedVersion: 3, answers: { q1: ['a'] } })
    expect(remoteAnswers.q1).toEqual(['a'])
  })

  test('offers confirmation for a save conflict with no remaining local edits', async () => {
    const submitVersions: number[] = []
    let version = 2
    let remoteAnswers: Attempt['answers'] = { q1: ['a'], q2: ['a'] }

    stubFetch().mockImplementation(async (url, options) => {
      if (url === '/api/attempts/attempt-96' && (!options?.method || options.method === 'GET')) {
        return Response.json(makeAttempt(remoteAnswers, version))
      }
      if (url === '/api/attempts/attempt-96/answers' && options?.method === 'PUT') {
        remoteAnswers = { q1: ['b'], q2: ['a', 'b'] }
        version = 3
        return Response.json({ detail: { code: 'answers_version_conflict', message: '答案版本已更新' } }, { status: 409 })
      }
      if (url === '/api/attempts/attempt-96/submit' && options?.method === 'POST') {
        submitVersions.push(JSON.parse(String(options.body)).expectedVersion)
        return Response.json({
          ...baseAttempt,
          submittedAt: '2026-12-22T10:00:00Z',
          dimensions: ['programming', 'algorithms', 'database', 'network', 'os', 'software']
            .map((id) => ({ id, name: id, score: 80 })),
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    const onResult = vi.fn()
    render(<Assessment attemptId={baseAttempt.id} onResult={onResult} onBack={vi.fn()} registerNavigationGuard={vi.fn()} />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'aside' }))
    fireEvent.click(screen.getByRole('button', { name: '保存答案' }))
    await screen.findByText('检测到其他端已更新部分题目')
    fireEvent.click(screen.getByRole('button', { name: '提交测评' }))
    expect(submitVersions).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '已核对，继续提交' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(baseAttempt.id))
    expect(submitVersions).toEqual([3])
  })

})
