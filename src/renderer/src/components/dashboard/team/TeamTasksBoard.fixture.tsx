import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { DashboardWorkspace } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  TeamDashboardPlan,
  TeamDashboardStep
} from '../../../../../shared/orchestration/team-dashboard-plans'
import type { RepoIcon } from '../../../../../shared/repository/appearance/repo-icon'
import { TeamTasksBoard } from './TeamTasksBoard'

const workspaces: DashboardWorkspace[] = [
  {
    repoId: 'repo-alpha',
    worktreeId: 'repo-alpha::C:\\worktrees\\dashboard-team-cards',
    repoName: 'Orca',
    worktreeName: 'dashboard-team-cards',
    hostKind: 'local',
    executionHostId: 'local',
    workspaceKind: 'worktree'
  },
  {
    repoId: 'folder-workspace:design',
    worktreeId: 'folder:design-home',
    repoName: 'Design system',
    worktreeName: 'design-home',
    hostKind: 'local',
    executionHostId: 'local',
    workspaceKind: 'folder'
  },
  {
    repoId: 'repo-beta',
    worktreeId: 'repo-beta::C:\\worktrees\\cleanup',
    repoName: 'Studio',
    worktreeName: 'cleanup',
    hostKind: 'local',
    executionHostId: 'local',
    workspaceKind: 'worktree'
  }
]

const repoIconsByRepoId: Record<string, RepoIcon | null> = {
  'repo-alpha': { type: 'letters', text: 'OR' },
  'repo-beta': { type: 'letters', text: 'ST' }
}

function step(
  values: Pick<
    TeamDashboardStep,
    | 'key'
    | 'memberId'
    | 'role'
    | 'agent'
    | 'model'
    | 'effort'
    | 'responsibility'
    | 'objective'
    | 'status'
    | 'attempt'
    | 'dependsOn'
    | 'taskId'
    | 'workerSessionId'
  > &
    Partial<Pick<TeamDashboardStep, 'reportSummary' | 'error' | 'reviewDecision' | 'reviewReason'>>
): TeamDashboardStep {
  return {
    ...values,
    reportSummary: values.reportSummary ?? null,
    error: values.error ?? null,
    reviewDecision: values.reviewDecision ?? null,
    reviewReason: values.reviewReason ?? null
  }
}

const activePlan: TeamDashboardPlan = {
  planId: 'team_dashboard_cards',
  sessionId: 'coordinator-session-dashboard',
  workspaceId: 'repo-alpha::C:\\worktrees\\dashboard-team-cards',
  repoId: 'repo-alpha',
  objective: 'Ship the project-level team tasks view for the Agent Dashboard',
  status: 'active',
  revision: 6,
  summary: null,
  updatedAt: '2026-01-01T10:05:00.000Z',
  progress: { total: 4, accepted: 1, running: 1, awaitingReview: 1, pending: 0, failed: 1 },
  coordinator: {
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    responsibility: 'Coordinate implementation and review',
    sessionId: 'coordinator-session-dashboard'
  },
  steps: [
    step({
      key: 'implement',
      memberId: 'member-implement',
      role: 'worker-1',
      agent: 'claude',
      model: '["anthropic","claude-sonnet-4-5"]',
      effort: 'xhigh',
      responsibility: 'Implement the team task card',
      objective: 'Add the view switch, status/project filters, and engineering card layout.',
      status: 'accepted',
      attempt: 1,
      dependsOn: [],
      taskId: 'task_implement',
      workerSessionId: 'worker-session-implement',
      reportSummary: 'Added the view switch, filters, and card hierarchy.',
      reviewDecision: 'accept',
      reviewReason: 'Layout and semantic tokens look consistent.'
    }),
    step({
      key: 'verify',
      memberId: 'member-verify',
      role: 'worker-2',
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'medium',
      responsibility: 'Review layout and state handling',
      objective: 'Check narrow drawers, long objectives, and failed-step disclosure.',
      status: 'running',
      attempt: 1,
      dependsOn: ['implement'],
      taskId: 'task_verify',
      workerSessionId: 'worker-session-verify'
    }),
    step({
      key: 'review',
      memberId: 'member-implement',
      role: 'worker-1',
      agent: 'claude',
      model: '["anthropic","claude-sonnet-4-5"]',
      effort: 'xhigh',
      responsibility: 'Implement the team task card',
      objective: 'Capture the fixture in light and dark themes.',
      status: 'awaitingReview',
      attempt: 2,
      dependsOn: ['verify'],
      taskId: 'task_review',
      workerSessionId: 'worker-session-review',
      reportSummary: 'Fixture captured; waiting for the design review.'
    }),
    step({
      key: 'polish',
      memberId: 'member-verify',
      role: 'worker-2',
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'medium',
      responsibility: 'Review layout and state handling',
      objective: 'Remove any horizontal overflow at the drawer width.',
      status: 'failed',
      attempt: 2,
      dependsOn: ['review'],
      taskId: 'task_polish',
      workerSessionId: null,
      error: 'Overflow at 720px: the progress row wrapped past the card edge.'
    })
  ]
}

const completedPlan: TeamDashboardPlan = {
  planId: 'team_design_docs',
  sessionId: 'coordinator-session-design',
  workspaceId: 'folder:design-home',
  repoId: 'design-home',
  objective: 'Document the team task card density and status vocabulary',
  status: 'completed',
  revision: 3,
  summary: 'Delivered the card guidance and status vocabulary.',
  updatedAt: '2026-01-01T09:40:00.000Z',
  progress: { total: 2, accepted: 2, running: 0, awaitingReview: 0, pending: 0, failed: 0 },
  coordinator: {
    agent: 'claude',
    model: 'claude-opus-4-5',
    effort: 'medium',
    responsibility: 'Own the design guidance',
    sessionId: 'coordinator-session-design'
  },
  steps: [
    step({
      key: 'draft',
      memberId: 'member-design',
      role: 'worker-1',
      agent: 'claude',
      model: 'claude-opus-4-5',
      effort: 'medium',
      responsibility: 'Draft the card guidance',
      objective: 'Write density, hierarchy, and status-colour guidance.',
      status: 'accepted',
      attempt: 1,
      dependsOn: [],
      taskId: 'task_design_draft',
      workerSessionId: 'worker-session-design-draft',
      reportSummary: 'Added guidance for progress, hierarchy, and disclosure.',
      reviewDecision: 'accept'
    }),
    step({
      key: 'publish',
      memberId: 'member-design',
      role: 'worker-1',
      agent: 'claude',
      model: 'claude-opus-4-5',
      effort: 'medium',
      responsibility: 'Draft the card guidance',
      objective: 'Publish the guidance with the dashboard release.',
      status: 'accepted',
      attempt: 1,
      dependsOn: ['draft'],
      taskId: 'task_design_publish',
      workerSessionId: 'worker-session-design-publish',
      reportSummary: 'Guidance linked from the dashboard settings.',
      reviewDecision: 'accept',
      reviewReason: 'Ready to ship.'
    })
  ]
}

const cancelledPlan: TeamDashboardPlan = {
  planId: 'team_cleanup_legacy',
  sessionId: 'coordinator-session-cleanup',
  workspaceId: 'repo-beta::C:\\worktrees\\cleanup',
  repoId: 'repo-beta',
  objective: 'Delete the legacy dashboard experiment',
  status: 'cancelled',
  revision: 2,
  summary: 'Superseded by the dashboard rewrite.',
  updatedAt: '2026-01-01T09:20:00.000Z',
  progress: { total: 1, accepted: 0, running: 0, awaitingReview: 0, pending: 1, failed: 0 },
  coordinator: {
    agent: 'dsh',
    model: '["deepseek","dsh-chat"]',
    effort: 'max',
    responsibility: 'Scope the cleanup',
    sessionId: 'coordinator-session-cleanup'
  },
  steps: [
    step({
      key: 'remove',
      memberId: 'member-cleanup',
      role: 'worker-1',
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'low',
      responsibility: 'Remove the experiment',
      objective: 'Remove the old experiment files and routes.',
      status: 'pending',
      attempt: 1,
      dependsOn: [],
      taskId: 'task_cleanup_remove',
      workerSessionId: null
    })
  ]
}

export const populated = defineFixture({
  width: 1180,
  render: () => (
    <div className="flex min-h-[840px] w-full flex-col bg-background text-foreground">
      <TeamTasksBoard
        plans={[activePlan, completedPlan, cancelledPlan]}
        workspaces={workspaces}
        repoIconsByRepoId={repoIconsByRepoId}
        loading={false}
        error={false}
        onRefresh={() => {}}
        onOpenSession={() => {}}
      />
    </div>
  )
})
