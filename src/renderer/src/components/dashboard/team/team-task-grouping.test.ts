import { expect, it } from 'vitest'
import type { DashboardWorkspace } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  TeamDashboardPlan,
  TeamDashboardStep
} from '../../../../../shared/orchestration/team-dashboard-plans'
import {
  buildTeamStepFlowLayers,
  filterTeamPlansByQuery,
  groupTeamPlansByCoordinator,
  type TeamBoardWorkspaceInfo
} from './team-task-grouping'

function workspace(
  worktreeId: string,
  repoId: string,
  repoName: string,
  worktreeName: string
): DashboardWorkspace {
  return {
    repoId,
    worktreeId,
    repoName,
    worktreeName,
    hostKind: 'local',
    executionHostId: 'local',
    workspaceKind: 'worktree'
  }
}

function workspacesById(
  workspaces: readonly DashboardWorkspace[]
): ReadonlyMap<string, TeamBoardWorkspaceInfo> {
  return new Map(workspaces.map((entry) => [entry.worktreeId, entry]))
}

function coordinator(sessionId: string): TeamDashboardPlan['coordinator'] {
  return {
    agent: 'codex',
    model: 'gpt-5',
    effort: 'high',
    responsibility: `Responsibility of ${sessionId}`,
    sessionId
  }
}

function plan(overrides: Partial<TeamDashboardPlan> = {}): TeamDashboardPlan {
  const planId = overrides.planId ?? 'plan'
  return {
    planId,
    sessionId: `session-${planId}`,
    workspaceId: 'wt-a',
    repoId: 'repo-a',
    objective: `Objective ${planId}`,
    status: 'active',
    revision: 1,
    summary: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: { total: 0, accepted: 0, running: 0, awaitingReview: 0, pending: 0, failed: 0 },
    coordinator: coordinator('coordinator-a'),
    steps: [],
    ...overrides
  }
}

function step(key: string, dependsOn: string[] = []): TeamDashboardStep {
  return {
    key,
    memberId: `member-${key}`,
    role: 'worker-1',
    agent: 'claude',
    model: null,
    effort: null,
    responsibility: `Responsibility ${key}`,
    objective: `Objective ${key}`,
    status: 'pending',
    attempt: 1,
    dependsOn,
    taskId: `task-${key}`,
    workerSessionId: null,
    reportSummary: null,
    error: null,
    reviewDecision: null,
    reviewReason: null
  }
}

it('groups plans by coordinator and sorts groups and plans by activity then recency', () => {
  const worktreeA = workspace('wt-a', 'repo-a', 'Orca', 'dashboard-merge')
  const worktreeB = workspace('wt-b', 'repo-b', 'Studio', 'release-cleanup')
  const plans = [
    plan({
      planId: 'c1',
      status: 'cancelled',
      updatedAt: '2026-01-01T09:20:00.000Z',
      coordinator: coordinator('coordinator-c')
    }),
    plan({
      planId: 'b1',
      status: 'completed',
      updatedAt: '2026-01-01T09:00:00.000Z',
      coordinator: coordinator('coordinator-b')
    }),
    plan({
      planId: 'a1',
      status: 'active',
      updatedAt: '2026-01-01T10:00:00.000Z'
    }),
    plan({
      planId: 'c2',
      status: 'cancelled',
      updatedAt: '2026-01-01T09:20:00.000Z',
      coordinator: coordinator('coordinator-c')
    }),
    plan({
      planId: 'b2',
      status: 'completed',
      updatedAt: '2026-01-01T09:30:00.000Z',
      coordinator: coordinator('coordinator-b')
    }),
    plan({
      planId: 'a2',
      status: 'active',
      updatedAt: '2026-01-01T10:05:00.000Z'
    }),
    plan({
      planId: 'a3',
      status: 'cancelled',
      updatedAt: '2026-01-01T10:10:00.000Z'
    })
  ]

  const groups = groupTeamPlansByCoordinator(plans, workspacesById([worktreeA, worktreeB]))

  expect(groups.map((group) => group.coordinatorSessionId)).toEqual([
    'coordinator-a',
    'coordinator-b',
    'coordinator-c'
  ])
  expect(groups.map((group) => group.plans.map((entry) => entry.planId))).toEqual([
    ['a2', 'a1', 'a3'],
    ['b2', 'b1'],
    ['c1', 'c2']
  ])
  expect(
    groups.map((group) => [
      group.totalPlans,
      group.activePlans,
      group.completedPlans,
      group.cancelledPlans
    ])
  ).toEqual([
    [3, 2, 0, 1],
    [2, 0, 2, 0],
    [2, 0, 0, 2]
  ])
  expect(groups.map((group) => group.latestUpdatedAt)).toEqual([
    '2026-01-01T10:10:00.000Z',
    '2026-01-01T09:30:00.000Z',
    '2026-01-01T09:20:00.000Z'
  ])
  expect(groups[0].workspace).toBe(worktreeA)
  expect(groups[0].workspaceId).toBe('wt-a')
  expect(groups[0].repoId).toBe('repo-a')
  expect(groups[0].workspace?.worktreeName).toBe('dashboard-merge')
})

it('falls back to the plan session when the coordinator session is empty', () => {
  const groups = groupTeamPlansByCoordinator(
    [
      plan({
        planId: 'fallback',
        sessionId: 'plan-session',
        coordinator: coordinator('')
      })
    ],
    new Map()
  )

  expect(groups).toHaveLength(1)
  expect(groups[0].coordinatorSessionId).toBe('plan-session')
  expect(groups[0].workspace).toBeUndefined()
  expect(groups[0].workspaceId).toBe('wt-a')
  expect(groups[0].repoId).toBe('repo-a')
})

it('layers a parallel DAG and keeps each node its valid dependencies', () => {
  const layers = buildTeamStepFlowLayers([
    step('root'),
    step('left', ['root']),
    step('right', ['root']),
    step('join', ['left', 'right'])
  ])

  expect(
    layers.map((layer) => [layer.stageIndex, layer.steps.map((node) => node.step.key)])
  ).toEqual([
    [0, ['root']],
    [1, ['left', 'right']],
    [2, ['join']]
  ])
  expect(layers[2].steps[0].validDependsOn).toEqual(['left', 'right'])
})

it('ignores dangling dependencies', () => {
  const layers = buildTeamStepFlowLayers([
    step('build', ['ghost']),
    step('verify', ['build', 'missing'])
  ])

  expect(layers.map((layer) => layer.stageIndex)).toEqual([0, 1])
  expect(layers[0].steps[0].validDependsOn).toEqual([])
  expect(layers[1].steps[0].validDependsOn).toEqual(['build'])
})

it('falls back safely on cycles without dropping or reordering steps', () => {
  const layers = buildTeamStepFlowLayers([
    step('a', ['b']),
    step('b', ['a']),
    step('c'),
    step('d', ['c'])
  ])

  expect(
    layers.map((layer) => [layer.stageIndex, layer.steps.map((node) => node.step.key)])
  ).toEqual([
    [0, ['c']],
    [1, ['d']],
    [2, ['a', 'b']]
  ])
  expect(layers[2].steps.map((node) => node.validDependsOn)).toEqual([['b'], ['a']])

  const pureCycle = buildTeamStepFlowLayers([step('x', ['y']), step('y', ['x'])])
  expect(pureCycle.map((layer) => layer.steps.map((node) => node.step.key))).toEqual([['x', 'y']])
})

it('filters plans case-insensitively across objectives, coordinators, steps and workspace labels', () => {
  const worktreeA = workspace('wt-a', 'repo-a', 'Orca', 'dashboard-merge')
  const worktreeB = workspace('wt-b', 'repo-b', 'Studio', 'release-cleanup')
  const ship: TeamDashboardPlan = {
    ...plan({
      planId: 'ship',
      workspaceId: 'wt-a',
      repoId: 'repo-a',
      objective: 'Ship the workspace board'
    }),
    coordinator: {
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'high',
      responsibility: 'Coordinate board merge',
      sessionId: 'coordinator-a'
    },
    steps: [
      {
        ...step('implement'),
        role: 'worker-1',
        agent: 'dsh',
        objective: 'Move team cards'
      }
    ]
  }
  const cleanup: TeamDashboardPlan = {
    ...plan({
      planId: 'cleanup',
      workspaceId: 'wt-b',
      repoId: 'repo-b',
      status: 'completed',
      objective: 'Cleanup legacy'
    }),
    coordinator: {
      agent: 'claude',
      model: 'sonnet',
      effort: 'medium',
      responsibility: 'Scope cleanup',
      sessionId: 'coordinator-b'
    },
    steps: [
      {
        ...step('purge'),
        role: 'worker-2',
        agent: 'codex',
        objective: 'Delete old routes'
      }
    ]
  }
  const allPlans = [ship, cleanup]
  const lookup = workspacesById([worktreeA, worktreeB])
  const cases: [string, string[]][] = [
    ['WORKSPACE BOARD', ['ship']],
    ['gpt-5', ['ship']],
    ['scope cleanup', ['cleanup']],
    ['purge', ['cleanup']],
    ['worker-1', ['ship']],
    ['dsh', ['ship']],
    ['delete old', ['cleanup']],
    ['CLAUDE', ['cleanup']],
    ['STUDIO', ['cleanup']],
    ['release-cleanup', ['cleanup']],
    ['missing', []],
    ['   ', ['ship', 'cleanup']]
  ]

  for (const [query, expected] of cases) {
    expect(filterTeamPlansByQuery(allPlans, query, lookup).map((entry) => entry.planId)).toEqual(
      expected
    )
  }
})
