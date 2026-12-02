import { ApiError, apiRequest } from '../api'
import type { Question } from '../pages/assessment/types'

export type ReviewQuestion = Question & {
  selected: string[]
  correct: string[]
  isCorrect: boolean
  explanation: string | null
}

type AttemptReview = { id: string; questions: ReviewQuestion[] }

function isOptionIdList(value: unknown) {
  return Array.isArray(value) && value.every((id) => typeof id === 'string')
}

function isReviewQuestion(question: ReviewQuestion) {
  return typeof question?.id === 'string'
    && typeof question.stem === 'string'
    && ['single', 'multiple'].includes(question.type)
    && Array.isArray(question.options)
    && question.options.every((option) => typeof option?.id === 'string' && typeof option.text === 'string')
    && isOptionIdList(question.selected)
    && isOptionIdList(question.correct)
    && typeof question.isCorrect === 'boolean'
    && (question.explanation === null || typeof question.explanation === 'string')
}

export async function fetchAttemptReview(attemptId: string, signal?: AbortSignal) {
  const review = await apiRequest<AttemptReview>(`/attempts/${encodeURIComponent(attemptId)}/review`, {
    authenticated: true,
    signal,
  })
  if (review.id !== attemptId || !Array.isArray(review.questions) || !review.questions.every(isReviewQuestion)) {
    throw new ApiError(200, '服务器返回的作答明细格式不正确，请重试')
  }
  return review
}

export function selectReviewQuestions(questions: ReviewQuestion[], onlyWrong: boolean) {
  return questions
    .map((question, index) => ({ question, number: index + 1 }))
    .filter(({ question }) => !onlyWrong || !question.isCorrect)
}
