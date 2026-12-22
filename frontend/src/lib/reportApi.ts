import { apiRequest } from '../api'
import type { Report } from '../types/report'
import { withBasePath } from './basePath'
import { compareDimensionRatios } from './reportUtils'

/**
 * 默认请求当前部署路径下的同源报告接口。VITE_API_BASE 可为报告接口指定独立地址。
 */
const rawBase: unknown = import.meta.env.VITE_API_BASE
const API_BASE = typeof rawBase === 'string' ? rawBase.replace(/\/+$/, '') : ''

function reportApiUrl(path: string): string {
  return API_BASE ? `${API_BASE}${path}` : withBasePath(path)
}

export type ReportErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'notFound'
  | 'conflict'
  | 'server'
  | 'network'

export interface ReportLoadError {
  kind: ReportErrorKind
  status: number | null
  message: string
}

export type ReportLoadResult =
  | { ok: true; report: Report }
  | { ok: false; error: ReportLoadError }

const DEFAULT_MESSAGE: Record<ReportErrorKind, string> = {
  unauthorized: '登录状态已失效，请重新登录后再查看测评报告。',
  forbidden: '当前账号无权查看这份测评报告。',
  notFound: '没有找到这份测评报告，可能已被删除，或不属于当前账号。',
  conflict: '这次测评尚未提交，暂时没有可查看的结果。',
  server: '报告加载失败，请稍后重试。',
  network: '网络连接失败，请检查网络后重试。',
}

/** 契约约定错误体为 {detail: string | {message: string}}，取不到时回落到默认文案。 */
function readDetail(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null
  const detail = (payload as { detail?: unknown }).detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (typeof detail === 'object' && detail !== null) {
    const message = (detail as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  return null
}

function toError(kind: ReportErrorKind, status: number | null, detail: string | null): ReportLoadError {
  return { kind, status, message: detail ?? DEFAULT_MESSAGE[kind] }
}

/** 契约第 6 节规定报告恰好包含六个固定维度，缺项时图表会静默少画一条轴，因此在此拦下。 */
const REQUIRED_DIMENSIONS = ['programming', 'algorithms', 'database', 'network', 'os', 'software']

function isScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isDimension(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  if (typeof item.id !== 'string' || !item.id.trim()) return false
  if (typeof item.name !== 'string' || !item.name.trim()) return false
  if (!isScore(item.score)) return false
  if (!isCount(item.correct) || !isCount(item.total) || item.total === 0) return false
  // 答对数不能超过该维度题数，避免「答对 5 / 3 题」这类矛盾数据进入页面。
  if (typeof item.correct === 'number' && typeof item.total === 'number' && item.correct > item.total) {
    return false
  }
  return true
}

/**
 * 校验报告响应。
 * 只接受 T07 报告快照的完整必填字段。字段缺失、维度不全或前后数据矛盾时，
 * 整份报告按格式错误处理，不用残缺数据渲染图表。
 */
function isReport(value: unknown): value is Report {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>

  if (typeof candidate.id !== 'string' || !candidate.id.trim()) return false
  if (typeof candidate.roleId !== 'string' || !candidate.roleId.trim()) return false
  if (typeof candidate.roleName !== 'string' || !candidate.roleName.trim()) return false
  if (typeof candidate.createdAt !== 'string' || !candidate.createdAt.trim()) return false
  if (typeof candidate.submittedAt !== 'string' || !candidate.submittedAt.trim()) return false
  if (typeof candidate.modelVersion !== 'string' || !candidate.modelVersion.trim()) return false
  if (!isScore(candidate.score)) return false
  if (!isCount(candidate.correctCount) || !isCount(candidate.questionCount)) return false
  if (candidate.questionCount === 0 || candidate.correctCount > candidate.questionCount) return false

  const { dimensions } = candidate
  if (!Array.isArray(dimensions) || dimensions.length !== REQUIRED_DIMENSIONS.length) return false
  if (!dimensions.every(isDimension)) return false

  const ids = dimensions.map((item) => (item as { id: string }).id)
  if (new Set(ids).size !== ids.length) return false
  if (!REQUIRED_DIMENSIONS.every((id) => ids.includes(id))) return false

  const dimensionTotal = dimensions.reduce(
    (sum, item) => sum + (item as { total: number }).total,
    0,
  )
  const dimensionCorrect = dimensions.reduce(
    (sum, item) => sum + (item as { correct: number }).correct,
    0,
  )
  if (dimensionTotal !== candidate.questionCount || dimensionCorrect !== candidate.correctCount) {
    return false
  }

  const { weakDimensions } = candidate
  if (!Array.isArray(weakDimensions) || !weakDimensions.every(isDimension)) return false
  const weakIds = weakDimensions.map((item) => (item as { id: string }).id)
  if (new Set(weakIds).size !== weakIds.length) return false

  const expectedWeakIds = dimensions
    .filter((item) => (item as { score: number }).score < 100)
    .map((item) => (item as { id: string }).id)
  if (weakIds.length !== expectedWeakIds.length) return false
  if (!expectedWeakIds.every((id) => weakIds.includes(id))) return false

  const valuesMatch = weakDimensions.every((weakItem) => {
    const weak = weakItem as { id: string; score: number; correct: number; total: number }
    const source = dimensions.find((item) => (item as { id: string }).id === weak.id) as
      | { score: number; correct: number; total: number }
      | undefined
    return (
      source !== undefined &&
      source.score === weak.score &&
      source.correct === weak.correct &&
      source.total === weak.total
    )
  })
  if (!valuesMatch) return false

  return weakDimensions.every((item, index) => {
    if (index === 0) return true
    const previous = weakDimensions[index - 1] as {
      id: string
      correct: number
      total: number
    }
    const current = item as { id: string; correct: number; total: number }
    const ratioOrder = compareDimensionRatios(previous, current)
    if (ratioOrder < 0) return true
    if (ratioOrder > 0) return false
    return REQUIRED_DIMENSIONS.indexOf(previous.id) < REQUIRED_DIMENSIONS.indexOf(current.id)
  })
}

/**
 * 读取本人已提交测评的报告。
 * 只接受服务端返回的分数，不在前端做任何评分或推断。
 */
export async function fetchReport(
  attemptId: string,
  signal?: AbortSignal,
): Promise<ReportLoadResult> {
  const url = reportApiUrl(`/api/reports/${encodeURIComponent(attemptId)}`)

  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal,
    })
  } catch (error) {
    // 组件卸载或切换报告时的主动取消，交给调用方忽略。
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: toError('network', null, null) }
  }

  // 非 JSON 响应（例如网关错误页）按空处理，由状态码决定提示文案。
  const payload: unknown = await response.json().catch(() => null)

  if (response.status === 401) {
    return { ok: false, error: toError('unauthorized', 401, readDetail(payload)) }
  }
  if (response.status === 403) {
    return { ok: false, error: toError('forbidden', 403, readDetail(payload)) }
  }
  if (response.status === 404) {
    return { ok: false, error: toError('notFound', 404, readDetail(payload)) }
  }
  if (response.status === 409) {
    return { ok: false, error: toError('conflict', 409, readDetail(payload)) }
  }
  if (!response.ok) {
    return { ok: false, error: toError('server', response.status, readDetail(payload)) }
  }
  if (!isReport(payload)) {
    return { ok: false, error: toError('server', response.status, '报告数据格式不正确，请稍后重试。') }
  }

  return { ok: true, report: payload }
}

export interface Recommendation {
  id: string
  name: string
  description: string
  resources: {
    topicId: string
    topic: string
    title: string
    summary: string
    source: string
    url: string
    questionNumbers?: number[]
    practice?: LearningQuestion
  }[]
}

function hasTextFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && fields.every((field) => {
    const entry = (value as Record<string, unknown>)[field]
    return typeof entry === 'string' && entry.trim().length > 0
  })
}

function isRecommendation(value: unknown): value is Recommendation {
  return hasTextFields(value, ['id', 'name', 'description']) &&
    Array.isArray(value.resources) &&
    value.resources.every((resource) =>
      hasTextFields(resource, ['topicId', 'topic', 'title', 'summary', 'source', 'url']) &&
      typeof resource.url === 'string' && resource.url.startsWith('https://') &&
      (resource.questionNumbers === undefined || (Array.isArray(resource.questionNumbers) &&
        resource.questionNumbers.every(Number.isInteger))) &&
      (resource.practice === undefined || (
        hasTextFields(resource.practice, ['id', 'stem']) && Number.isInteger(resource.practice.version) &&
        Array.isArray(resource.practice.options) && resource.practice.options.length > 0 &&
        resource.practice.options.every(o => hasTextFields(o, ['id', 'text']))
      ))
    )
}

export interface RecommendationsResponse {
  items: Recommendation[]
  allCorrect: boolean
  wrongCount: number | null
  matchedWrongCount: number | null
  unmatchedQuestionNumbers: number[]
}

function isQuestionNumberList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1)
}

export async function fetchRecommendations(
  attemptId: string,
  signal: AbortSignal,
): Promise<RecommendationsResponse> {
  const url = reportApiUrl(`/api/reports/${encodeURIComponent(attemptId)}/recommendations`)
  const response = await fetch(url, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!response.ok) throw new Error('Could not load learning recommendations')
  const payload: unknown = await response.json()
  if (typeof payload === 'object' && payload !== null && 'items' in payload &&
      Array.isArray(payload.items) && payload.items.every(isRecommendation)) {
    const record = payload as Record<string, unknown>
    let wrongCount: number | null = null
    if ('wrongCount' in record && record.wrongCount !== undefined) {
      if (!isCount(record.wrongCount)) throw new Error('Invalid learning recommendations')
      wrongCount = record.wrongCount
    }
    let matchedWrongCount: number | null = null
    if ('matchedWrongCount' in record && record.matchedWrongCount !== undefined) {
      if (!isCount(record.matchedWrongCount)) throw new Error('Invalid learning recommendations')
      if (wrongCount !== null && record.matchedWrongCount > wrongCount) {
        throw new Error('Invalid learning recommendations')
      }
      matchedWrongCount = record.matchedWrongCount
    }
    let unmatchedQuestionNumbers: number[] = []
    if ('unmatchedQuestionNumbers' in record && record.unmatchedQuestionNumbers !== undefined) {
      if (!isQuestionNumberList(record.unmatchedQuestionNumbers)) {
        throw new Error('Invalid learning recommendations')
      }
      if (wrongCount !== null && record.unmatchedQuestionNumbers.length > wrongCount) {
        throw new Error('Invalid learning recommendations')
      }
      if (
        wrongCount !== null &&
        matchedWrongCount !== null &&
        matchedWrongCount + record.unmatchedQuestionNumbers.length !== wrongCount
      ) {
        throw new Error('Invalid learning recommendations')
      }
      unmatchedQuestionNumbers = record.unmatchedQuestionNumbers
    }
    return {
      items: payload.items,
      allCorrect: wrongCount === 0,
      wrongCount,
      matchedWrongCount,
      unmatchedQuestionNumbers,
    }
  }
  throw new Error('Invalid learning recommendations')
}

export type LearningQuestion = {
  id: string
  version: number
  stem: string
  options: { id: string; text: string }[]
}

export function checkLearningAnswer(attemptId: string, question: LearningQuestion, selected: string) {
  return apiRequest<{ isCorrect: boolean; correct: string[]; explanation: string }>(
    `/reports/${encodeURIComponent(attemptId)}/recommendations/practice`, {
      method: 'POST', authenticated: true,
      body: JSON.stringify({ questionId: question.id, version: question.version, selected }),
    })
}
