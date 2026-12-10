import {
  AGENT_TEAM_DEFAULT_PARALLEL_STEPS,
  AGENT_TEAM_MAX_PARALLEL_STEPS
} from '../../../../shared/repository/repo-agent-team'
import type { TeamPlan } from './team-plan-types'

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

/**
 * Every open plan of one coordinator session shares each member's limit; other sessions never count.
 * A cancelled plan's worker still occupies its slot until reconciliation proves the dispatch settled.
 */
export function teamStepCanStart(
  plans: readonly TeamPlan[],
  plan: TeamPlan,
  step: TeamStep
): boolean {
  if (plan.status !== 'active' || step.status !== 'pending') {
    return false
  }
  if (
    !step.dependsOn.every((key) => plan.steps.find((row) => row.key === key)?.status === 'accepted')
  ) {
    return false
  }
  const running = plans
    .filter((row) => row.status !== 'completed' && row.sessionId === plan.sessionId)
    .flatMap((row) => row.steps)
    .filter((row) => row.memberId === step.memberId && row.status === 'running').length
  return (
    running < teamMemberParallelLimit(plan.team.workers.find((row) => row.id === step.memberId))
  )
}
