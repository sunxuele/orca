import { AgentStateDot, type AgentDotState } from '@/components/agent/status/AgentStateDot'
import { Badge } from '@/components/ui/badge'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  TeamDashboardPlan,
  TeamDashboardStep
} from '../../../../../shared/orchestration/team-dashboard-plans'

const STEP_DOT_STATES: Readonly<Record<TeamDashboardStep['status'], AgentDotState>> = {
  pending: 'idle',
  running: 'working',
  awaitingReview: 'waiting',
  accepted: 'done',
  failed: 'failed'
}

const PLAN_DOT_STATES: Readonly<Record<TeamDashboardPlan['status'], AgentDotState>> = {
  active: 'working',
  completed: 'done',
  cancelled: 'idle'
}

export function teamTaskPlanStatusLabel(status: TeamDashboardPlan['status'], t: Translate): string {
  switch (status) {
    case 'active':
      return t('dashboardPopout.teamTasks.status.active', 'In progress')
    case 'completed':
      return t('dashboardPopout.teamTasks.status.completed', 'Completed')
    case 'cancelled':
      return t('dashboardPopout.teamTasks.status.cancelled', 'Cancelled')
  }
}

export function teamTaskStepStatusLabel(status: TeamDashboardStep['status'], t: Translate): string {
  switch (status) {
    case 'pending':
      return t('dashboardPopout.teamTasks.stepStatus.pending', 'Pending')
    case 'running':
      return t('dashboardPopout.teamTasks.stepStatus.running', 'Running')
    case 'awaitingReview':
      return t('dashboardPopout.teamTasks.stepStatus.awaitingReview', 'Awaiting review')
    case 'accepted':
      return t('dashboardPopout.teamTasks.stepStatus.accepted', 'Accepted')
    case 'failed':
      return t('dashboardPopout.teamTasks.stepStatus.failed', 'Failed')
  }
}

export function TeamTaskPlanStatusBadge({
  status
}: {
  status: TeamDashboardPlan['status']
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Badge variant="outline">
      <AgentStateDot state={PLAN_DOT_STATES[status]} size="sm" title={null} />
      {teamTaskPlanStatusLabel(status, t)}
    </Badge>
  )
}

export function TeamTaskStepStatusBadge({
  status
}: {
  status: TeamDashboardStep['status']
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Badge variant="outline">
      <AgentStateDot state={STEP_DOT_STATES[status]} size="sm" title={null} />
      {teamTaskStepStatusLabel(status, t)}
    </Badge>
  )
}
