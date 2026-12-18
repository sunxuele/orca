import { useEffect, useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { DashboardWorkspace } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  TeamDashboardPlan,
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTasksBoard } from './TeamTasksBoard'

const workspace: DashboardWorkspace = {
  repoId: 'repo-alpha',
  worktreeId: 'repo-alpha::C:\\worktrees\\dashboard-team-flow',
  repoName: 'Orca',
  worktreeName: 'dashboard-team-flow',
  hostKind: 'local',
  executionHostId: 'local',
  workspaceKind: 'worktree'
}

const polishStep: TeamDashboardStep = {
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
  dependsOn: [],
  taskId: 'task_polish',
  workerSessionId: null,
  reportSummary: null,
  error: 'Overflow at 720px: the stage header wrapped past the card edge.',
  reviewDecision: null,
  reviewReason: null
}

const activePlan: TeamDashboardPlan = {
  planId: 'team_dashboard_flow',
  sessionId: 'coordinator-session-dashboard',
  workspaceId: workspace.worktreeId,
  repoId: 'repo-alpha',
  objective: 'Ship the grouped team flow board in the workspace board drawer',
  status: 'active',
  revision: 7,
  summary: null,
  updatedAt: '2026-01-01T10:05:00.000Z',
  progress: { total: 1, accepted: 0, running: 0, awaitingReview: 0, pending: 0, failed: 1 },
  coordinator: {
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    responsibility: 'Coordinate board grouping, DAG layout and review',
    sessionId: 'coordinator-session-dashboard'
  },
  steps: [polishStep]
}

const polishHistory: TeamStepHistoryEntry[] = [
  {
    taskId: 'task_polish_attempt_1',
    attempt: 1,
    status: 'awaitingReview',
    assignedAt: '2026-01-01T09:00:00.000Z',
    reportedAt: '2026-01-01T09:06:00.000Z',
    reviewedAt: '2026-01-01T09:12:00.000Z',
    report: {
      outcome: 'succeeded',
      summary:
        'Wrapped the stage header and checked the drawer at 720px.\nRecorded narrow-drawer findings for the next pass.',
      artifacts: [
        {
          path: '.cache/fixtures/polish-before.png',
          description: 'Before the narrow-drawer adjustment'
        },
        {
          path: '.cache/fixtures/polish-after.png',
          description: 'After the narrow-drawer adjustment'
        }
      ]
    },
    review: {
      decision: 'rework',
      reason:
        'The stage header still wraps at 720px; trim the gap and re-check the smallest drawer width.'
    },
    error: null
  },
  {
    taskId: 'task_polish_attempt_2',
    attempt: 2,
    status: 'running',
    assignedAt: '2026-01-01T09:13:00.000Z',
    reportedAt: null,
    reviewedAt: null,
    report: null,
    review: null,
    error: null
  },
  {
    taskId: 'task_polish',
    attempt: 3,
    status: 'failed',
    assignedAt: '2026-01-01T09:18:00.000Z',
    reportedAt: null,
    reviewedAt: null,
    report: null,
    review: null,
    error: 'Overflow at 720px: the stage header wrapped past the card edge.'
  }
]

const revisedPolishHistory: TeamStepHistoryEntry[] = polishHistory.map((entry) =>
  entry.attempt === 1 && entry.review
    ? {
        ...entry,
        review: {
          ...entry.review,
          reason: 'Revision re-check: the 720px header spacing now matches the card grid.'
        }
      }
    : entry
)

let historyCalls = 0
let lastHistoryArgs: { planId?: string; stepKey?: string; runtimeSelector?: string } | null = null

function historyCallCount(): number {
  return historyCalls
}

async function waitForFixtureElement<T extends Element>(
  frame: Element,
  selector: string
): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const element = frame.querySelector<T>(selector)
    if (element) {
      return element
    }
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  throw new Error(`Fixture element did not render: ${selector}`)
}

async function waitForFixtureCondition(check: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (check()) {
      return
    }
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  throw new Error(message)
}

function HistoryFixtureBoard(): React.JSX.Element {
  const [plans, setPlans] = useState<TeamDashboardPlan[]>([activePlan])
  useEffect(() => {
    const bumpRevision = (): void => {
      setPlans((current) =>
        current.map((plan) =>
          plan.planId === activePlan.planId ? { ...plan, revision: plan.revision + 1 } : plan
        )
      )
    }
    window.addEventListener('fixture:bump-revision', bumpRevision)
    return () => window.removeEventListener('fixture:bump-revision', bumpRevision)
  }, [])
  return (
    <div className="flex min-h-[840px] w-full flex-col bg-background text-foreground">
      <TeamTasksBoard
        plans={plans}
        workspaces={[workspace]}
        loading={false}
        error={false}
        onRefresh={() => {}}
        onOpenSession={() => {}}
        runtimeSelector="remote-host-fixture"
      />
    </div>
  )
}

export const historyOpen = defineFixture({
  width: 1180,
  setup: () => {
    historyCalls = 0
    lastHistoryArgs = null
    Reflect.set(window.api, 'dashboard', {
      getTeamStepHistory: (args: {
        planId?: string
        stepKey?: string
        runtimeSelector?: string
      }) => {
        historyCalls += 1
        lastHistoryArgs = args
        return Promise.resolve(historyCalls > 1 ? revisedPolishHistory : polishHistory)
      }
    })
  },
  interact: async (frame) => {
    if (historyCallCount() !== 0) {
      throw new Error('History was queried before opening the step details')
    }
    frame.querySelector<HTMLButtonElement>('[data-team-step-key="polish"]')?.click()
    const toggle = await waitForFixtureElement<HTMLButtonElement>(
      frame,
      '[data-team-step-history-toggle]'
    )
    if (historyCallCount() !== 0) {
      throw new Error('History was queried while collapsed')
    }
    toggle.click()
    await waitForFixtureElement<HTMLElement>(frame, '[data-team-step-history-entry="1"]')
    if (historyCallCount() !== 1) {
      throw new Error(`Expected one history query on expand, got ${historyCallCount()}`)
    }
    if (
      lastHistoryArgs?.planId !== 'team_dashboard_flow' ||
      lastHistoryArgs?.stepKey !== 'polish' ||
      lastHistoryArgs?.runtimeSelector !== 'remote-host-fixture'
    ) {
      throw new Error('History query did not receive the board runtime selector')
    }
    const firstEntry = frame.querySelector<HTMLElement>('[data-team-step-history-entry="1"]')
    const secondEntry = frame.querySelector<HTMLElement>('[data-team-step-history-entry="2"]')
    if (
      firstEntry?.getAttribute('data-team-step-history-status') !== 'reworked' ||
      secondEntry?.getAttribute('data-team-step-history-status') !== 'superseded'
    ) {
      throw new Error('Historical rounds still displayed active or awaiting-review statuses')
    }
    const summary = frame.querySelector('[data-team-step-history-summary]')
    if (
      summary?.getAttribute('data-team-step-history-rounds') !== '3' ||
      summary?.getAttribute('data-team-step-history-reworks') !== '1' ||
      summary?.getAttribute('data-team-step-history-reruns') !== '1'
    ) {
      throw new Error('History summary did not show round, rework, and rerun counts')
    }
    window.dispatchEvent(new Event('fixture:bump-revision'))
    await waitForFixtureCondition(
      () =>
        (frame.querySelector('[data-team-step-history-entry="1"]')?.textContent ?? '').includes(
          'Revision re-check'
        ),
      'History did not refresh after the plan revision changed'
    )
    if (historyCallCount() !== 2) {
      throw new Error(`Expected a second history query after revision, got ${historyCallCount()}`)
    }
    const refreshedFirstEntry = frame.querySelector<HTMLElement>(
      '[data-team-step-history-entry="1"]'
    )
    refreshedFirstEntry?.querySelector<HTMLElement>('details summary')?.click()
    await waitForFixtureCondition(
      () => refreshedFirstEntry?.querySelector('details')?.hasAttribute('open') === true,
      'Report details did not expand'
    )
  },
  render: () => <HistoryFixtureBoard />
})
