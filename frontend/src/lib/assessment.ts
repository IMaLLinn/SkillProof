import type { Attempt } from '../pages/assessment/types'

export function resumeIndex({ questions, answers }: Attempt) {
  const first = questions.findIndex((item) => !answers[item.id]?.length)
  return first < 0 ? Math.max(0, questions.length - 1) : first
}

export function readMarks(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : []
  } catch {
    return []
  }
}
