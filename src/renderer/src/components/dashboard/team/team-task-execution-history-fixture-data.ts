import type { DashboardWorkspace } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  TeamDashboardPlan,
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'

export const workspace: DashboardWorkspace = {
  repoId: 'repo-alpha',
  worktreeId: 'repo-alpha::C:\\worktrees\\dashboard-team-flow',
  repoName: 'Orca',
  worktreeName: 'dashboard-team-flow',
  hostKind: 'local',
  executionHostId: 'local',
  workspaceKind: 'worktree'
}

const implementStep: TeamDashboardStep = {
  key: 'implement',
  memberId: 'member-implement',
  role: 'worker-1',
  agent: 'claude',
  model: 'claude-sonnet-4-5',
  effort: 'medium',
  responsibility: 'Implement the team task history display',
  objective: 'Implement the execution and scheduling history display.',
  status: 'accepted',
  attempt: 1,
  executionNumber: 1,
  dependsOn: [],
  taskId: 'task_implement',
  workerSessionId: 'worker-session-implement',
  reportSummary: 'Execution history rendering is implemented.',
  error: null,
  reviewDecision: 'accept',
  reviewReason: 'Matches the separated execution and scheduling design.'
}

export const verifyStep: TeamDashboardStep = {
  key: 'verify',
  memberId: 'member-verify',
  role: 'worker-2',
  agent: 'codex',
  model: 'gpt-5-codex',
  effort: 'medium',
  responsibility: 'Verify team task history and detail views',
  objective: 'Verify real executions are separated from scheduling changes.',
  status: 'running',
  attempt: 7,
  executionNumber: 2,
  dependsOn: ['implement'],
  taskId: 'task_verify',
  workerSessionId: 'worker-session-verify-round-2',
  reportSummary: null,
  error: null,
  reviewDecision: null,
  reviewReason: null
}

export const executionPlan: TeamDashboardPlan = {
  planId: 'team_dashboard_execution_history',
  sessionId: 'coordinator-session-execution',
  workspaceId: workspace.worktreeId,
  repoId: workspace.repoId,
  objective: 'Separate real team execution from scheduling changes',
  status: 'active',
  revision: 7,
  summary: null,
  updatedAt: '2026-01-01T10:05:00.000Z',
  progress: { total: 2, accepted: 1, running: 1, awaitingReview: 0, pending: 0, failed: 0 },
  coordinator: {
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    responsibility: 'Coordinate team history verification',
    sessionId: 'coordinator-session-execution'
  },
  steps: [implementStep, verifyStep]
}

const waitingStep: TeamDashboardStep = {
  key: 'wait',
  memberId: 'member-verify',
  role: 'worker-2',
  agent: 'codex',
  model: 'gpt-5-codex',
  effort: 'medium',
  responsibility: 'Verify team task history and detail views',
  objective: 'Wait for the upstream dependency before verification.',
  status: 'pending',
  attempt: 4,
  executionNumber: null,
  dependsOn: [],
  taskId: 'task_wait',
  workerSessionId: null,
  reportSummary: null,
  error: null,
  reviewDecision: null,
  reviewReason: null
}

export const waitingPlan: TeamDashboardPlan = {
  planId: 'team_dashboard_waiting',
  sessionId: 'coordinator-session-waiting',
  workspaceId: workspace.worktreeId,
  repoId: workspace.repoId,
  objective: 'Verify unassigned waiting steps are not counted as resets',
  status: 'active',
  revision: 4,
  summary: null,
  updatedAt: '2026-01-01T10:00:00.000Z',
  progress: { total: 1, accepted: 0, running: 0, awaitingReview: 0, pending: 1, failed: 0 },
  coordinator: {
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    responsibility: 'Coordinate team history verification',
    sessionId: 'coordinator-session-waiting'
  },
  steps: [waitingStep]
}

const scheduledHistory: TeamStepHistoryEntry[] = [1, 2, 3, 4, 5].map((attempt) => ({
  taskId: `task_verify_scheduled_${attempt}`,
  attempt,
  status: 'pending',
  executionNumber: null,
  assignedAt: `2026-01-01T08:0${attempt}:00.000Z`,
  startedAt: null,
  reportedAt: null,
  reviewedAt: null,
  workerSessionId: null,
  report: null,
  review: null,
  error: null,
  terminationReason: null,
  resetByStepKey: attempt < 5 ? 'implement' : null
}))

export const executionHistory: TeamStepHistoryEntry[] = [
  ...scheduledHistory,
  {
    taskId: 'task_verify_attempt_6',
    attempt: 6,
    status: 'awaitingReview',
    executionNumber: 1,
    assignedAt: '2026-01-01T08:06:00.000Z',
    startedAt: '2026-01-01T08:06:05.000Z',
    reportedAt: '2026-01-01T08:12:00.000Z',
    reviewedAt: '2026-01-01T08:13:00.000Z',
    workerSessionId: 'worker-session-verify-round-1',
    report: {
      outcome: 'failed',
      summary:
        'First verification pass found scheduling rows counted as execution rounds and rework.',
      artifacts: [
        {
          path: '.cache/fixtures/verify-before.png',
          description: ''
        }
      ]
    },
    review: {
      decision: 'rework',
      reason: 'Separate real executions from scheduling changes and rerun the check.'
    },
    error: null,
    terminationReason: 'Replaced after rework request',
    resetByStepKey: null
  },
  {
    taskId: verifyStep.taskId,
    attempt: 7,
    status: 'running',
    executionNumber: 2,
    assignedAt: '2026-01-01T08:14:00.000Z',
    startedAt: '2026-01-01T08:14:05.000Z',
    reportedAt: null,
    reviewedAt: null,
    workerSessionId: 'worker-session-verify-round-2',
    report: null,
    review: null,
    error: null,
    terminationReason: null,
    resetByStepKey: null
  }
]

export const waitingHistory: TeamStepHistoryEntry[] = [
  {
    taskId: waitingStep.taskId,
    attempt: waitingStep.attempt,
    status: 'pending',
    executionNumber: null,
    assignedAt: '2026-01-01T08:00:00.000Z',
    startedAt: null,
    reportedAt: null,
    reviewedAt: null,
    workerSessionId: null,
    report: null,
    review: null,
    error: null,
    terminationReason: null,
    resetByStepKey: null
  }
]
