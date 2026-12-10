import { afterEach, beforeEach, expect, it } from 'vitest'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import { OrchestrationDb } from '../db/orchestration-db'
import { readTeamDashboardPlans } from './team-dashboard-plans'
import type { TeamPlan } from './team-store'
import { writeTeamPlanInWorker } from './team-store-writes'

const coordinatorSession = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const buildMemberId = 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2'
const verifyMemberId = 'bb8fd8a0-b1ee-43a0-9f85-4478957ccfe3'

const team: RepoAgentTeam = {
  coordinator: {
    agent: 'codex',
    responsibility: 'coordinate',
    model: 'gpt-5',
    effort: 'high'
  },
  workers: [
    {
      id: buildMemberId,
      agent: 'claude',
      responsibility: 'build',
      model: 'sonnet',
      effort: 'medium'
    },
    {
      id: verifyMemberId,
      agent: 'codex',
      responsibility: 'verify',
      model: 'gpt-5-codex',
      effort: 'low'
    }
  ]
}

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => {
  db.close()
})

it('projects active, completed and cancelled team plans with roster roles and latest worker sessions', () => {
  const run = db.createRun({
    objective: 'dashboard',
    coordinatorHandle: null,
    coordinatorPaneKey: null
  })
  const task = (spec: string) => db.createTask({ runId: run.id, spec }).id
  const bindWorkerSession = (taskId: string, sessionId: string) => {
    const dispatch = db.createDispatchContext({
      taskId,
      assigneeHandle: `term_${taskId}`,
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER
    })
    db.db
      .prepare(
        "UPDATE dispatch_contexts SET status = 'completed', assignee_orca_session_id = ? WHERE id = ?"
      )
      .run(sessionId, dispatch.id)
  }
  const step = (params: {
    key: string
    memberId: string
    status: TeamPlan['steps'][number]['status']
    taskId: string
    dependsOn?: string[]
    report?: TeamPlan['steps'][number]['report']
    error?: string
    review?: TeamPlan['steps'][number]['review']
  }): TeamPlan['steps'][number] => ({
    key: params.key,
    memberId: params.memberId,
    execution: 'fresh',
    objective: `${params.key} objective`,
    acceptance: ['done'],
    dependsOn: params.dependsOn ?? [],
    taskId: params.taskId,
    attempt: 1,
    status: params.status,
    history: [],
    ...(params.report ? { report: params.report } : {}),
    ...(params.error ? { error: params.error } : {}),
    ...(params.review ? { review: params.review } : {})
  })
  const plan = (params: {
    id: string
    workspaceId: string
    status: TeamPlan['status']
    objective: string
    summary?: string
    steps: TeamPlan['steps']
  }): TeamPlan => ({
    id: params.id,
    sessionId: coordinatorSession,
    workspaceId: params.workspaceId,
    runId: run.id,
    objective: params.objective,
    revision: 0,
    status: params.status,
    team,
    steps: params.steps,
    ...(params.summary ? { summary: params.summary } : {})
  })
  const save = (planToSave: TeamPlan, eventAt: string) => {
    writeTeamPlanInWorker(db, planToSave, planToSave.status)
    db.db
      .prepare('UPDATE team_events SET created_at = ? WHERE plan_id = ?')
      .run(eventAt, planToSave.id)
  }

  const buildTask = task('build')
  bindWorkerSession(buildTask, 'worker-session-active')
  save(
    plan({
      id: 'team_active',
      workspaceId: 'repo-1::C:\\worktrees\\active',
      status: 'active',
      objective: 'Build dashboard cards',
      steps: [
        step({
          key: 'build',
          memberId: buildMemberId,
          status: 'accepted',
          taskId: buildTask,
          report: { outcome: 'succeeded', summary: 'built', artifacts: [] },
          review: { decision: 'accept', reason: 'looks good' }
        }),
        step({
          key: 'verify',
          memberId: verifyMemberId,
          status: 'running',
          taskId: task('verify'),
          dependsOn: ['build']
        }),
        step({
          key: 'review',
          memberId: buildMemberId,
          status: 'awaitingReview',
          taskId: task('review'),
          dependsOn: ['verify'],
          report: { outcome: 'succeeded', summary: 'ready', artifacts: [] }
        }),
        step({
          key: 'docs',
          memberId: verifyMemberId,
          status: 'pending',
          taskId: task('docs'),
          dependsOn: ['review']
        }),
        step({
          key: 'fix',
          memberId: buildMemberId,
          status: 'failed',
          taskId: task('fix'),
          error: 'boom'
        })
      ]
    }),
    '2026-01-01 00:00:03'
  )

  const completedTask = task('completed-build')
  bindWorkerSession(completedTask, 'worker-session-completed')
  save(
    plan({
      id: 'team_completed',
      workspaceId: 'folder:folder-1',
      status: 'completed',
      objective: 'Ship the folder workspace card',
      summary: 'done',
      steps: [
        step({
          key: 'build',
          memberId: buildMemberId,
          status: 'accepted',
          taskId: completedTask,
          report: { outcome: 'succeeded', summary: 'done', artifacts: [] }
        }),
        step({
          key: 'verify',
          memberId: verifyMemberId,
          status: 'accepted',
          taskId: task('completed-verify'),
          dependsOn: ['build'],
          report: { outcome: 'succeeded', summary: 'verified', artifacts: [] }
        })
      ]
    }),
    '2026-01-01 00:00:01'
  )

  save(
    plan({
      id: 'team_cancelled',
      workspaceId: 'worktree:repo-2::C:\\worktrees\\cancelled',
      status: 'cancelled',
      objective: 'Abandoned card',
      summary: 'cancelled by owner',
      steps: [
        step({
          key: 'build',
          memberId: buildMemberId,
          status: 'pending',
          taskId: task('cancelled-build')
        })
      ]
    }),
    '2026-01-01 00:00:02'
  )

  const plans = readTeamDashboardPlans(db)

  expect(
    plans.map(({ planId, status, repoId, updatedAt }) => ({ planId, status, repoId, updatedAt }))
  ).toEqual([
    {
      planId: 'team_active',
      status: 'active',
      repoId: 'repo-1',
      updatedAt: '2026-01-01T00:00:03.000Z'
    },
    {
      planId: 'team_cancelled',
      status: 'cancelled',
      repoId: 'repo-2',
      updatedAt: '2026-01-01T00:00:02.000Z'
    },
    {
      planId: 'team_completed',
      status: 'completed',
      repoId: 'folder-1',
      updatedAt: '2026-01-01T00:00:01.000Z'
    }
  ])

  const active = plans[0]
  expect(active).toMatchObject({
    sessionId: coordinatorSession,
    workspaceId: 'repo-1::C:\\worktrees\\active',
    objective: 'Build dashboard cards',
    revision: 1,
    summary: null,
    progress: { total: 5, accepted: 1, running: 1, awaitingReview: 1, pending: 1, failed: 1 },
    coordinator: {
      agent: 'codex',
      model: 'gpt-5',
      effort: 'high',
      responsibility: 'coordinate',
      sessionId: coordinatorSession
    }
  })
  expect(
    active.steps.map((row) => [
      row.key,
      row.role,
      row.agent,
      row.model,
      row.effort,
      row.responsibility,
      row.workerSessionId,
      row.reportSummary,
      row.error,
      row.reviewDecision,
      row.reviewReason
    ])
  ).toEqual([
    [
      'build',
      'worker-1',
      'claude',
      'sonnet',
      'medium',
      'build',
      'worker-session-active',
      'built',
      null,
      'accept',
      'looks good'
    ],
    ['verify', 'worker-2', 'codex', 'gpt-5-codex', 'low', 'verify', null, null, null, null, null],
    ['review', 'worker-1', 'claude', 'sonnet', 'medium', 'build', null, 'ready', null, null, null],
    ['docs', 'worker-2', 'codex', 'gpt-5-codex', 'low', 'verify', null, null, null, null, null],
    ['fix', 'worker-1', 'claude', 'sonnet', 'medium', 'build', null, null, 'boom', null, null]
  ])

  const completed = plans[2]
  expect(completed).toMatchObject({
    status: 'completed',
    summary: 'done',
    progress: { total: 2, accepted: 2, running: 0, awaitingReview: 0, pending: 0, failed: 0 }
  })
  expect(completed.steps[0]).toMatchObject({
    role: 'worker-1',
    status: 'accepted',
    workerSessionId: 'worker-session-completed',
    reportSummary: 'done'
  })

  expect(plans[1]).toMatchObject({
    status: 'cancelled',
    summary: 'cancelled by owner',
    progress: { total: 1, accepted: 0, running: 0, awaitingReview: 0, pending: 1, failed: 0 }
  })
})
