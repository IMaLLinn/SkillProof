import { describe, expect, test } from 'vitest'
import { masteryPercentage, resolveNextAction, summarizeHistory } from '../src/lib/homeSummary'
import { comparisonAttempts, inProgressAttempt, submittedAttempt } from './historyFixtures'

describe('homeSummary', () => {
  test('computes real score delta and trend for same-role compatible attempts', () => {
    const { before, after } = comparisonAttempts()
    const summary = summarizeHistory([after, before])

    expect(summary.completed).toBe(2)
    expect(summary.testedRoleCount).toBe(1)
    expect(summary.comparison?.status).toBe('comparable')
    if (summary.comparison?.status === 'comparable') {
      expect(summary.comparison.scoreDelta).toBe(5)
      expect(summary.comparison.series).toHaveLength(2)
      expect(summary.comparison.series.map((p) => p.score)).toEqual([72, 77])
      expect(summary.comparison.dimensions[0].delta).toBe(16.66)
    }
  })

  test('does not mix different roles when computing score change', () => {
    const backend = submittedAttempt({
      id: 'b-1', roleId: 'backend', roleName: '后端开发',
      submittedAt: '2026-01-01T10:00:00Z', score: 60,
    })
    const frontend = submittedAttempt({
      id: 'f-1', roleId: 'frontend', roleName: '前端开发',
      submittedAt: '2026-01-02T10:00:00Z', score: 85,
    })
    const summary = summarizeHistory([frontend, backend])

    expect(summary.latest?.id).toBe('f-1')
    expect(summary.comparison).toEqual({
      status: 'single_attempt',
      roleName: '前端开发',
      hasOtherRoles: true,
    })
  })

  test('blocks direct delta when scoring or blueprint versions are incompatible', () => {
    const { before, after } = comparisonAttempts()
    const summary = summarizeHistory([
      { ...after, modelVersion: 'difficulty-1-2-3-v2' },
      { ...before, modelVersion: 'difficulty-1-2-5-v1' },
    ])

    expect(summary.comparison).toEqual({
      status: 'incompatible_version',
      roleName: '后端开发',
      sameRoleCount: 2,
    })
  })

  test('reports unavailable comparisons when submitted history lacks usable scores or dimensions', () => {
    const { before, after } = comparisonAttempts()
    expect(summarizeHistory([{ ...after, score: null }, before]).comparison)
      .toEqual({ status: 'unavailable', roleName: '后端开发' })
    expect(summarizeHistory([after, { ...before, score: null }]).comparison)
      .toEqual({ status: 'unavailable', roleName: '后端开发' })
    expect(summarizeHistory([after, { ...before, submittedAt: null }]).comparison)
      .toEqual({ status: 'unavailable', roleName: '后端开发' })
  })

  test('orders equal submission times by creation time and identifies the most recent score', () => {
    const { before, after } = comparisonAttempts()
    const first = { ...before, submittedAt: after.submittedAt, createdAt: '2026-01-01T10:00:00Z' }
    const second = { ...after, createdAt: '2026-01-01T10:05:00Z' }
    const third = { ...first, id: 'another', createdAt: first.createdAt }
    const summary = summarizeHistory([second, third, first])
    expect(summary.comparison?.status).toBe('comparable')
    if (summary.comparison?.status === 'comparable') {
      expect(summary.comparison.series.at(-1)?.id).toBe(second.id)
    }
    expect(summarizeHistory([before, after]).latest?.id).toBe(after.id)
  })

  test('resolves state-driven next actions honestly', () => {
    const pending = inProgressAttempt()
    const latest = submittedAttempt()

    expect(resolveNextAction({ latest: undefined, pending: undefined }, { all: 0, review: 0, mastered: 0 }))
      .toBe('first_assessment')
    expect(resolveNextAction({ latest, pending }, { all: 5, review: 3, mastered: 2 }))
      .toBe('continue')
    expect(resolveNextAction({ latest, pending: undefined }, { all: 5, review: 2, mastered: 3 }))
      .toBe('review_wrongbook')
    expect(resolveNextAction({ latest, pending: undefined }, null)).toBe('retest')
    expect(resolveNextAction({ latest, pending: undefined }, { all: 5, review: 0, mastered: 5 }))
      .toBe('retest')
  })

  test('returns null mastery percentage when no wrong questions exist', () => {
    expect(masteryPercentage({ all: 0, review: 0, mastered: 0 })).toBeNull()
    expect(masteryPercentage({ all: 4, review: 1, mastered: 3 })).toBe(75)
  })
})
