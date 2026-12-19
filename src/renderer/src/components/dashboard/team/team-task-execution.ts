import type {
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'

export type TeamStepHistoryRoundKind = 'rework' | 'rerun'

export type TeamStepHistoryRound = {
  entry: TeamStepHistoryEntry
  executionNumber: number
  kind: TeamStepHistoryRoundKind | null
}

export type TeamStepHistorySplit = {
  rounds: TeamStepHistoryRound[]
  scheduled: TeamStepHistoryEntry[]
}

const RERUN_PRECEDING_STATUSES = ['accepted', 'failed', 'pending', 'running'] as const

/** 旧接口缺少 executionNumber 时沿用 attempt，避免把真实历史误判为未执行。 */
export function teamStepExecutionNumber(step: TeamDashboardStep): number | null {
  return step.executionNumber === undefined ? step.attempt : step.executionNumber
}

function kindAfter(previous: TeamStepHistoryEntry): TeamStepHistoryRoundKind | null {
  if (previous.review) {
    return previous.review.decision === 'rework' ? 'rework' : 'rerun'
  }
  if (previous.status === 'awaitingReview') {
    return null
  }
  return RERUN_PRECEDING_STATUSES.some((status) => status === previous.status) ? 'rerun' : null
}

/** 实际执行与未派发调度变化分开；未执行行不参与轮次、返工和重跑统计。 */
export function splitTeamStepHistory(
  entries: readonly TeamStepHistoryEntry[],
  step: TeamDashboardStep
): TeamStepHistorySplit {
  const rounds: TeamStepHistoryRound[] = []
  const scheduled: TeamStepHistoryEntry[] = []
  let previous: TeamStepHistoryEntry | null = null
  for (const entry of entries) {
    if (entry.executionNumber === null) {
      if (!(step.executionNumber === null && entry.taskId === step.taskId)) {
        scheduled.push(entry)
      }
      continue
    }
    rounds.push({
      entry,
      executionNumber: rounds.length + 1,
      kind: previous ? kindAfter(previous) : null
    })
    previous = entry
  }
  return { rounds, scheduled }
}
