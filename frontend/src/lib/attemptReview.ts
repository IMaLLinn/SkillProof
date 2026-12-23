import { ApiError, apiRequest } from '../api'
import type { Question } from '../pages/assessment/types'

export type ReviewQuestion = Question & {
  selected: string[]
  correct: string[]
  isCorrect: boolean
  isUncertain: boolean
  explanation: string | null
}

export type ReviewFilter =
  | 'all'
  | 'wrong'
  | 'uncertain'
  | 'uncertain_correct'
  | 'uncertain_wrong'
  | 'plain_wrong'

export type ReviewCategory =
  | 'uncertain_correct'
  | 'uncertain_wrong'
  | 'plain_wrong'
  | 'correct'

type RawReviewQuestion = Omit<ReviewQuestion, 'isUncertain'> & { isUncertain?: unknown }
type AttemptReview = { id: string; questions: RawReviewQuestion[] }

function isOptionIdList(value: unknown) {
  return Array.isArray(value) && value.every((id) => typeof id === 'string')
}

function isReviewQuestion(question: RawReviewQuestion) {
  return typeof question?.id === 'string'
    && typeof question.stem === 'string'
    && ['single', 'multiple'].includes(question.type)
    && Array.isArray(question.options)
    && question.options.every((option) => typeof option?.id === 'string' && typeof option.text === 'string')
    && isOptionIdList(question.selected)
    && isOptionIdList(question.correct)
    && typeof question.isCorrect === 'boolean'
    && (question.isUncertain === undefined || typeof question.isUncertain === 'boolean')
    && (question.explanation === null || typeof question.explanation === 'string')
}

export function classifyReviewQuestion(question: Pick<ReviewQuestion, 'isCorrect' | 'isUncertain'>): ReviewCategory {
  if (question.isUncertain && question.isCorrect) return 'uncertain_correct'
  if (question.isUncertain && !question.isCorrect) return 'uncertain_wrong'
  if (!question.isCorrect) return 'plain_wrong'
  return 'correct'
}

export async function fetchAttemptReview(attemptId: string, signal?: AbortSignal) {
  const review = await apiRequest<AttemptReview>(`/attempts/${encodeURIComponent(attemptId)}/review`, {
    authenticated: true,
    signal,
  })
  if (review.id !== attemptId || !Array.isArray(review.questions) || !review.questions.every(isReviewQuestion)) {
    throw new ApiError(200, '服务器返回的作答明细格式不正确，请重试')
  }
  return {
    id: review.id,
    questions: review.questions.map((question) => ({
      ...question,
      isUncertain: Boolean(question.isUncertain),
    })),
  }
}

export function selectReviewQuestions(questions: ReviewQuestion[], filter: ReviewFilter | boolean) {
  const normalized: ReviewFilter = typeof filter === 'boolean' ? (filter ? 'wrong' : 'all') : filter
  return questions
    .map((question, index) => ({ question, number: index + 1 }))
    .filter(({ question }) => {
      if (normalized === 'all') return true
      if (normalized === 'wrong') return !question.isCorrect
      if (normalized === 'uncertain') return question.isUncertain
      return classifyReviewQuestion(question) === normalized
    })
}
