import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { formatOrcaSessionAddress } from '../../../../shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { teamWakeEventMessageId } from '../../../../shared/orchestration/team-wake-events'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { AGENT_SESSION_NOT_ATTACHED } from '../../../native-chat/agent-session-wire/operations/structured-agent-session-mutation-refusals'
import {
  HOST_TEST_NOW,
  HOST_TEST_THREAD
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import '../db/attempt-outcome-projection'
import '../db/contract-constants'
import type { OrchestrationDb } from '../db/orchestration-db'
import '../db/dispatch-row-writer'
import '../db/messages/mailbox-routing-page'
import { observeWorkerEnd } from '../workers/lifecycle/worker-exit-observation'
import { readSessionTasks } from '../../rpc/methods/orchestration/worker/session-worker-task-progress'
import { OrcaRuntimeService } from '../../orca-runtime'
import { callTeam } from './team-runtime'
import { readTeamDashboardPlans } from './team-dashboard-plans'
import { readTeamPlans } from './team-store'
import { writeTeamPlanInWorker } from './team-store-writes'
import { insertTeamWakeInTransaction } from './team-wake'
import { runTeamCommandInWorker } from './team-write-transactions'

const COORDINATOR = testOrcaSessionId('4a1f6c2e-8b3d-4e7a-9c15-0d2b6e8f1a37')
const WORKER = testOrcaSessionId('7e3b9d15-2c4a-4f86-a0b1-5c9e2d7f3b64')
const memberId = 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2'
const workspaceId = 'workspace-1'
const team: RepoAgentTeam = {
  coordinator: { agent: 'codex', responsibility: 'review' },
  workers: [{ id: memberId, agent: 'codex', responsibility: 'execute' }]
}

let directory: string
let db: OrchestrationDb
let rig: QueuedMessageTestRig
let runtime: Runtime

class Runtime extends OrcaRuntimeService {
  protected override orchestrationDbPath(): string {
    return join(directory, 'orchestration.sqlite')
  }

  /** This test exercises the startup mailbox repoint, not worker-dispatch mail scanning. */
  protected override continueRestoredWorkerMail(_db: OrchestrationDb): void {}

  stopMail(): void {
    this.mailPointerRepointScheduler.clear()
    this.stopRestoredMailRedrive()
  }

  observeEndedWorker(dispatch: Parameters<typeof observeWorkerEnd>[2]): void {
    observeWorkerEnd(
      db,
      'runtime-before-restart',
      dispatch,
      {
        fence: 'exit:before-restart',
        from: 'term_worker',
        error: 'Worker exited',
        options: { workerProcessExited: true },
        processExited: true,
        gone: { reason: 'exited', lastOutput: undefined }
      },
      this.workerTurnStopReportDeps
    )
  }
}

function coordinatorCaller(): OrchestrationSessionCaller {
  return {
    address: formatOrcaSessionAddress(COORDINATOR),
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: COORDINATOR,
    sessionId: COORDINATOR,
    workspaceId
  }
}

function workerCaller(): OrchestrationSessionCaller {
  return {
    address: 'term_worker',
    terminalHandle: 'term_worker',
    paneKey: null,
    orcaSessionId: WORKER,
    sessionId: WORKER,
    workspaceId
  }
}

function createPlan(): ReturnType<typeof runTeamCommandInWorker>['plan'] {
  return runTeamCommandInWorker(
    db,
    {
      operation: 'plan',
      requestId: randomUUID(),
      objective: 'ship it',
      steps: [
        {
          key: 'build',
          memberId,
          execution: 'fresh',
          objective: 'build it',
          dependsOn: [],
          acceptance: ['built']
        }
      ]
    },
    coordinatorCaller(),
    team,
    randomUUID()
  ).plan
}

function startWorkerDispatch(plan: ReturnType<typeof createPlan>): string {
  const dispatch = db.createDispatchContext({
    taskId: plan.steps[0]!.taskId,
    assigneeHandle: 'term_worker',
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER
  })
  db.db.prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?").run(dispatch.id)
  return dispatch.id
}

function report(
  plan: ReturnType<typeof createPlan>,
  input: {
    outcome?: 'succeeded' | 'failed'
    summary?: string
    artifacts?: { path: string; description: string }[]
  } = {}
) {
  return callTeam(
    {
      operation: 'report',
      requestId: randomUUID(),
      taskId: plan.steps[0]!.taskId,
      outcome: input.outcome ?? 'succeeded',
      summary: input.summary ?? 'built and verified',
      artifacts: input.artifacts ?? []
    },
    { runtime, orchestrationCaller: workerCaller() }
  )
}

async function providerTurn(id: string, state: 'running' | 'completed'): Promise<void> {
  const journal = rig.host.collaboratorsForTests().sessions.get(COORDINATOR)!.journal
  const fence = rig.host.deps.store.getConversation(COORDINATOR)?.currentFence ?? 1
  await journal.appendItem(
    { provider: 'codex', threadId: HOST_TEST_THREAD, turnId: `turn-of-${id}`, ordinal: 0 },
    {
      kind: 'turn',
      turnId: `turn-of-${id}`,
      startedAt: HOST_TEST_NOW,
      userItemId: agentJournalSubmissionKey(id),
      ...(state === 'running' ? { state } : { state, completedAt: HOST_TEST_NOW })
    },
    { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
}

type DispatchCall = (typeof rig.dispatch.mock.calls)[number]

function dispatchedReviewCalls(): DispatchCall[] {
  return rig.dispatch.mock.calls.filter((call) =>
    JSON.stringify(call[0]?.body ?? '').includes('Team review required')
  )
}

function dispatchedText(call: DispatchCall | undefined): string {
  return (call?.[0].body.blocks ?? [])
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-team-wake-'))
  rig = await createQueuedMessageTestRig({ restartable: true, sessionId: COORDINATOR })
  setStructuredAgentSessionHost(rig.host)
  await rig.store.setSessionTabVisibility(COORDINATOR, true)
  runtime = new Runtime()
  vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockResolvedValue()
  db = runtime.getOrchestrationDb()
})

afterEach(async () => {
  runtime?.stopMail()
  await runtime?.maintainOrchestrationDbForQuit(false)
  setStructuredAgentSessionHost(null)
  await rig?.dispose()
  db?.close()
  await rm(directory, { recursive: true })
  vi.restoreAllMocks()
})

it('projects ordinary plan progress without mail, then wakes the idle coordinator for a report and review/finalize', async () => {
  const plan = createPlan()
  startWorkerDispatch(plan)
  // The renderer's session projection reads the plan, not a progress mail.
  expect(readSessionTasks({ getOrchestrationDb: () => db }, COORDINATOR)).toMatchObject([
    { id: plan.steps[0]!.taskId, status: 'pending' }
  ])
  plan.steps[0]!.status = 'running'
  writeTeamPlanInWorker(db, plan, 'start')
  expect(readSessionTasks({ getOrchestrationDb: () => db }, COORDINATOR)).toMatchObject([
    { id: plan.steps[0]!.taskId, status: 'running' }
  ])
  expect(readTeamDashboardPlans(db).find((row) => row.planId === plan.id)?.progress.running).toBe(1)
  expect(db.getUnreadRunMailbox(plan.runId, 100)).toHaveLength(0)

  await report(plan, {
    artifacts: [{ path: 'dist/app.js', description: 'bundle output' }]
  })
  await eventually(() => expect(dispatchedReviewCalls()).toHaveLength(1))
  const reviewText = dispatchedText(dispatchedReviewCalls()[0])
  expect(reviewText).toContain('Team review required: build')
  expect(reviewText).toContain(`{"operation":"inspect","planId":"${plan.id}"}`)
  expect(reviewText).toContain('decision accept or rework')
  expect(reviewText).not.toContain('built and verified')
  expect(reviewText).not.toContain('dist/app.js')
  expect(reviewText).not.toContain('Status never wakes')
  expect(reviewText).not.toContain('[Reply:')
  const call = dispatchedReviewCalls()[0]![0]
  await rig.settleAccepted(call.clientMessageId, 'working')
  const messageId = teamWakeEventMessageId({ kind: 'review', taskId: plan.steps[0]!.taskId })
  await eventually(() => expect(db.getMessageById(messageId)?.read).toBe(1))
  const wakeRow = db.getMessageById(messageId)!
  expect(wakeRow.body).toBe('')
  expect(JSON.parse(wakeRow.payload!)).toMatchObject({
    teamPlanId: plan.id,
    stepKey: 'build',
    taskId: plan.steps[0]!.taskId,
    kind: 'review'
  })

  // Re-emitting the same attempt event reuses its row instead of enqueuing again.
  const persisted = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!
  expect(
    insertTeamWakeInTransaction(db, persisted, persisted.steps[0]!, {
      kind: 'review',
      stepKey: 'build',
      from: 'term_worker',
      subject: 'Team review required: build',
      body: '{}'
    })?.messageId
  ).toBe(messageId)
  expect(db.getAllMessagesForHandle(`run:${plan.runId}`)).toHaveLength(1)

  const overview = await callTeam(
    { operation: 'inspect', view: 'summary' },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  expect(overview).toMatchObject({
    plans: [{ id: plan.id, revision: persisted.revision, steps: [{ status: 'awaitingReview' }] }]
  })
  expect(overview).not.toHaveProperty('plans.0.steps.0.report')
  expect(overview).not.toHaveProperty('plans.0.steps.0.history')
  const inspected = await callTeam(
    { operation: 'inspect', planId: plan.id },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  const awaiting = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!
  expect(inspected).toMatchObject({
    plans: [
      {
        id: awaiting.id,
        revision: awaiting.revision,
        team,
        objective: 'ship it',
        steps: [
          {
            key: 'build',
            memberId,
            execution: 'fresh',
            objective: 'build it',
            acceptance: ['built'],
            dependsOn: [],
            taskId: awaiting.steps[0]!.taskId,
            attempt: 1,
            status: 'awaitingReview',
            report: {
              outcome: 'succeeded',
              summary: 'built and verified',
              artifacts: [{ path: 'dist/app.js', description: 'bundle output' }]
            }
          }
        ]
      }
    ]
  })
  expect(inspected).not.toHaveProperty('plans.0.steps.0.history')
  expect(inspected).not.toHaveProperty('plans.0.steps.0.review')
  expect(awaiting.steps[0]?.status).toBe('awaitingReview')
  expect(awaiting.steps[0]?.report).toEqual({
    outcome: 'succeeded',
    summary: 'built and verified',
    artifacts: [{ path: 'dist/app.js', description: 'bundle output' }]
  })
  const full = await callTeam(
    { operation: 'inspect', planId: plan.id, view: 'full' },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  expect(full).toMatchObject({ plans: [awaiting] })
  await callTeam(
    {
      operation: 'review',
      requestId: randomUUID(),
      planId: plan.id,
      expectedRevision: awaiting.revision,
      stepKey: 'build',
      decision: 'accept',
      reason: 'verified'
    },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  const reviewed = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!
  await callTeam(
    {
      operation: 'finalize',
      requestId: randomUUID(),
      planId: plan.id,
      expectedRevision: reviewed.revision,
      summary: 'shipped'
    },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  expect(readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)?.status).toBe('completed')
  expect(readTeamDashboardPlans(db).find((row) => row.planId === plan.id)?.progress.accepted).toBe(
    1
  )
})

it('queues the report wake while the coordinator is working', async () => {
  const plan = createPlan()
  startWorkerDispatch(plan)
  const working = await rig.workingSend()
  await rig.settleAccepted(working, 'working')
  await providerTurn(working, 'running')
  await eventually(() => expect(rig.host.readStatusSummary(COORDINATOR)?.status).toBe('working'))

  const hostSend = rig.host.send.bind(rig.host)
  const outcomes: unknown[] = []
  vi.spyOn(rig.host, 'send').mockImplementation(async (...args) => {
    const result = await hostSend(...args)
    outcomes.push(result)
    return result
  })
  await report(plan)
  // The busy report starts no turn; its card is queued by the chat's own queue.
  expect(dispatchedReviewCalls()).toHaveLength(0)
  await eventually(() => expect(outcomes.length).toBe(1))
  expect(outcomes[0]).toMatchObject({
    ok: true,
    value: { queued: { state: 'waiting' } }
  })
  const messageId = teamWakeEventMessageId({ kind: 'review', taskId: plan.steps[0]!.taskId })
  expect(db.getMessageById(messageId)?.read).toBe(0)

  // Completing the old provider turn drains the chat's own queue; no delivery or read is forced.
  await providerTurn(working, 'completed')
  await eventually(() => expect(dispatchedReviewCalls()).toHaveLength(1))
  const delivered = dispatchedReviewCalls()[0]![0]
  expect(delivered.clientMessageId).not.toBe(working)
  await rig.settleAccepted(delivered.clientMessageId, 'working')
  await eventually(() => expect(db.getMessageById(messageId)?.read).toBe(1))
})

it('restores a committed undelivered report through the real startup entry after reopening the file db', async () => {
  const plan = createPlan()
  startWorkerDispatch(plan)
  const send = vi
    .spyOn(rig.host, 'send')
    .mockResolvedValue({ ok: false, refusal: AGENT_SESSION_NOT_ATTACHED })
  await report(plan)
  expect(db.getUnreadRunMailbox(plan.runId, 100)).toHaveLength(1)
  runtime.stopMail()
  await runtime.maintainOrchestrationDbForQuit(false)
  db.close()

  send.mockRestore()
  runtime = new Runtime()
  vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockResolvedValue()
  db = runtime.getOrchestrationDb()
  await eventually(() => expect(dispatchedReviewCalls()).toHaveLength(1))
  const call = dispatchedReviewCalls()[0]![0]
  await rig.settleAccepted(call.clientMessageId, 'working')
  const messageId = teamWakeEventMessageId({ kind: 'review', taskId: plan.steps[0]!.taskId })
  await eventually(() => expect(db.getMessageById(messageId)?.read).toBe(1))
  runtime.deliverPendingMessagesForHandle(`run:${plan.runId}`)
  await setImmediate()
  expect(dispatchedReviewCalls()).toHaveLength(1)
})

it('wakes an idle coordinator through the existing lost-worker report and does not duplicate on reconcile', async () => {
  const plan = createPlan()
  plan.steps[0]!.status = 'running'
  writeTeamPlanInWorker(db, plan, 'start')
  const dispatchId = startWorkerDispatch(plan)
  const dispatch = db.getDispatchContextById(dispatchId)!
  runtime.observeEndedWorker(dispatch)
  await eventually(() =>
    expect(
      rig.dispatch.mock.calls.some((call) =>
        JSON.stringify(call[0]?.body ?? '').includes('Worker exited')
      )
    ).toBe(true)
  )
  const before = db.getUnreadRunMailbox(plan.runId, 100, ['escalation'])
  expect(before).toHaveLength(1)

  await import('./team-scheduler').then(({ reconcileTeam }) =>
    reconcileTeam(
      db,
      readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!,
      runtime
    )
  )
  const step = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!.steps[0]!
  expect(step.status).toBe('failed')
  expect(db.getUnreadRunMailbox(plan.runId, 100, ['escalation'])).toHaveLength(1)
})

async function failedWakeText() {
  const findWake = () =>
    rig.dispatch.mock.calls.find((call) => dispatchedText(call).includes('Team step failed: build'))
  await eventually(() => expect(findWake()).toBeDefined())
  return dispatchedText(findWake())
}

it('keeps worker-reported failure details available only on the plan', async () => {
  const plan = createPlan()
  startWorkerDispatch(plan)
  await report(plan, { outcome: 'failed', summary: 'package build broke' })
  expect(await failedWakeText()).not.toContain('package build broke')
  const inspected = await callTeam(
    { operation: 'inspect', planId: plan.id },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  expect(inspected).toMatchObject({
    plans: [
      {
        steps: [
          {
            status: 'awaitingReview',
            report: { outcome: 'failed', summary: 'package build broke' }
          }
        ]
      }
    ]
  })
})

it('escalates a step that cannot start and wakes the coordinator', async () => {
  const plan = createPlan()
  vi.spyOn(runtime, 'getStructuredAgentSessionCreateSupport').mockResolvedValue({
    supported: false
  })
  await callTeam({ operation: 'inspect' }, { runtime, orchestrationCaller: coordinatorCaller() })
  const failed = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!
  expect(failed.steps[0]?.status).toBe('failed')
  expect(failed.steps[0]?.error).toBe(
    'This member cannot start a structured chat on the project execution host'
  )
  const mail = db.getUnreadRunMailbox(plan.runId, 100, ['escalation'])
  expect(mail).toMatchObject([{ subject: 'Team step failed: build', priority: 'high', body: '' }])
  expect(JSON.parse(mail[0]!.payload!)).toMatchObject({
    teamPlanId: plan.id,
    stepKey: 'build',
    taskId: plan.steps[0]!.taskId,
    kind: 'failed'
  })
  const failedText = await failedWakeText()
  expect(failedText).not.toContain(
    'This member cannot start a structured chat on the project execution host'
  )
  expect(failedText).not.toContain('Status never wakes')
})

it('retires a replaced attempt wake so a recovery replay cannot review it again', async () => {
  const plan = createPlan()
  startWorkerDispatch(plan)
  const send = vi
    .spyOn(rig.host, 'send')
    .mockResolvedValue({ ok: false, refusal: AGENT_SESSION_NOT_ATTACHED })
  await report(plan)
  send.mockRestore()
  const messageId = teamWakeEventMessageId({ kind: 'review', taskId: plan.steps[0]!.taskId })
  expect(db.getMessageById(messageId)?.read).toBe(0)

  const current = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!
  vi.spyOn(runtime, 'getStructuredAgentSessionCreateSupport').mockResolvedValue({
    supported: false
  })
  const withdraw = vi.spyOn(runtime, 'withdrawStaleChatMail')
  await callTeam(
    {
      operation: 'rerun',
      requestId: randomUUID(),
      planId: current.id,
      expectedRevision: current.revision,
      stepKey: 'build'
    },
    { runtime, orchestrationCaller: coordinatorCaller() }
  )
  expect(withdraw).toHaveBeenCalledWith([`run:${plan.runId}`])
  const rerun = readTeamPlans(db, COORDINATOR).find((row) => row.id === plan.id)!
  expect(rerun.steps[0]!.taskId).not.toBe(plan.steps[0]!.taskId)
  expect(db.getMessageById(messageId)?.read).toBe(1)

  runtime.deliverPendingMessagesForHandle(`run:${plan.runId}`)
  await setImmediate()
  expect(dispatchedReviewCalls()).toHaveLength(0)
})
