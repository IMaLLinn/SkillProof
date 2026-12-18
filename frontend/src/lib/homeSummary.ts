import type { HistoryItem } from '../types/history'

export function summarizeHistory(items: HistoryItem[]) {
  let completed = 0
  let latest: HistoryItem | undefined
  let pending: HistoryItem | undefined

  // 历史接口按创建时间倒序。最近成绩按实际提交时间确定。
  for (const item of items) {
    if (item.status === 'in_progress') {
      pending ??= item
      continue
    }
    completed++
    if (!latest || submissionTime(item) > submissionTime(latest)) latest = item
  }

  return { completed, latest, pending }
}

function submissionTime(item: HistoryItem) {
  const timestamp = Date.parse(item.submittedAt ?? '')
  return Number.isNaN(timestamp) ? -Infinity : timestamp
}
