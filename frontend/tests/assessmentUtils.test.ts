import { describe, expect, test } from 'vitest'
import {
  acceptAllRemoteConflicts,
  acceptRemoteForQuestion,
  applyLocalChoice,
  buildSavePayload,
  confirmSentAnswers,
  dropConfirmedEdits,
  formatChoiceLabel,
  hasLocalEdits,
  mergeConflictSummary,
  mergeDisplayAnswers,
  readMarks,
  reconcileRemoteAttempt,
  resolveConflictEdits,
  resumeIndex,
  sameAnswers,
  sameChoice,
  unansweredQuestionNumbers,
  updateConflictAfterLocalEdit,
  updateLocalEdits,
} from '../src/lib/assessment'
import type { Attempt, Question } from '../src/pages/assessment/types'

const questions: Question[] = [
  {
    id: 'q1',
    dimension: 'programming',
    type: 'single',
    stem: 'Q1',
    options: [
      { id: 'A', text: '选项一' },
      { id: 'B', text: '选项二' },
    ],
  },
  {
    id: 'q2',
    dimension: 'database',
    type: 'multiple',
    stem: 'Q2',
    options: [
      { id: 'A', text: '甲' },
      { id: 'B', text: '乙' },
      { id: 'C', text: '丙' },
    ],
  },
  {
    id: 'q3',
    dimension: 'network',
    type: 'single',
    stem: 'Q3',
    options: [
      { id: 'A', text: 'TCP' },
      { id: 'B', text: 'UDP' },
    ],
  },
]

const baseAttempt: Attempt = {
  id: 'attempt-1',
  roleId: 'backend',
  roleName: '后端开发',
  status: 'in_progress',
  questionCount: 3,
  answeredCount: 0,
  answersVersion: 1,
  questions,
  answers: { q1: [], q2: [], q3: [] },
}

describe('assessment logic helpers', () => {
  test('computes resume index and reads session marks safely', () => {
    expect(resumeIndex({ ...baseAttempt, answers: { q1: ['A'], q2: [], q3: [] } })).toBe(1)
    expect(resumeIndex({ ...baseAttempt, answers: { q1: ['A'], q2: ['A'], q3: ['B'] } })).toBe(2)
    expect(resumeIndex({ ...baseAttempt, questions: [], answers: {} })).toBe(0)

    sessionStorage.clear()
    expect(readMarks('marks:test')).toEqual([])
    sessionStorage.setItem('marks:test', JSON.stringify(['q1']))
    expect(readMarks('marks:test')).toEqual(['q1'])
    sessionStorage.setItem('marks:test', JSON.stringify([123]))
    expect(readMarks('marks:test')).toEqual([])
    sessionStorage.setItem('marks:test', '{bad-json')
    expect(readMarks('marks:test')).toEqual([])
  })

  test('compares choices and full answers regardless of option ordering', () => {
    expect(sameChoice(['B', 'A'], ['A', 'B'])).toBe(true)
    expect(sameChoice(undefined, [])).toBe(true)
    expect(sameChoice(['A'], ['A', 'B'])).toBe(false)
    expect(sameAnswers(questions, { q1: ['A'], q2: ['B', 'A'] }, { q1: ['A'], q2: ['A', 'B'], q3: [] })).toBe(true)
    expect(sameAnswers(questions, { q1: ['A'] }, { q1: ['B'] })).toBe(false)
  })

  test('tracks local edits, builds minimal save patches, and drops only confirmed edits', () => {
    const serverAnswers = { q1: ['A'], q2: [], q3: [] }
    expect(applyLocalChoice(questions[0], ['A'], 'B')).toEqual(['B'])
    expect(applyLocalChoice(questions[1], ['A'], 'B')).toEqual(['A', 'B'])
    expect(applyLocalChoice(questions[1], ['A', 'B'], 'A')).toEqual(['B'])

    let edits = updateLocalEdits({}, serverAnswers, 'q1', [])
    expect(edits).toEqual({ q1: [] })
    edits = updateLocalEdits(edits, serverAnswers, 'q2', ['A', 'B'])
    expect(edits).toEqual({ q1: [], q2: ['A', 'B'] })
    expect(hasLocalEdits(questions, edits)).toBe(true)
    expect(buildSavePayload(questions, { ...edits, unknown: ['A'] })).toEqual({ q1: [], q2: ['A', 'B'] })
    expect(mergeDisplayAnswers(questions, serverAnswers, edits)).toEqual({
      q1: [],
      q2: ['A', 'B'],
      q3: [],
    })

    // Reverting q1 back to server value removes it from localEdits.
    const reverted = updateLocalEdits(edits, serverAnswers, 'q1', ['A'])
    expect(reverted).toEqual({ q2: ['A', 'B'] })

    // If user changed q2 while save was in-flight, keep the newer edit and drop confirmed q1.
    const latestEdits = { q1: [], q2: ['C'], q3: ['A'] }
    const sentEdits = { q1: [], q2: ['A', 'B'] }
    const savedAnswers = { q1: [], q2: ['A', 'B'], q3: [] }
    expect(dropConfirmedEdits(latestEdits, sentEdits, savedAnswers)).toEqual({
      q2: ['C'],
      q3: ['A'],
    })

    expect(confirmSentAnswers(questions, serverAnswers, sentEdits, savedAnswers)).toBe(true)
    expect(confirmSentAnswers(questions, serverAnswers, sentEdits, { ...savedAnswers, q3: ['B'] })).toBe(false)
  })

  test('reconciles three-way conflicts for same-question, different-question, and matching edits', () => {
    const base = { q1: ['A'], q2: [], q3: [] }
    const remote = { q1: ['B'], q2: ['A'], q3: ['A'] }
    const localEdits = { q1: [], q2: ['A'] } // q1 conflicts (clear vs B), q2 matches remote, q3 remote-only

    const { nextLocalEdits, conflict } = reconcileRemoteAttempt(
      questions,
      base,
      remote,
      localEdits,
      4,
      'save',
    )
    expect(nextLocalEdits).toEqual({ q1: [] })
    expect(conflict).toEqual({
      source: 'save',
      serverVersion: 4,
      conflicting: [{ questionId: 'q1', number: 1, local: [], remote: ['B'] }],
      remoteUpdated: [{ questionId: 'q3', number: 3, remote: ['A'] }],
      localPending: [],
    })

    // Non-conflicting local edit is tracked in localPending.
    const diffResult = reconcileRemoteAttempt(
      questions,
      { q1: [], q2: [], q3: [] },
      { q1: ['A'], q2: [], q3: [] },
      { q2: ['B'] },
      2,
      'save',
    )
    expect(diffResult.nextLocalEdits).toEqual({ q2: ['B'] })
    expect(diffResult.conflict.conflicting).toEqual([])
    expect(diffResult.conflict.remoteUpdated).toEqual([{ questionId: 'q1', number: 1, remote: ['A'] }])
    expect(diffResult.conflict.localPending).toEqual([2])
  })

  test('keeps submit review across additional conflicts and resolved edits', () => {
    const previous = reconcileRemoteAttempt(
      questions, {}, { q1: ['A'] }, {}, 2, 'submit',
    ).conflict
    const next = reconcileRemoteAttempt(
      questions, { q1: ['A'] }, { q1: ['B'], q3: ['A'] }, {}, 3, 'save',
    ).conflict
    const merged = mergeConflictSummary(previous, next)
    expect(merged.source).toBe('submit')
    expect(merged.remoteUpdated).toEqual([
      { questionId: 'q1', number: 1, remote: ['B'] },
      { questionId: 'q3', number: 3, remote: ['A'] },
    ])
    expect(resolveConflictEdits(merged, 4)).toEqual({
      ...merged, conflicting: [], localPending: [], serverVersion: 4,
    })
    expect(resolveConflictEdits(merged)).toEqual({
      ...merged, conflicting: [], localPending: [],
    })
    expect(resolveConflictEdits(next)).toBeNull()
    expect(resolveConflictEdits(null)).toBeNull()
    expect(mergeConflictSummary(null, next)).toBe(next)
  })

  test('updates and resolves conflict states cleanly for single and batch remote adoption', () => {
    const conflict = {
      source: 'save' as const,
      serverVersion: 3,
      conflicting: [
        { questionId: 'q1', number: 1, local: ['A'], remote: ['B'] },
        { questionId: 'q2', number: 2, local: ['A'], remote: ['B'] },
      ],
      remoteUpdated: [],
      localPending: [3],
    }

    expect(updateConflictAfterLocalEdit(null, 'q1', ['B'])).toBeNull()
    const edited = updateConflictAfterLocalEdit(conflict, 'q1', ['B'])
    expect(edited?.conflicting).toEqual([{ questionId: 'q2', number: 2, local: ['A'], remote: ['B'] }])

    const cleared = updateConflictAfterLocalEdit(edited, 'q2', ['B'])
    expect(cleared).toBeNull()

    const singleAccepted = acceptRemoteForQuestion({ q1: ['A'], q2: ['A'], q3: ['A'] }, conflict, 'q1')
    expect(singleAccepted.nextLocalEdits).toEqual({ q2: ['A'], q3: ['A'] })
    expect(singleAccepted.nextConflict?.conflicting).toHaveLength(1)

    const allAcceptedWithPending = acceptAllRemoteConflicts({ q1: ['A'], q2: ['A'], q3: ['A'] }, conflict)
    expect(allAcceptedWithPending.nextLocalEdits).toEqual({ q3: ['A'] })
    expect(allAcceptedWithPending.nextConflict?.conflicting).toEqual([])

    const singleConflictOnly = {
      source: 'save' as const,
      serverVersion: 2,
      conflicting: [{ questionId: 'q1', number: 1, local: ['A'], remote: ['B'] }],
      remoteUpdated: [],
      localPending: [],
    }
    expect(acceptRemoteForQuestion({ q1: ['A'] }, singleConflictOnly, 'q1')).toEqual({
      nextLocalEdits: {},
      nextConflict: null,
    })
    expect(acceptAllRemoteConflicts({ q1: ['A'] }, singleConflictOnly)).toEqual({
      nextLocalEdits: {},
      nextConflict: null,
    })
    expect(acceptRemoteForQuestion({ q1: ['A'] }, { ...singleConflictOnly, source: 'submit' }, 'q1')).toEqual({
      nextLocalEdits: {},
      nextConflict: { ...singleConflictOnly, source: 'submit', conflicting: [] },
    })
    expect(acceptAllRemoteConflicts({ q1: ['A'] }, { ...singleConflictOnly, source: 'submit' })).toEqual({
      nextLocalEdits: {},
      nextConflict: { ...singleConflictOnly, source: 'submit', conflicting: [] },
    })
  })

  test('formats choice labels and lists unanswered question numbers', () => {
    expect(formatChoiceLabel(questions[0], [])).toBe('未作答')
    expect(formatChoiceLabel(questions[0], ['A'])).toBe('A（选项一）')
    expect(formatChoiceLabel(questions[0], ['Z'])).toBe('Z')
    expect(formatChoiceLabel(questions[1], ['B', 'A'])).toBe('A、B')
    expect(formatChoiceLabel(undefined, ['A', 'B'])).toBe('A、B')
    expect(unansweredQuestionNumbers(questions, { q1: ['A'], q2: [], q3: ['B'] })).toEqual([2])
  })
})
