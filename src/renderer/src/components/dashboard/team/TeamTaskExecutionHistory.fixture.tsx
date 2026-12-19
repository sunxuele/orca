import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  TeamDashboardPlan,
  TeamDashboardRevealArgs,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTasksBoard } from './TeamTasksBoard'
import {
  executionHistory,
  executionPlan,
  verifyStep,
  waitingHistory,
  waitingPlan,
  workspace
} from './team-task-execution-history-fixture-data'

let historyCalls = 0
let lastHistoryArgs: { planId?: string; stepKey?: string; runtimeSelector?: string } | null = null
let openedSessions: TeamDashboardRevealArgs[] = []
let currentHistory: TeamStepHistoryEntry[] = []

async function waitForFixtureElement<T extends Element>(
  frame: HTMLElement,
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

function lastOpenedSession(): TeamDashboardRevealArgs | undefined {
  return openedSessions.at(-1)
}

function ExecutionHistoryBoard({
  plan,
  onOpenSession
}: {
  plan: TeamDashboardPlan
  onOpenSession: (args: TeamDashboardRevealArgs) => void
}): React.JSX.Element {
  return (
    <div className="flex min-h-[840px] w-full flex-col bg-background text-foreground">
      <TeamTasksBoard
        plans={[plan]}
        workspaces={[workspace]}
        loading={false}
        error={false}
        onRefresh={() => {}}
        onOpenSession={onOpenSession}
        runtimeSelector="remote-host-fixture"
      />
    </div>
  )
}

function executionFixture(input: {
  plan: TeamDashboardPlan
  history: TeamStepHistoryEntry[]
  interact: (frame: HTMLElement) => Promise<void>
}) {
  return defineFixture({
    width: 1180,
    setup: () => {
      historyCalls = 0
      lastHistoryArgs = null
      openedSessions = []
      currentHistory = input.history
      Reflect.set(window.api, 'dashboard', {
        getTeamStepHistory: (args: {
          planId?: string
          stepKey?: string
          runtimeSelector?: string
        }) => {
          historyCalls += 1
          lastHistoryArgs = args
          return Promise.resolve(currentHistory)
        }
      })
    },
    render: () => (
      <ExecutionHistoryBoard
        plan={input.plan}
        onOpenSession={(args) => {
          openedSessions.push(args)
        }}
      />
    ),
    interact: input.interact
  })
}

async function openHistory(frame: HTMLElement, stepKey: string): Promise<HTMLElement> {
  frame.querySelector<HTMLButtonElement>(`[data-team-step-key="${stepKey}"]`)?.click()
  const toggle = await waitForFixtureElement<HTMLButtonElement>(
    frame,
    '[data-team-step-history-toggle]'
  )
  toggle.click()
  return waitForFixtureElement<HTMLElement>(frame, '[data-team-step-history-summary]')
}

export const executionHistoryCollapsed = executionFixture({
  plan: executionPlan,
  history: executionHistory,
  interact: async (frame) => {
    const card = await waitForFixtureElement<HTMLElement>(frame, '[data-team-step-key="verify"]')
    const cardRound = card.querySelector('[data-team-step-round]')
    if (
      cardRound?.getAttribute('data-team-step-round') !== '2' ||
      !cardRound.textContent?.includes('2')
    ) {
      throw new Error('Step card did not use executionNumber for the round badge')
    }
    const summary = await openHistory(frame, 'verify')
    const detail = await waitForFixtureElement<HTMLElement>(
      frame,
      '[data-team-step-detail="verify"]'
    )
    const detailRound = detail.querySelector('[data-team-step-round]')
    if (
      detailRound?.getAttribute('data-team-step-round') !== '2' ||
      !detailRound.textContent?.includes('2')
    ) {
      throw new Error('Step detail did not use executionNumber for the round badge')
    }
    if (!summary.textContent?.includes('worker-2') || !summary.textContent?.includes('codex')) {
      throw new Error('History summary did not use the step role and agent')
    }
    if (
      !frame
        .querySelector('[data-team-step-history="verify"]')
        ?.textContent?.includes(verifyStep.objective)
    ) {
      throw new Error('History summary did not use the step objective')
    }
    if (
      summary.getAttribute('data-team-step-history-rounds') !== '2' ||
      summary.getAttribute('data-team-step-history-reworks') !== '1' ||
      summary.getAttribute('data-team-step-history-reruns') !== '0' ||
      summary.getAttribute('data-team-step-history-scheduled') !== '5'
    ) {
      throw new Error('History summary did not separate execution rounds from scheduling changes')
    }
    const first = await waitForFixtureElement<HTMLElement>(
      frame,
      '[data-team-step-history-entry="1"]'
    )
    const second = await waitForFixtureElement<HTMLElement>(
      frame,
      '[data-team-step-history-entry="2"]'
    )
    if (
      first.getAttribute('data-team-step-history-attempt') !== '6' ||
      second.getAttribute('data-team-step-history-attempt') !== '7' ||
      second.getAttribute('data-team-step-history-kind') !== 'rework'
    ) {
      throw new Error(
        'History rounds were not continuously numbered after excluding scheduling rows'
      )
    }
    if (!first.textContent?.includes('Replaced after rework request')) {
      throw new Error('Recorded termination reason is missing from history details')
    }
    if (!first.querySelector('time[datetime="2026-01-01T08:06:05.000Z"]')) {
      throw new Error('Recorded actual start time is missing from history details')
    }
    if (!first.textContent?.includes('Separate real executions from scheduling changes')) {
      throw new Error('Historical review reason is not visible')
    }
    first.querySelector<HTMLElement>('details summary')?.click()
    await waitForFixtureCondition(
      () => first.querySelector('details')?.hasAttribute('open') === true,
      'Historical report details did not expand'
    )
    if (!first.textContent?.includes('First verification pass found scheduling rows')) {
      throw new Error('Historical report summary is not visible')
    }
    first.querySelector<HTMLButtonElement>('button')?.click()
    if (
      lastOpenedSession()?.worktreeId !== workspace.worktreeId ||
      lastOpenedSession()?.sessionId !== 'worker-session-verify-round-1'
    ) {
      throw new Error('Historical execution did not open its own worker session')
    }
    second.querySelector<HTMLButtonElement>('button')?.click()
    if (lastOpenedSession()?.sessionId !== 'worker-session-verify-round-2') {
      throw new Error('Current executed round did not open its own worker session')
    }
    const detailButton = detail.querySelector<HTMLButtonElement>('[data-team-step-current-session]')
    detailButton?.click()
    if (lastOpenedSession()?.sessionId !== 'worker-session-verify-round-2') {
      throw new Error('Step detail current session button did not open the current worker session')
    }
    const scheduleToggle = frame.querySelector<HTMLButtonElement>(
      '[data-team-step-scheduling-toggle]'
    )
    if (
      !scheduleToggle ||
      scheduleToggle.getAttribute('aria-expanded') !== 'false' ||
      scheduleToggle.getAttribute('data-team-step-scheduling-count') !== '5' ||
      !scheduleToggle.textContent?.includes('5')
    ) {
      throw new Error('Scheduling changes were not shown as a collapsed section')
    }
    if (frame.querySelector('[data-team-step-scheduling]')) {
      throw new Error('Scheduling changes should be collapsed by default')
    }
    if (
      historyCalls !== 1 ||
      lastHistoryArgs?.planId !== executionPlan.planId ||
      lastHistoryArgs?.stepKey !== 'verify' ||
      lastHistoryArgs?.runtimeSelector !== 'remote-host-fixture'
    ) {
      throw new Error('History was not loaded on demand with the remote runtime selector')
    }
  }
})

export const schedulingExpanded = executionFixture({
  plan: executionPlan,
  history: executionHistory,
  interact: async (frame) => {
    await openHistory(frame, 'verify')
    const scheduleToggle = await waitForFixtureElement<HTMLButtonElement>(
      frame,
      '[data-team-step-scheduling-toggle]'
    )
    scheduleToggle.click()
    await waitForFixtureElement(frame, '[data-team-step-scheduling]')
    const scheduledEntries = [
      ...frame.querySelectorAll<HTMLElement>('[data-team-step-scheduling-entry]')
    ]
    if (scheduledEntries.length !== 5) {
      throw new Error(`Expected five scheduling changes, got ${scheduledEntries.length}`)
    }
    if (
      scheduledEntries.some(
        (entry) =>
          entry.getAttribute('data-team-step-scheduling-status') !== 'pending' ||
          !entry.textContent?.trim()
      )
    ) {
      throw new Error('Scheduling changes were not labeled as not dispatched')
    }
    const firstScheduled = scheduledEntries[0]
    const lastScheduled = scheduledEntries.at(-1)
    if (
      firstScheduled?.getAttribute('data-team-step-scheduling-waits-for') !== 'implement' ||
      firstScheduled.getAttribute('data-team-step-scheduling-reset-by') !== 'implement'
    ) {
      throw new Error('Scheduling change details are missing waiting dependency or source')
    }
    if (lastScheduled?.getAttribute('data-team-step-scheduling-reset-by')) {
      throw new Error('Scheduling change displayed an unrecorded reset source')
    }
  }
})

export const currentPendingWait = executionFixture({
  plan: waitingPlan,
  history: waitingHistory,
  interact: async (frame) => {
    const card = await waitForFixtureElement<HTMLElement>(frame, '[data-team-step-key="wait"]')
    if (card.querySelector('[data-team-step-round]')) {
      throw new Error('Pending step card showed a round for an unassigned attempt')
    }
    const summary = await openHistory(frame, 'wait')
    const detail = await waitForFixtureElement<HTMLElement>(frame, '[data-team-step-detail="wait"]')
    if (detail.querySelector('[data-team-step-round]')) {
      throw new Error('Pending step detail showed a round for an unassigned attempt')
    }
    if (
      summary.getAttribute('data-team-step-history-rounds') !== '0' ||
      summary.getAttribute('data-team-step-history-reworks') !== '0' ||
      summary.getAttribute('data-team-step-history-reruns') !== '0' ||
      summary.getAttribute('data-team-step-history-scheduled') !== '0'
    ) {
      throw new Error('Current pending waiting state was counted as execution or reset')
    }
    if (
      frame.querySelector('[data-team-step-scheduling-toggle]') ||
      frame.querySelector('[data-team-step-scheduling-reset-by]') ||
      frame.querySelector('[data-team-step-history-entry]')
    ) {
      throw new Error('Current pending waiting state was presented as a historical reset')
    }
  }
})
