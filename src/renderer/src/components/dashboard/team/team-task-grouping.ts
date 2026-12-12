import type {
  TeamDashboardPlan,
  TeamDashboardStep
} from '../../../../../shared/orchestration/team-dashboard-plans'

/** Structural subset of DashboardWorkspace used to label a coordinator group. */
export type TeamBoardWorkspaceInfo = {
  worktreeId: string
  repoId: string
  repoName: string
  worktreeName: string
}

export type TeamCoordinatorGroup = {
  coordinatorSessionId: string
  plans: TeamDashboardPlan[]
  totalPlans: number
  activePlans: number
  completedPlans: number
  cancelledPlans: number
  latestUpdatedAt: string
  workspaceId: string
  repoId: string
  workspace: TeamBoardWorkspaceInfo | undefined
}

export type TeamStepFlowNode = {
  step: TeamDashboardStep
  validDependsOn: string[]
}

export type TeamStepFlowLayer = {
  stageIndex: number
  steps: TeamStepFlowNode[]
}

function timestamp(value: string): number {
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

function coordinatorSessionId(plan: TeamDashboardPlan): string {
  return plan.coordinator.sessionId || plan.sessionId
}

/** Aggregate plans by their coordinator, newest/most-active first. */
export function groupTeamPlansByCoordinator(
  plans: readonly TeamDashboardPlan[],
  workspaceById: ReadonlyMap<string, TeamBoardWorkspaceInfo>
): TeamCoordinatorGroup[] {
  const byCoordinator = new Map<string, TeamDashboardPlan[]>()
  for (const plan of plans) {
    const sessionId = coordinatorSessionId(plan)
    const existing = byCoordinator.get(sessionId)
    if (existing) {
      existing.push(plan)
    } else {
      byCoordinator.set(sessionId, [plan])
    }
  }

  const ordered = [...byCoordinator.entries()].map(([coordinatorId, groupPlans], order) => {
    const sorted = groupPlans
      .map((plan, planOrder) => ({ plan, planOrder }))
      .sort((left, right) => {
        const activeDelta =
          Number(right.plan.status === 'active') - Number(left.plan.status === 'active')
        if (activeDelta !== 0) {
          return activeDelta
        }
        return (
          timestamp(right.plan.updatedAt) - timestamp(left.plan.updatedAt) ||
          left.planOrder - right.planOrder
        )
      })
      .map(({ plan }) => plan)
    const primary = sorted[0]
    const latestUpdatedAt = sorted.reduce(
      (latest, plan) => (timestamp(plan.updatedAt) > timestamp(latest) ? plan.updatedAt : latest),
      primary.updatedAt
    )
    return {
      order,
      group: {
        coordinatorSessionId: coordinatorId,
        plans: sorted,
        totalPlans: sorted.length,
        activePlans: sorted.filter((plan) => plan.status === 'active').length,
        completedPlans: sorted.filter((plan) => plan.status === 'completed').length,
        cancelledPlans: sorted.filter((plan) => plan.status === 'cancelled').length,
        latestUpdatedAt,
        workspaceId: primary.workspaceId,
        repoId: primary.repoId,
        workspace: workspaceById.get(primary.workspaceId)
      }
    }
  })

  return ordered
    .sort((left, right) => {
      const activeDelta = Number(right.group.activePlans > 0) - Number(left.group.activePlans > 0)
      if (activeDelta !== 0) {
        return activeDelta
      }
      return (
        timestamp(right.group.latestUpdatedAt) - timestamp(left.group.latestUpdatedAt) ||
        left.order - right.order
      )
    })
    .map(({ group }) => group)
}

/** Layer steps by valid intra-plan dependencies; cycles land in one safe trailing layer. */
export function buildTeamStepFlowLayers(steps: readonly TeamDashboardStep[]): TeamStepFlowLayer[] {
  const knownKeys = new Set(steps.map((step) => step.key))
  const nodes = steps.map((step) => ({
    step,
    validDependsOn: step.dependsOn.filter((key) => knownKeys.has(key))
  }))
  const layerByKey = new Map<string, number>()
  const layers: TeamStepFlowLayer[] = []
  let pending = Array.from(nodes.keys())

  while (pending.length > 0) {
    const ready: number[] = []
    const waiting: number[] = []
    for (const index of pending) {
      const node = nodes[index]
      if (node.validDependsOn.every((key) => layerByKey.has(key))) {
        ready.push(index)
      } else {
        waiting.push(index)
      }
    }
    const stageIndex = layers.length
    if (ready.length === 0) {
      layers.push({ stageIndex, steps: pending.map((index) => nodes[index]) })
      break
    }
    layers.push({ stageIndex, steps: ready.map((index) => nodes[index]) })
    for (const index of ready) {
      const key = nodes[index].step.key
      if (!layerByKey.has(key)) {
        layerByKey.set(key, stageIndex)
      }
    }
    pending = waiting
  }

  return layers
}

function matchesText(value: string | null | undefined, needle: string): boolean {
  return value?.toLowerCase().includes(needle) ?? false
}

/** Filter plans by objective, coordinator, steps and displayed workspace labels. */
export function filterTeamPlansByQuery(
  plans: readonly TeamDashboardPlan[],
  query: string,
  workspaceById: ReadonlyMap<string, TeamBoardWorkspaceInfo>
): readonly TeamDashboardPlan[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) {
    return plans
  }
  return plans.filter((plan) => {
    const workspace = workspaceById.get(plan.workspaceId)
    const coordinator = plan.coordinator
    return (
      matchesText(plan.objective, needle) ||
      matchesText(coordinator.agent, needle) ||
      matchesText(coordinator.model, needle) ||
      matchesText(coordinator.responsibility, needle) ||
      matchesText(workspace?.repoName ?? plan.repoId, needle) ||
      matchesText(workspace?.worktreeName ?? plan.workspaceId, needle) ||
      plan.steps.some(
        (step) =>
          matchesText(step.key, needle) ||
          matchesText(step.role, needle) ||
          matchesText(step.agent, needle) ||
          matchesText(step.objective, needle)
      )
    )
  })
}
