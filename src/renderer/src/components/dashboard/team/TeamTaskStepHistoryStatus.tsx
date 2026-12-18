import { AgentStateDot } from '@/components/agent/status/AgentStateDot'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import {
  TEAM_DASHBOARD_STEP_STATUSES,
  type TeamDashboardStep,
  type TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTaskStepStatusBadge } from './TeamTaskStatusBadge'

export type HistoryEntryStatus =
  | { kind: 'step'; status: TeamDashboardStep['status'] }
  | { kind: 'derived'; status: 'reworked' | 'superseded' }
  | { kind: 'raw'; status: string }

function knownStepStatus(status: string): TeamDashboardStep['status'] | null {
  return TEAM_DASHBOARD_STEP_STATUSES.find((candidate) => candidate === status) ?? null
}

/** 归档轮按审核结论或已结束语义展示，不沿用待审核/执行中的旧状态。 */
export function historyEntryStatus(
  entry: TeamStepHistoryEntry,
  isCurrent: boolean
): HistoryEntryStatus {
  if (entry.review?.decision === 'rework') {
    return { kind: 'derived', status: 'reworked' }
  }
  if (entry.review?.decision === 'accept') {
    return { kind: 'step', status: 'accepted' }
  }
  const status = knownStepStatus(entry.status)
  if (!status) {
    return { kind: 'raw', status: entry.status }
  }
  if (!isCurrent && (status === 'pending' || status === 'running' || status === 'awaitingReview')) {
    return { kind: 'derived', status: 'superseded' }
  }
  return { kind: 'step', status }
}

export function TeamTaskStepHistoryStatusBadge({
  status
}: {
  status: HistoryEntryStatus
}): React.JSX.Element {
  const t = useTranslate()
  if (status.kind === 'step') {
    return <TeamTaskStepStatusBadge status={status.status} />
  }
  if (status.kind === 'raw') {
    return <Badge variant="outline">{status.status}</Badge>
  }
  return (
    <Badge variant="outline">
      <AgentStateDot state="idle" size="sm" title={null} />
      {status.status === 'reworked'
        ? t('dashboardPopout.teamTasks.history.statusReworked', 'Returned')
        : t('dashboardPopout.teamTasks.history.statusSuperseded', 'Superseded')}
    </Badge>
  )
}
