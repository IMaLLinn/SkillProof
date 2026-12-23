import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  apiRequest,
  createAttempt,
  getAttempt,
  getCatalog,
  getCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
  saveAnswers,
  setCsrfToken,
  submitAttempt,
} from '../../src/api'
import { fetchAttemptReview } from '../../src/lib/attemptReview'
import { fetchHistory } from '../../src/lib/historyApi'
import { buildComparison } from '../../src/lib/historyUtils'
import { fetchRecommendations, fetchReport } from '../../src/lib/reportApi'
import type { Answers } from '../../src/pages/assessment/types'
import { fetchWrongQuestions, fetchWrongDetail, saveMastery, submitPractice } from '../../src/lib/wrongbookApi'

const nativeFetch = globalThis.fetch.bind(globalThis)
const apiBase = import.meta.env.VITE_API_BASE

function updateCookieJar(jar: Map<string, string>, headers: Headers) {
  const rawCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  for (const rawCookie of rawCookies) {
    const segments = rawCookie.split(';').map((part) => part.trim())
    const [nameValue, ...attrs] = segments
    if (!nameValue) continue
    const eqIndex = nameValue.indexOf('=')
    if (eqIndex <= 0) continue
    const name = nameValue.slice(0, eqIndex).trim()
    const value = nameValue.slice(eqIndex + 1).trim()
    const maxAgeZero = attrs.some((attr) => attr.toLowerCase() === 'max-age=0')
    if (maxAgeZero || value === '' || value === '""') {
      jar.delete(name)
    } else {
      jar.set(name, value)
    }
  }
}

function installLiveBrowserFetch(baseUrl: string) {
  const cookies = new Map<string, string>()

  const liveFetch: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url
    const targetUrl = rawUrl.startsWith('/') ? `${baseUrl}${rawUrl}` : rawUrl

    const { signal, ...restInit } = init ?? {}
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError')
    }

    const headers = new Headers(init?.headers)
    if (!headers.has('Origin')) {
      headers.set('Origin', baseUrl)
    }
    if (init?.credentials === 'include' && cookies.size > 0) {
      headers.set(
        'Cookie',
        Array.from(cookies.entries())
          .map(([name, value]) => `${name}=${value}`)
          .join('; '),
      )
    }

    const fetchPromise = nativeFetch(targetUrl, { ...restInit, headers })
    const response = signal
      ? await new Promise<Response>((resolve, reject) => {
          const onAbort = () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          }
          signal.addEventListener('abort', onAbort, { once: true })
          fetchPromise.then(
            (res) => {
              signal.removeEventListener('abort', onAbort)
              resolve(res)
            },
            (err) => {
              signal.removeEventListener('abort', onAbort)
              reject(err)
            },
          )
        })
      : await fetchPromise

    updateCookieJar(cookies, response.headers)
    return response
  }

  vi.stubGlobal('fetch', liveFetch)
  return cookies
}

function requireApiBase(): string {
  if (typeof apiBase !== 'string' || !apiBase.trim()) {
    throw new Error('VITE_API_BASE must be set to the running backend URL')
  }
  return apiBase.replace(/\/+$/, '')
}

async function completeAttempt(roleId = 'backend') {
  const created = await createAttempt(roleId)
  const reloaded = await getAttempt(created.id)
  expect(reloaded.id).toBe(created.id)

  const answers: Answers = Object.fromEntries(
    reloaded.questions.map((question) => [question.id, [question.options[0].id]]),
  )
  const saved = await saveAnswers(reloaded.id, answers, reloaded.answersVersion)
  expect(saved.answersVersion).toBe(reloaded.answersVersion + 1)
  expect(saved.answeredCount).toBe(reloaded.questionCount)

  const submitted = await submitAttempt(saved.id)
  expect(submitted.id).toBe(saved.id)
  expect(submitted.dimensions).toHaveLength(6)
  return { reloaded, saved, submitted }
}

afterEach(() => {
  setCsrfToken(null)
})

describe('API integration', () => {
  it('opens a submitted history report with the original ordered answers and verdicts', async () => {
    installLiveBrowserFetch(requireApiBase())
    const email = `review-${crypto.randomUUID().slice(0, 8)}@example.invalid`
    const registered = await registerUser(email, '回看集成测试', 'IntegrationPass123!')
    setCsrfToken(registered.csrfToken)
    const { reloaded, saved } = await completeAttempt()
    const history = await fetchHistory()
    expect(history.ok).toBe(true)
    if (!history.ok) throw new Error('History is unavailable')
    expect(history.items[0].reportId).toBe(reloaded.id)
    const report = await fetchReport(reloaded.id)
    const review = await fetchAttemptReview(reloaded.id)
    expect(report.ok).toBe(true)
    if (!report.ok) throw new Error('Submitted report is unavailable')
    expect(review.id).toBe(reloaded.id)
    expect(review.questions.map((question) => question.id)).toEqual(reloaded.questions.map((question) => question.id))
    expect(review.questions.map((question) => question.selected)).toEqual(reloaded.questions.map(({ id }) => saved.answers[id]))
    expect(review.questions.filter((question) => !question.isCorrect)).toHaveLength(
      report.report.questionCount - report.report.correctCount,
    )
  })

  it('collects wrong answers, practices and restores mastery without changing the report', async () => {
    installLiveBrowserFetch(requireApiBase())
    const email = `wrongbook-${crypto.randomUUID().slice(0, 8)}@example.invalid`
    const password = 'IntegrationPass123!'
    const registered = await registerUser(email, '错题本集成测试', password)
    setCsrfToken(registered.csrfToken)
    const attempt = await createAttempt('backend')
    const answers: Answers = Object.fromEntries(attempt.questions.map((question) => [
      question.id, [question.options[0].id],
    ]))
    await saveAnswers(attempt.id, answers, attempt.answersVersion)
    await submitAttempt(attempt.id)
    const before = await fetchReport(attempt.id)
    expect(before.ok).toBe(true)
    if (!before.ok) throw new Error('Submitted report is unavailable')
    const wrongCount = before.report.dimensions.reduce((sum, dimension) => sum + dimension.total - dimension.correct, 0)
    expect(wrongCount).toBeGreaterThan(0)
    const query = { roleId: 'backend', dimension: '', topicId: '', status: 'all' as const, offset: 0 }
    const list = await fetchWrongQuestions(query, new AbortController().signal)
    expect(list.total).toBe(wrongCount)
    const item = await fetchWrongDetail(list.items[0].id, new AbortController().signal)
    const requestId = crypto.randomUUID()
    const practiced = await submitPractice(item.id, item.question.correct, requestId)
    expect(practiced.result.isCorrect).toBe(true)
    expect(practiced.item.practiceCount).toBe(1)
    expect((await submitPractice(item.id, item.question.correct, requestId)).item.practiceCount).toBe(1)
    expect((await saveMastery(item.id, true)).mastered).toBe(true)
    await logoutUser()
    const loggedIn = await loginUser(email, password)
    setCsrfToken(loggedIn.csrfToken)
    const restored = await fetchWrongDetail(item.id, new AbortController().signal)
    expect(restored.mastered).toBe(true)
    expect(restored.practiceCount).toBe(1)
    expect((await saveMastery(item.id, false)).mastered).toBe(false)
    expect(await fetchReport(attempt.id)).toEqual(before)
    const other = await registerUser(`other-${crypto.randomUUID().slice(0, 8)}@example.invalid`, '其他测试用户', password)
    setCsrfToken(other.csrfToken)
    expect((await fetchWrongQuestions(query, new AbortController().signal)).items).toEqual([])
    await expect(fetchWrongDetail(item.id, new AbortController().signal)).rejects.toMatchObject({ status: 404 })
  })
  it('creates and reports each open role with the released question bank', async () => {
    installLiveBrowserFetch(requireApiBase())
    const email = `roles-${crypto.randomUUID().slice(0, 8)}@example.invalid`
    const registered = await registerUser(email, '多岗位集成测试', 'IntegrationPass123!')
    setCsrfToken(registered.csrfToken)
    const { roles } = await getCatalog()
    const openRoles = roles.filter((role) => role.enabled)
    expect(openRoles.map((role) => role.id)).toEqual(['backend', 'frontend', 'algorithm', 'qa'])

    const reports = []
    for (const role of openRoles) {
      const { reloaded, submitted } = await completeAttempt(role.id)
      expect(reloaded.questionCount).toBe(18)
      expect(submitted.roleId).toBe(role.id)
      expect(submitted.roleName).toBe(role.name)
      reports.push(submitted)
    }
    const history = await fetchHistory()
    expect(history.ok).toBe(true)
    if (!history.ok) throw new Error('Assessment history is unavailable')
    expect(history.items).toHaveLength(openRoles.length)
    for (const submitted of reports) {
      const result = await fetchReport(submitted.id)
      expect(result).toEqual({ ok: true, report: submitted })
      if (!result.ok) throw new Error('Submitted report is unavailable')
      const { report } = result
      expect(history.items.find((entry) => entry.id === report.id)).toMatchObject({
        roleId: report.roleId, roleName: report.roleName, score: report.score, dimensions: report.dimensions,
      })
    }
  })

  it('loads catalog and surfaces real 401 errors for unauthenticated requests', async () => {
    installLiveBrowserFetch(requireApiBase())

    const catalog = await getCatalog()
    expect(catalog.dimensions).toHaveLength(6)
    expect(catalog.roles.some((role) => role.id === 'backend' && role.enabled)).toBe(true)

    const reportResult = await fetchReport('non-existent-attempt')
    expect(reportResult.ok).toBe(false)
    if (!reportResult.ok) {
      expect(reportResult.error.kind).toBe('unauthorized')
      expect(reportResult.error.status).toBe(401)
    }

    const historyResult = await fetchHistory()
    expect(historyResult.ok).toBe(false)
    if (!historyResult.ok) {
      expect(historyResult.error.kind).toBe('unauthorized')
      expect(historyResult.error.status).toBe(401)
    }

    await expect(loginUser('nobody@example.invalid', 'WrongPass123!')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
    })
  })

  it('completes register, session lookup, CSRF-protected logout, and re-login', async () => {
    const cookies = installLiveBrowserFetch(requireApiBase())
    const suffix = crypto.randomUUID().slice(0, 8)
    const email = `auth-${suffix}@example.invalid`
    const password = 'IntegrationPass123!'

    const registered = await registerUser(email, '集成测试用户', password)
    expect(registered.user.email).toBe(email)
    expect(cookies.size).toBeGreaterThan(0)
    setCsrfToken(registered.csrfToken)

    const current = await getCurrentUser()
    expect(current.user.id).toBe(registered.user.id)
    expect(current.csrfToken).toBe(registered.csrfToken)

    const logoutResult = await logoutUser()
    expect(logoutResult).toEqual({ ok: true })
    expect(cookies.size).toBe(0)

    let sessionExpiredFired = false
    const onExpired = () => {
      sessionExpiredFired = true
    }
    window.addEventListener('session-expired', onExpired, { once: true })
    await expect(getCurrentUser()).rejects.toBeInstanceOf(ApiError)
    expect(sessionExpiredFired).toBe(true)

    const loggedIn = await loginUser(email, password)
    expect(loggedIn.user.id).toBe(registered.user.id)
    expect(loggedIn.csrfToken).toBeTruthy()
    setCsrfToken(loggedIn.csrfToken)

    const verified = await getCurrentUser()
    expect(verified.user.id).toBe(registered.user.id)
  })

  it('runs full assessment lifecycle through report and learning recommendations', async () => {
    installLiveBrowserFetch(requireApiBase())
    const suffix = crypto.randomUUID().slice(0, 8)
    const auth = await registerUser(`flow-${suffix}@example.invalid`, '测评测试用户', 'IntegrationPass123!')
    setCsrfToken(auth.csrfToken)

    const { submitted } = await completeAttempt()

    const reportResult = await fetchReport(submitted.id)
    expect(reportResult.ok).toBe(true)
    if (!reportResult.ok) return
    expect(reportResult.report.id).toBe(submitted.id)
    expect(reportResult.report.dimensions).toHaveLength(6)
    const population = await apiRequest<{sampleCount: number; vector: Record<string, number>}>(
      '/roles/backend/population', { authenticated: true })
    expect(population.sampleCount).toBeGreaterThan(0)
    expect(Object.keys(population.vector)).toHaveLength(6)
    expect(Object.keys(population)).not.toContain('users')

    const {
      items: recommendations,
      allCorrect,
      wrongCount,
      matchedWrongCount,
      unmatchedQuestionNumbers,
    } = await fetchRecommendations(submitted.id, new AbortController().signal)
    expect(Array.isArray(recommendations)).toBe(true)
    expect(allCorrect).toBe(reportResult.report.dimensions.every(d => d.correct === d.total))
    const review = await apiRequest<{ questions: { isCorrect: boolean }[] }>(
      `/attempts/${submitted.id}/review`, { authenticated: true })
    const actualWrongNumbers = review.questions
      .map((q, idx) => (q.isCorrect ? null : idx + 1))
      .filter((n): n is number => n !== null)
    expect(wrongCount).toBe(actualWrongNumbers.length)
    expect((matchedWrongCount ?? 0) + unmatchedQuestionNumbers.length).toBe(actualWrongNumbers.length)
    for (const n of unmatchedQuestionNumbers) expect(review.questions[n - 1].isCorrect).toBe(false)
    for (const item of recommendations) {
      expect(item.resources.length).toBeGreaterThan(0)
      for (const resource of item.resources) {
        expect(resource.questionNumbers?.length).toBeGreaterThan(0)
        for (const n of resource.questionNumbers ?? []) expect(review.questions[n - 1].isCorrect).toBe(false)
      }
    }
  })

  it('lists submitted attempts in history and builds valid retake comparison', async () => {
    installLiveBrowserFetch(requireApiBase())
    const suffix = crypto.randomUUID().slice(0, 8)
    const auth = await registerUser(`history-${suffix}@example.invalid`, '复测测试用户', 'IntegrationPass123!')
    setCsrfToken(auth.csrfToken)

    const first = await completeAttempt()
    const second = await completeAttempt()
    expect(second.submitted.id).not.toBe(first.submitted.id)

    const historyResult = await fetchHistory()
    expect(historyResult.ok).toBe(true)
    if (!historyResult.ok) return
    expect(historyResult.items).toHaveLength(2)

    const comparisonResult = buildComparison(historyResult.items[1], historyResult.items[0])
    expect(comparisonResult.ok).toBe(true)
    if (!comparisonResult.ok) return
    expect(comparisonResult.comparison.dimensions).toHaveLength(6)
    expect(comparisonResult.comparison.diffAllowed).toBe(true)
  })

  it('enforces answer version consistency across partial saves, submit race window, report and wrongbook', async () => {
    installLiveBrowserFetch(requireApiBase())
    const suffix = crypto.randomUUID().slice(0, 8)
    const auth = await registerUser(`conflict-${suffix}@example.invalid`, '冲突版本测试', 'IntegrationPass123!')
    setCsrfToken(auth.csrfToken)

    const attempt = await createAttempt('backend')
    const [firstQ, secondQ] = attempt.questions

    // Partial save q1 -> v1; stale v0 save on q2 returns 409 answers_version_conflict.
    const savedQ1 = await saveAnswers(attempt.id, { [firstQ.id]: [firstQ.options[0].id] }, 0)
    expect(savedQ1.answersVersion).toBe(1)
    await expect(
      saveAnswers(attempt.id, { [secondQ.id]: [secondQ.options[0].id] }, 0),
    ).rejects.toMatchObject({ status: 409, code: 'answers_version_conflict' })

    // Syncing and saving only q2 preserves q1.
    const savedQ2 = await saveAnswers(attempt.id, { [secondQ.id]: [secondQ.options[0].id] }, savedQ1.answersVersion)
    expect(savedQ2.answers[firstQ.id]).toEqual([firstQ.options[0].id])
    expect(savedQ2.answers[secondQ.id]).toEqual([secondQ.options[0].id])

    // Fill all questions -> v3, then another update changes q1 -> v4 before submit.
    const fullAnswers: Answers = Object.fromEntries(
      attempt.questions.map((question) => [question.id, [question.options[0].id]]),
    )
    const savedAll = await saveAnswers(attempt.id, fullAnswers, savedQ2.answersVersion)
    const alternateChoice = firstQ.options[1].id
    const updatedByOther = await saveAnswers(
      attempt.id,
      { [firstQ.id]: [alternateChoice] },
      savedAll.answersVersion,
    )

    // Submitting with stale version fails with 409; submitting with confirmed version succeeds.
    await expect(submitAttempt(attempt.id, savedAll.answersVersion)).rejects.toMatchObject({
      status: 409,
      code: 'answers_version_conflict',
    })
    const submitted = await submitAttempt(attempt.id, updatedByOther.answersVersion)
    expect(submitted.id).toBe(attempt.id)

    // Duplicate submit returns same report, post-submit edit is blocked, review & wrongbook match v4.
    expect(await submitAttempt(attempt.id, updatedByOther.answersVersion)).toEqual(submitted)
    await expect(
      saveAnswers(attempt.id, { [firstQ.id]: [firstQ.options[0].id] }, updatedByOther.answersVersion),
    ).rejects.toMatchObject({ status: 409 })
    const review = await fetchAttemptReview(attempt.id)
    expect(review.questions[0].selected).toEqual([alternateChoice])
    const wrongList = await fetchWrongQuestions(
      { roleId: 'backend', dimension: '', topicId: '', status: 'all', offset: 0 },
      new AbortController().signal,
    )
    const expectedWrong = review.questions.filter((q) => !q.isCorrect).length
    expect(wrongList.total).toBe(expectedWrong)
  })

  it('persists uncertain marks across logins and devices, guards conflicts, isolates accounts/attempts, and exposes them in review', async () => {
    const base = requireApiBase()
    installLiveBrowserFetch(base)
    const password = 'IntegrationPass123!'
    const emailA = `uncertain-a-${crypto.randomUUID().slice(0, 8)}@example.invalid`
    const emailB = `uncertain-b-${crypto.randomUUID().slice(0, 8)}@example.invalid`

    const authA = await registerUser(emailA, '不确定标记用户A', password)
    setCsrfToken(authA.csrfToken)
    const attemptA = await createAttempt('backend')
    expect(attemptA.uncertainMarks).toEqual([])

    const q1 = attemptA.questions[0].id
    const q2 = attemptA.questions[1].id
    const q3 = attemptA.questions[2].id

    const marked = await saveAnswers(attemptA.id, { [q1]: [attemptA.questions[0].options[0].id] }, attemptA.answersVersion, undefined, [q1, q2, q3])
    expect(marked.uncertainMarks).toEqual([q1, q2, q3])

    // Unmark q3 and verify stale version cannot overwrite.
    const unmarked = await saveAnswers(attemptA.id, {}, marked.answersVersion, undefined, [q1, q2])
    expect(unmarked.uncertainMarks).toEqual([q1, q2])
    await expect(saveAnswers(attemptA.id, {}, marked.answersVersion, undefined, [q3])).rejects.toMatchObject({ status: 409 })

    // Logout and re-login (and simulate a fresh device cookie jar) to verify server restoration.
    await logoutUser()
    installLiveBrowserFetch(base)
    const relogin = await loginUser(emailA, password)
    setCsrfToken(relogin.csrfToken)
    const restored = await getAttempt(attemptA.id)
    expect(restored.uncertainMarks).toEqual([q1, q2])

    // Fill all answers and submit.
    const allAnswers: Answers = Object.fromEntries(
      restored.questions.map((question) => [question.id, [question.options[0].id]]),
    )
    const finalSaved = await saveAnswers(restored.id, allAnswers, restored.answersVersion, undefined, [q1, q2])
    expect(finalSaved.uncertainMarks).toEqual([q1, q2])
    await submitAttempt(restored.id, finalSaved.answersVersion)

    const review = await fetchAttemptReview(restored.id)
    const byId = new Map(review.questions.map((q) => [q.id, q]))
    expect(byId.get(q1)?.isUncertain).toBe(true)
    expect(byId.get(q2)?.isUncertain).toBe(true)
    expect(byId.get(q3)?.isUncertain).toBe(false)

    // Second attempt for account A starts with clean uncertain marks and leaves first attempt review intact.
    const secondAttempt = await createAttempt('backend')
    expect(secondAttempt.uncertainMarks).toEqual([])
    expect((await fetchAttemptReview(restored.id)).questions.filter((q) => q.isUncertain).map((q) => q.id)).toEqual([q1, q2])

    // Account B cannot access Account A's attempt or review, and has isolated marks.
    installLiveBrowserFetch(base)
    const authB = await registerUser(emailB, '不确定标记用户B', password)
    setCsrfToken(authB.csrfToken)
    await expect(getAttempt(restored.id)).rejects.toMatchObject({ status: 404 })
    await expect(fetchAttemptReview(restored.id)).rejects.toMatchObject({ status: 404 })
    const attemptB = await createAttempt('backend')
    expect(attemptB.uncertainMarks).toEqual([])
  })
})
