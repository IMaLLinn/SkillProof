import type { Answers, Attempt, Question } from '../pages/assessment/types'

export type QuestionConflict = {
  questionId: string
  number: number
  local: string[]
  remote: string[]
}

export type RemoteUpdate = {
  questionId: string
  number: number
  remote: string[]
}

export type ConflictSummary = {
  source: 'save' | 'submit'
  conflicting: QuestionConflict[]
  remoteUpdated: RemoteUpdate[]
  localPending: number[]
  serverVersion: number
}

export function resumeIndex({ questions, answers }: Attempt) {
  const first = questions.findIndex((item) => !answers[item.id]?.length)
  return first < 0 ? Math.max(0, questions.length - 1) : first
}

export function mergeUncertainMarks(
  questions: readonly Question[],
  base: string[],
  local: string[],
  remote: string[],
  pendingMarkEdits?: ReadonlySet<string>,
) {
  return questions.filter(({ id }) => {
    const localChanged = base.includes(id) !== local.includes(id) || pendingMarkEdits?.has(id)
    return localChanged ? local.includes(id) : remote.includes(id)
  }).map(({ id }) => id)
}

export function sameChoice(left?: readonly string[], right?: readonly string[]) {
  const a = left ?? []
  const b = right ?? []
  return a.length === b.length && a.every((id) => b.includes(id))
}

export function sameAnswers(questions: readonly Question[], left: Answers, right: Answers) {
  return questions.every((question) => sameChoice(left[question.id], right[question.id]))
}

export function mergeDisplayAnswers(questions: readonly Question[], serverAnswers: Answers, localEdits: Answers): Answers {
  return Object.fromEntries(questions.map((question) => [
    question.id,
    Object.hasOwn(localEdits, question.id) ? localEdits[question.id] : (serverAnswers[question.id] ?? []),
  ]))
}

export function applyLocalChoice(question: Question, currentSelected: readonly string[], optionId: string): string[] {
  if (question.type === 'single') return [optionId]
  return currentSelected.includes(optionId)
    ? currentSelected.filter((id) => id !== optionId)
    : [...currentSelected, optionId]
}

export function updateLocalEdits(
  localEdits: Answers,
  serverAnswers: Answers,
  questionId: string,
  nextChoice: string[],
): Answers {
  const next = { ...localEdits }
  if (sameChoice(nextChoice, serverAnswers[questionId])) {
    delete next[questionId]
  } else {
    next[questionId] = nextChoice
  }
  return next
}

export function buildSavePayload(questions: readonly Question[], localEdits: Answers): Answers {
  const payload: Answers = {}
  for (const question of questions) {
    if (Object.hasOwn(localEdits, question.id)) {
      payload[question.id] = localEdits[question.id]
    }
  }
  return payload
}

export function hasLocalEdits(questions: readonly Question[], localEdits: Answers) {
  return questions.some((question) => Object.hasOwn(localEdits, question.id))
}

export function dropConfirmedEdits(localEdits: Answers, sentEdits: Answers, savedAnswers: Answers): Answers {
  const remaining: Answers = {}
  for (const [questionId, current] of Object.entries(localEdits)) {
    const sent = Object.hasOwn(sentEdits, questionId) ? sentEdits[questionId] : undefined
    const confirmed = sent !== undefined && sameChoice(current, sent) && sameChoice(sent, savedAnswers[questionId])
    if (!confirmed) {
      remaining[questionId] = current
    }
  }
  return remaining
}

export function confirmSentAnswers(
  questions: readonly Question[],
  baseAnswers: Answers,
  sentEdits: Answers,
  latestAnswers: Answers,
) {
  return questions.every((question) => {
    const expected = Object.hasOwn(sentEdits, question.id)
      ? sentEdits[question.id]
      : (baseAnswers[question.id] ?? [])
    return sameChoice(expected, latestAnswers[question.id])
  })
}

export function reconcileRemoteAttempt(
  questions: readonly Question[],
  baseAnswers: Answers,
  remoteAnswers: Answers,
  localEdits: Answers,
  serverVersion: number,
  source: 'save' | 'submit',
): { nextLocalEdits: Answers; conflict: ConflictSummary } {
  const nextLocalEdits: Answers = {}
  const conflicting: QuestionConflict[] = []
  const remoteUpdated: RemoteUpdate[] = []
  const localPending: number[] = []

  questions.forEach((question, index) => {
    const number = index + 1
    const base = baseAnswers[question.id] ?? []
    const remote = remoteAnswers[question.id] ?? []
    const hasLocal = Object.hasOwn(localEdits, question.id)
    const local = hasLocal ? localEdits[question.id] : base
    const remoteChanged = !sameChoice(base, remote)

    if (hasLocal) {
      if (sameChoice(local, remote)) return
      nextLocalEdits[question.id] = local
      if (remoteChanged) {
        conflicting.push({ questionId: question.id, number, local, remote })
      } else {
        localPending.push(number)
      }
      return
    }

    if (remoteChanged) {
      remoteUpdated.push({ questionId: question.id, number, remote })
    }
  })

  return {
    nextLocalEdits,
    conflict: { source, conflicting, remoteUpdated, localPending, serverVersion },
  }
}

// Saving or discarding local edits must not acknowledge a submit-time conflict.
export function resolveConflictEdits(conflict: ConflictSummary | null, serverVersion?: number): ConflictSummary | null {
  if (conflict?.source !== 'submit') return null
  return {
    ...conflict,
    conflicting: [],
    localPending: [],
    serverVersion: serverVersion ?? conflict.serverVersion,
  }
}

export function mergeConflictSummary(previous: ConflictSummary | null, next: ConflictSummary): ConflictSummary {
  if (previous?.source !== 'submit') return next
  const remoteUpdated = new Map(previous.remoteUpdated.map((item) => [item.questionId, item]))
  for (const item of next.remoteUpdated) remoteUpdated.set(item.questionId, item)
  return {
    ...next,
    source: 'submit',
    remoteUpdated: [...remoteUpdated.values()].sort((a, b) => a.number - b.number),
  }
}

export function updateConflictAfterLocalEdit(
  conflict: ConflictSummary | null,
  questionId: string,
  nextChoice: string[],
): ConflictSummary | null {
  if (!conflict) return null
  const conflicting = conflict.conflicting
    .map((item) => (item.questionId === questionId ? { ...item, local: nextChoice } : item))
    .filter((item) => !sameChoice(item.local, item.remote))
  if (conflicting.length === 0 && conflict.remoteUpdated.length === 0 && conflict.source === 'save') {
    return null
  }
  return { ...conflict, conflicting }
}

export function acceptRemoteForQuestion(
  localEdits: Answers,
  conflict: ConflictSummary,
  questionId: string,
): { nextLocalEdits: Answers; nextConflict: ConflictSummary | null } {
  const nextLocalEdits = { ...localEdits }
  delete nextLocalEdits[questionId]
  const conflicting = conflict.conflicting.filter((item) => item.questionId !== questionId)
  const hasRemaining = conflict.source === 'submit' || conflicting.length > 0
    || conflict.remoteUpdated.length > 0
    || Object.keys(nextLocalEdits).length > 0
  return {
    nextLocalEdits,
    nextConflict: hasRemaining ? { ...conflict, conflicting } : null,
  }
}

export function acceptAllRemoteConflicts(
  localEdits: Answers,
  conflict: ConflictSummary,
): { nextLocalEdits: Answers; nextConflict: ConflictSummary | null } {
  const nextLocalEdits = { ...localEdits }
  for (const item of conflict.conflicting) {
    delete nextLocalEdits[item.questionId]
  }
  const hasPending = Object.keys(nextLocalEdits).length > 0
  const keepSummary = hasPending || conflict.source === 'submit'
  return {
    nextLocalEdits,
    nextConflict: keepSummary ? { ...conflict, conflicting: [] } : null,
  }
}

export function formatChoiceLabel(question: Question | undefined, choice: readonly string[]) {
  if (!choice.length) return '未作答'
  if (!question) return choice.join('、')
  const sorted = [...choice].sort()
  if (sorted.length === 1) {
    const option = question.options.find((item) => item.id === sorted[0])
    return option ? `${option.id.toUpperCase()}（${option.text}）` : sorted[0]
  }
  return sorted.map((id) => id.toUpperCase()).join('、')
}

export function unansweredQuestionNumbers(questions: readonly Question[], answers: Answers): number[] {
  const numbers: number[] = []
  questions.forEach((question, index) => {
    if (!answers[question.id]?.length) {
      numbers.push(index + 1)
    }
  })
  return numbers
}
