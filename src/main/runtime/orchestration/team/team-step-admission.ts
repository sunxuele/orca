import {
  AGENT_TEAM_DEFAULT_PARALLEL_STEPS,
  AGENT_TEAM_MAX_PARALLEL_STEPS
} from '../../../../shared/repository/repo-agent-team'
import type { TeamPlan } from './team-store'

type TeamStep = TeamPlan['steps'][number]
type TeamWorker = TeamPlan['team']['workers'][number]

/** Missing or legacy values stay at the one-step behavior; persisted schemas validate the range. */
export function teamMemberParallelLimit(member: TeamWorker | undefined): number {
  const configured = member?.maxParallelSteps ?? AGENT_TEAM_DEFAULT_PARALLEL_STEPS
  return Math.min(
    Math.max(Math.trunc(configured), AGENT_TEAM_DEFAULT_PARALLEL_STEPS),
    AGENT_TEAM_MAX_PARALLEL_STEPS
  )
}

/** Read the plan's current statuses on every call, so a failed launch frees its member slot at once. */
export function teamStepCanStart(plan: TeamPlan, step: TeamStep): boolean {
  if (plan.status !== 'active' || step.status !== 'pending') {
    return false
  }
  if (
    !step.dependsOn.every((key) => plan.steps.find((row) => row.key === key)?.status === 'accepted')
  ) {
    return false
  }
  const running = plan.steps.filter(
    (row) => row.memberId === step.memberId && row.status === 'running'
  ).length
  return (
    running < teamMemberParallelLimit(plan.team.workers.find((row) => row.id === step.memberId))
  )
}
