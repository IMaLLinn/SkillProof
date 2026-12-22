import {
  buildComparison,
  hasCompleteDimensions,
  roundScore,
  type CompareLimitation,
  type DimensionDiff,
} from './historyUtils'
import { compareDimensionRatios, orderDimensions, selectWeakDimensions } from './reportUtils'
import type { HistoryItem } from '../types/history'
import type { ReportDimension } from '../types/report'

export interface TrendPoint {
  id: string
  score: number
  submittedAt: string
  reportId: string | null
}

export type ScoreComparisonSummary =
  | {
      status: 'comparable'
      roleName: string
      previous: HistoryItem
      latest: HistoryItem
      scoreDelta: number
      dimensions: DimensionDiff[]
      limitations: CompareLimitation[]
      series: TrendPoint[]
    }
  | {
      status: 'incompatible_version'
      roleName: string
      sameRoleCount: number
    }
  | {
      status: 'single_attempt'
      roleName: string
      hasOtherRoles: boolean
    }
  | {
      status: 'unavailable'
      roleName: string
    }

export interface HistorySummary {
  completed: number
  latest: HistoryItem | undefined
  pending: HistoryItem | undefined
  testedRoleCount: number
  recentAttempts: HistoryItem[]
  weakDimensions: ReportDimension[]
  comparison: ScoreComparisonSummary | null
}

export type NextActionKind = 'continue' | 'first_assessment' | 'review_wrongbook' | 'retest'

export interface WrongbookCounts {
  all: number
  review: number
  mastered: number
}

export function summarizeHistory(items: HistoryItem[]): HistorySummary {
  let completed = 0
  let latest: HistoryItem | undefined
  let pending: HistoryItem | undefined
  const submittedRoleIds = new Set<string>()
  const submittedItems: HistoryItem[] = []

  // 历史接口按创建时间倒序。最近成绩按实际提交时间确定。
  for (const item of items) {
    if (item.status === 'in_progress') {
      pending ??= item
      continue
    }
    completed++
    submittedRoleIds.add(item.roleId)
    submittedItems.push(item)
    if (!latest || submissionTime(item) > submissionTime(latest)) latest = item
  }

  const weakDimensions = latest?.dimensions ? computeWeakDimensions(latest.dimensions) : []
  const comparison = latest ? buildLatestComparison(latest, submittedItems, submittedRoleIds.size) : null

  return {
    completed,
    latest,
    pending,
    testedRoleCount: submittedRoleIds.size,
    recentAttempts: items.slice(0, 4),
    weakDimensions,
    comparison,
  }
}

export function resolveNextAction(
  summary: Pick<HistorySummary, 'latest' | 'pending'>,
  wrongCounts: WrongbookCounts | null,
): NextActionKind {
  if (summary.pending) return 'continue'
  if (!summary.latest) return 'first_assessment'
  if (wrongCounts && wrongCounts.review > 0) return 'review_wrongbook'
  return 'retest'
}

export function masteryPercentage(counts: WrongbookCounts): number | null {
  if (counts.all <= 0) return null
  return Math.round((counts.mastered / counts.all) * 100)
}

function computeWeakDimensions(dimensions: ReportDimension[]): ReportDimension[] {
  const ordered = orderDimensions(dimensions)
  const imperfect = ordered
    .filter((item) => item.correct < item.total)
    .sort((a, b) => compareDimensionRatios(a, b))
  return selectWeakDimensions(imperfect, 3)
}

function buildLatestComparison(
  latest: HistoryItem,
  submittedItems: HistoryItem[],
  testedRoleCount: number,
): ScoreComparisonSummary {
  if (latest.score === null || !hasCompleteDimensions(latest)) {
    return { status: 'unavailable', roleName: latest.roleName }
  }

  const sameRoleSubmitted = submittedItems
    .filter((item) => item.roleId === latest.roleId)
    .sort(compareChronologically)

  if (sameRoleSubmitted.length < 2) {
    return {
      status: 'single_attempt',
      roleName: latest.roleName,
      hasOtherRoles: testedRoleCount > 1,
    }
  }

  // 只比较同一岗位、且评分规则与抽题蓝图版本完全一致的已提交记录，不混合跨岗位或不兼容版本。
  const compatibleSeries = sameRoleSubmitted.filter(
    (item): item is HistoryItem & { score: number; submittedAt: string } =>
      item.score !== null
      && item.submittedAt !== null
      && hasCompleteDimensions(item)
      && item.modelVersion === latest.modelVersion
      && item.blueprintVersion === latest.blueprintVersion,
  )

  const latestIndex = compatibleSeries.findIndex((item) => item.id === latest.id)
  if (latestIndex <= 0) {
    const hasVersionMismatch = sameRoleSubmitted.some(
      (item) =>
        item.id !== latest.id
        && (item.modelVersion !== latest.modelVersion || item.blueprintVersion !== latest.blueprintVersion),
    )
    if (hasVersionMismatch) {
      return {
        status: 'incompatible_version',
        roleName: latest.roleName,
        sameRoleCount: sameRoleSubmitted.length,
      }
    }
    return { status: 'unavailable', roleName: latest.roleName }
  }

  const previous = compatibleSeries[latestIndex - 1]
  const compared = buildComparison(previous, latest)
  if (!compared.ok || !compared.comparison.diffAllowed) {
    return {
      status: 'incompatible_version',
      roleName: latest.roleName,
      sameRoleCount: sameRoleSubmitted.length,
    }
  }

  const series: TrendPoint[] = compatibleSeries.slice(Math.max(0, latestIndex - 5), latestIndex + 1).map((item) => ({
    id: item.id,
    score: item.score,
    submittedAt: item.submittedAt,
    reportId: item.reportId,
  }))

  return {
    status: 'comparable',
    roleName: latest.roleName,
    previous,
    latest,
    scoreDelta: roundScore(latest.score - previous.score),
    dimensions: compared.comparison.dimensions,
    limitations: compared.comparison.limitations,
    series,
  }
}

function submissionTime(item: HistoryItem): number {
  const timestamp = Date.parse(item.submittedAt ?? '')
  return Number.isNaN(timestamp) ? -Infinity : timestamp
}

function compareChronologically(a: HistoryItem, b: HistoryItem): number {
  const timeA = submissionTime(a)
  const timeB = submissionTime(b)
  if (timeA !== timeB) return timeA - timeB
  const createdA = Date.parse(a.createdAt)
  const createdB = Date.parse(b.createdAt)
  if (!Number.isNaN(createdA) && !Number.isNaN(createdB) && createdA !== createdB) {
    return createdA - createdB
  }
  return a.id.localeCompare(b.id)
}
