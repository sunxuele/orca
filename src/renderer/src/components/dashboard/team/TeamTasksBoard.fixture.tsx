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
    worktreeId: 'repo-alpha::C:\\worktrees\\dashboard-team-flow',
    repoName: 'Orca',
    worktreeName: 'dashboard-team-flow',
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
  planId: 'team_dashboard_flow',
  sessionId: 'coordinator-session-dashboard',
  workspaceId: 'repo-alpha::C:\\worktrees\\dashboard-team-flow',
  repoId: 'repo-alpha',
  objective: 'Ship the grouped team flow board in the workspace board drawer',
  status: 'active',
  revision: 7,
  summary: null,
  updatedAt: '2026-01-01T10:05:00.000Z',
  progress: { total: 5, accepted: 2, running: 1, awaitingReview: 1, pending: 0, failed: 1 },
  coordinator: {
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    responsibility: 'Coordinate board grouping, DAG layout and review',
    sessionId: 'coordinator-session-dashboard'
  },
  steps: [
    step({
      key: 'layout',
      memberId: 'member-layout',
      role: 'worker-1',
      agent: 'claude',
      model: '["anthropic","claude-sonnet-4-5"]',
      effort: 'xhigh',
      responsibility: 'Implement the grouped board layout',
      objective: 'Render coordinator group headers with single-column task sections.',
      status: 'accepted',
      attempt: 1,
      dependsOn: [],
      taskId: 'task_layout',
      workerSessionId: 'worker-session-layout',
      reportSummary: 'Grouped headers and single-column task sections render.',
      reviewDecision: 'accept',
      reviewReason: 'Hierarchy matches the workspace board.'
    }),
    step({
      key: 'flow',
      memberId: 'member-flow',
      role: 'worker-2',
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'high',
      responsibility: 'Build the step-flow layering',
      objective: 'Layer plan steps into parallel stages with dependency arrows.',
      status: 'accepted',
      attempt: 1,
      dependsOn: [],
      taskId: 'task_flow',
      workerSessionId: 'worker-session-flow',
      reportSummary: 'DAG layering and arrow connectors are wired.',
      reviewDecision: 'accept'
    }),
    step({
      key: 'integrate',
      memberId: 'member-layout',
      role: 'worker-1',
      agent: 'claude',
      model: '["anthropic","claude-sonnet-4-5"]',
      effort: 'xhigh',
      responsibility: 'Integrate the flow into each task',
      objective: 'Join parallel stage columns into collapsible task sections.',
      status: 'running',
      attempt: 1,
      dependsOn: ['layout', 'flow'],
      taskId: 'task_integrate',
      workerSessionId: 'worker-session-integrate'
    }),
    step({
      key: 'verify',
      memberId: 'member-flow',
      role: 'worker-2',
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'medium',
      responsibility: 'Verify collapsed step details',
      objective: 'Confirm failed steps stay collapsed until their node is clicked.',
      status: 'awaitingReview',
      attempt: 2,
      dependsOn: ['integrate'],
      taskId: 'task_verify',
      workerSessionId: 'worker-session-verify',
      reportSummary: 'Failed step details stay closed by default.'
    }),
    step({
      key: 'polish',
      memberId: 'member-flow',
      role: 'worker-2',
      agent: 'codex',
      model: 'gpt-5-codex',
      effort: 'medium',
      responsibility: 'Polish narrow drawers',
      objective: 'Remove horizontal overflow at the workspace board drawer width.',
      status: 'failed',
      attempt: 3,
      dependsOn: ['verify'],
      taskId: 'task_polish',
      workerSessionId: null,
      error: 'Overflow at 720px: the stage header wrapped past the card edge.'
    })
  ]
}

const completedPlan: TeamDashboardPlan = {
  planId: 'team_dashboard_guidance',
  sessionId: 'coordinator-session-dashboard',
  workspaceId: 'repo-alpha::C:\\worktrees\\dashboard-team-flow',
  repoId: 'repo-alpha',
  objective: 'Document coordinator grouping and step-flow disclosure',
  status: 'completed',
  revision: 3,
  summary: 'Delivered the grouping and disclosure guidance.',
  updatedAt: '2026-01-01T10:00:00.000Z',
  progress: { total: 2, accepted: 2, running: 0, awaitingReview: 0, pending: 0, failed: 0 },
  coordinator: {
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    responsibility: 'Coordinate board grouping, DAG layout and review',
    sessionId: 'coordinator-session-dashboard'
  },
  steps: [
    step({
      key: 'draft',
      memberId: 'member-guidance',
      role: 'worker-1',
      agent: 'claude',
      model: '["anthropic","claude-sonnet-4-5"]',
      effort: 'medium',
      responsibility: 'Draft the grouping guidance',
      objective: 'Write the coordinator grouping and aggregate-count rules.',
      status: 'accepted',
      attempt: 1,
      dependsOn: [],
      taskId: 'task_guidance_draft',
      workerSessionId: 'worker-session-guidance-draft',
      reportSummary: 'Grouping and aggregate counts are documented.',
      reviewDecision: 'accept'
    }),
    step({
      key: 'publish',
      memberId: 'member-guidance',
      role: 'worker-1',
      agent: 'claude',
      model: '["anthropic","claude-sonnet-4-5"]',
      effort: 'medium',
      responsibility: 'Draft the grouping guidance',
      objective: 'Publish the disclosure guidance with the board release.',
      status: 'accepted',
      attempt: 1,
      dependsOn: ['draft'],
      taskId: 'task_guidance_publish',
      workerSessionId: 'worker-session-guidance-publish',
      reportSummary: 'Guidance linked from the dashboard settings.',
      reviewDecision: 'accept',
      reviewReason: 'Ready to ship.'
    })
  ]
}

const designPlan: TeamDashboardPlan = {
  planId: 'team_design_docs',
  sessionId: 'coordinator-session-design',
  workspaceId: 'folder:design-home',
  repoId: 'design-home',
  objective: 'Document the team task density and status vocabulary',
  status: 'completed',
  revision: 3,
  summary: 'Delivered the density guidance and status vocabulary.',
  updatedAt: '2026-01-01T09:50:00.000Z',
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
  summary: 'Superseded by the workspace board rewrite.',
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

const fixturePlans = [activePlan, completedPlan, designPlan, cancelledPlan]

export const populated = defineFixture({
  width: 1180,
  render: () => (
    <div className="flex min-h-[840px] w-full flex-col bg-background text-foreground">
      <TeamTasksBoard
        plans={fixturePlans}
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

export const stepDetailsOpen = defineFixture({
  width: 1180,
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-team-step-key="polish"]')?.click()
  },
  render: () => (
    <div className="flex min-h-[840px] w-full flex-col bg-background text-foreground">
      <TeamTasksBoard
        plans={fixturePlans}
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
