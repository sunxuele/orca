import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import { resolveStructuredWorkerIdentity } from '../terminal-authority/structured-sessions/structured-worker-authority'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { DispatchStatus } from '../db/orchestration-records'
import { readTeamPlans, type TeamPlan } from './team-store'
import { latestDispatch, sourceDispatchForStep, stepTaskIds } from './team-reuse-dispatch'
import { assertTeamReuseTarget, type TeamReuseTarget } from './team-reuse-target'

/** The explicit source relation a caller may name when continuing a conversation. */
export type TeamReuseRequest = {
  execution?: 'auto' | 'fresh' | 'reuse'
  reusePlanId?: string
  reuseStepKey?: string
  reuseDispatchId?: string
}

const SETTLED: readonly DispatchStatus[] = ['completed', 'failed', 'circuit_broken']

/** Reject ambiguous or half-specified targets before a plan is created or an attempt is reset. */
export function validateTeamReuseRequest(
  request: TeamReuseRequest,
  options: { samePlanStep?: boolean } = {}
) {
  const hasPlan = request.reusePlanId !== undefined
  const hasStep = request.reuseStepKey !== undefined
  // A new plan may predeclare a dependency with only reuseStepKey; reusePlanId then means "this plan".
  if (hasPlan !== hasStep && !(options.samePlanStep && hasStep)) {
    throw new Error('Specify reusePlanId and reuseStepKey together')
  }
  const hasTarget = hasPlan || hasStep || request.reuseDispatchId !== undefined
  if (request.execution !== 'reuse' && hasTarget) {
    throw new Error('Specify a reuse target only with execution: reuse')
  }
  if (request.execution === 'reuse' && !hasTarget) {
    throw new Error(
      'Choose a conversation to reuse: set reusePlanId and reuseStepKey, or reuseDispatchId for this step'
    )
  }
}

/**
 * A new plan predeclares reuse by graph relation. A same-plan dependency has no dispatch yet, so only
 * its relation is checked here and the attempt is pinned when that dependency is accepted. An earlier
 * completed plan is already resolvable and is pinned now.
 */
export function resolveNewPlanStepReuse(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number]
): TeamReuseTarget | null {
  if (step.execution !== 'reuse') {
    return null
  }
  if (step.reusePlanId) {
    if (!step.reuseStepKey) {
      throw new Error('Specify reusePlanId and reuseStepKey together')
    }
    return resolveExplicitTeamReuse(db, plan, step, step)
  }
  if (!step.reuseStepKey) {
    throw new Error(
      'A new plan can only continue a conversation from reuseStepKey, or an earlier plan with reusePlanId and reuseStepKey'
    )
  }
  if (step.reuseDispatchId) {
    throw new Error(
      'Leave reuseDispatchId unset to reuse a dependency in this plan; Orca pins the attempt when that dependency is accepted'
    )
  }
  requireSamePlanReuseDependency(plan, step, step.reuseStepKey)
  return null
}

/** Persist the exact source relation and attempt so later scheduling validates the same target. */
export function pinTeamReuseStep(step: TeamPlan['steps'][number], target: TeamReuseTarget) {
  step.reusePlanId = target.plan.id
  step.reuseStepKey = target.step.key
  step.reuseDispatchId = target.dispatch.id
}

/** Validate and pin a review/rerun target before its attempt is reset. */
export function resolveTeamReuseSelection(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  request: TeamReuseRequest
): TeamReuseTarget {
  validateTeamReuseRequest(request)
  return resolveExplicitTeamReuse(db, plan, step, request)
}

/** Revalidate a stored explicit target; a bare legacy dispatch id may infer a same-plan relation. */
export function resolveStoredTeamReuse(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number]
): TeamReuseTarget {
  return resolveExplicitTeamReuse(db, plan, step, {
    execution: 'reuse',
    ...(step.reusePlanId ? { reusePlanId: step.reusePlanId } : {}),
    ...(step.reuseStepKey ? { reuseStepKey: step.reuseStepKey } : {}),
    ...(step.reuseDispatchId ? { reuseDispatchId: step.reuseDispatchId } : {})
  })
}

/**
 * The rerun/rework default: the step's own latest settled conversation if it is still addressable.
 * A lost, busy, or superseded conversation falls back to a fresh launch instead of failing the step.
 */
export function resolveImplicitTeamReuse(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number]
): TeamReuseTarget | null {
  const dispatch = latestDispatch(db, stepTaskIds(step), SETTLED)
  if (!dispatch) {
    return null
  }
  const target = { plan, step, dispatch }
  try {
    assertTeamReuseTarget(db, plan, step, target, { allowFailed: true })
    return target
  } catch {
    return null
  }
}

function resolveExplicitTeamReuse(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  request: TeamReuseRequest
): TeamReuseTarget {
  const source = request.reusePlanId
    ? findSourcePlan(db, plan, request.reusePlanId)
    : request.reuseStepKey
      ? { plan }
      : sourceFromDispatch(db, plan, step, request.reuseDispatchId)
  const sourceStep = request.reuseStepKey
    ? source.plan.steps.find((row) => row.key === request.reuseStepKey)
    : source.step
  if (!sourceStep) {
    throw new Error(`The source plan has no step ${JSON.stringify(request.reuseStepKey)}`)
  }
  requireSourceAuthority({ plan, step, sourcePlan: source.plan, sourceStep })
  requireMatchingMember({ plan, step, sourcePlan: source.plan, sourceStep })
  const dispatch = request.reuseDispatchId
    ? sourceDispatchForStep(db, sourceStep, request.reuseDispatchId)
    : latestDispatch(
        db,
        stepTaskIds(sourceStep),
        source.plan.id === plan.id && sourceStep.key === step.key ? SETTLED : ['completed']
      )
  if (!dispatch) {
    throw new Error('The source step has no completed conversation to continue')
  }
  const target = { plan: source.plan, step: sourceStep, dispatch }
  // A legacy terminal dispatch has no structured identity to inspect here; launch revalidates it.
  if (dispatch.assignee_handle && resolveStructuredWorkerIdentity(dispatch.assignee_handle, db)) {
    assertTeamReuseTarget(db, plan, step, target, {
      allowFailed: source.plan.id === plan.id && sourceStep.key === step.key
    })
  }
  return target
}

function findSourcePlan(
  db: OrchestrationDb,
  plan: TeamPlan,
  planId: string
): { plan: TeamPlan; step?: TeamPlan['steps'][number] } {
  if (planId === plan.id) {
    return { plan }
  }
  const source = readTeamPlans(db).find((row) => row.id === planId)
  if (!source) {
    throw new Error(`The source plan ${planId} does not exist`)
  }
  return { plan: source }
}

function sourceFromDispatch(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  dispatchId: string | undefined
) {
  if (!dispatchId) {
    throw new Error(
      'Choose a conversation to reuse: set reusePlanId and reuseStepKey, or reuseDispatchId for this step'
    )
  }
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!dispatch) {
    throw new Error('The selected worker dispatch does not exist')
  }
  const source = readTeamPlans(db).find((row) =>
    row.steps.some(
      (row) =>
        row.taskId === dispatch.task_id ||
        row.history.some((attempt) => attempt.taskId === dispatch.task_id)
    )
  )
  const sourceStep = source?.steps.find(
    (row) =>
      row.taskId === dispatch.task_id ||
      row.history.some((attempt) => attempt.taskId === dispatch.task_id)
  )
  if (!source || !sourceStep) {
    throw new Error('The selected dispatch does not belong to a team step')
  }
  if (source.id !== plan.id) {
    throw new Error(
      'Continuing a conversation from another plan requires reusePlanId and reuseStepKey'
    )
  }
  if (sourceStep.key !== step.key) {
    requireAcceptedReachableDependency(plan, step, sourceStep.key)
  }
  return { plan: source, step: sourceStep }
}

function requireSourceAuthority(input: {
  plan: TeamPlan
  step: TeamPlan['steps'][number]
  sourcePlan: TeamPlan
  sourceStep: TeamPlan['steps'][number]
}) {
  const { plan, step, sourcePlan, sourceStep } = input
  if (sourcePlan.sessionId !== plan.sessionId) {
    throw new Error('The source plan belongs to a different coordinator session')
  }
  if (sourcePlan.workspaceId !== plan.workspaceId) {
    throw new Error('The source plan belongs to a different workspace')
  }
  if (sourcePlan.id === plan.id) {
    if (sourceStep.key !== step.key) {
      requireAcceptedReachableDependency(plan, step, sourceStep.key)
    }
    return
  }
  if (sourcePlan.status !== 'completed') {
    throw new Error('The source plan must be completed before another plan continues its work')
  }
  if (sourceStep.status !== 'accepted') {
    throw new Error('The source step must be accepted before another plan continues its work')
  }
}

function requireMatchingMember(input: {
  plan: TeamPlan
  step: TeamPlan['steps'][number]
  sourcePlan: TeamPlan
  sourceStep: TeamPlan['steps'][number]
}) {
  const { plan, step, sourcePlan, sourceStep } = input
  if (sourceStep.memberId !== step.memberId) {
    throw new Error('The source conversation belongs to a different team member')
  }
  const sourceMember = findWorker(sourcePlan.team, sourceStep.memberId)
  const member = findWorker(plan.team, step.memberId)
  if (!sourceMember || !member) {
    throw new Error('The source step has no configured team member')
  }
  if (
    sourceMember.agent !== member.agent ||
    sourceMember.model !== member.model ||
    sourceMember.effort !== member.effort
  ) {
    throw new Error('The source step uses a different agent, model or thinking effort')
  }
}

/** A same-plan predeclaration must be a reachable dependency on the same member, never itself. */
function requireSamePlanReuseDependency(
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  sourceKey: string
) {
  if (sourceKey === step.key) {
    throw new Error('A step cannot reuse its own conversation')
  }
  const source = plan.steps.find((row) => row.key === sourceKey)
  if (!source) {
    throw new Error(`The source plan has no step ${JSON.stringify(sourceKey)}`)
  }
  if (source.memberId !== step.memberId) {
    throw new Error('The source conversation belongs to a different team member')
  }
  if (!reachableDependencies(plan, step).has(sourceKey)) {
    throw new Error('The reuse source must be a dependency of this step')
  }
}

function requireAcceptedReachableDependency(
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  sourceKey: string
) {
  if (!reachableDependencies(plan, step).has(sourceKey)) {
    throw new Error('The reuse source must be a dependency of this step')
  }
  const source = plan.steps.find((row) => row.key === sourceKey)
  if (source?.status !== 'accepted') {
    throw new Error('The reuse source dependency must be accepted first')
  }
}

function reachableDependencies(plan: TeamPlan, step: TeamPlan['steps'][number]) {
  const seen = new Set<string>()
  const pending = [...step.dependsOn]
  while (pending.length) {
    const key = pending.pop()!
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    const dependency = plan.steps.find((row) => row.key === key)
    if (dependency) {
      pending.push(...dependency.dependsOn)
    }
  }
  return seen
}

function findWorker(team: RepoAgentTeam, memberId: string) {
  return team.workers.find((row) => row.id === memberId)
}
