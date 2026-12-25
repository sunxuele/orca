import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  createOrcaSessionId,
  type OrcaSessionId
} from '../../../../shared/agent-session/identity/orca-session-address'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import { TeamOperation } from '../../../../shared/rpc-contract/orchestration/team-params'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcContext } from '../../rpc/core'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { OrchestrationDb } from '../db/orchestration-db'
import { orchestrationDbWorker } from '../db/reader-worker/orchestration-reader-client'
import { keepPaneOpen } from '../db/worker-terminal/worker-bound-terminals'
import { writeWorkerPresence } from '../db/worker-presence/worker-presence-store'
import { OrchestrationError } from '../orchestration-error'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../terminal-authority/structured-sessions/structured-worker-identity'
import { readTeamPlans, type TeamPlan } from './team-store'
import { writeTeamPlanInWorker, writeTeamSessionBindingInWorker } from './team-store-writes'
import { runTeamCommandInWorker, runTeamReportInWorker } from './team-write-transactions'
import { callTeam, type TeamInspectResult } from './team-runtime'
import { startFreshRecoveredTeamStep } from './team-model-recovery-runtime'
import { teamStepPreamble } from './team-dispatch-prompt'

const mocks = vi.hoisted(() => ({
  startWorker: vi.fn(),
  stopWorkerAndHelpers: vi.fn(),
  readActingSessionRecord: vi.fn()
}))

vi.mock('../../rpc/methods/orchestration/worker/worker-start-method', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startWorker: mocks.startWorker
}))
vi.mock('../../rpc/methods/orchestration/worker/worker-stop', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  stopWorkerAndHelpers: mocks.stopWorkerAndHelpers
}))
vi.mock('../../rpc/orchestration/callers/orchestration-session-caller', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readActingSessionRecord: mocks.readActingSessionRecord
}))

const memberId = 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2'
const workspaceId = 'repo-1::worktree'

type PlanCommand = Extract<ReturnType<typeof TeamOperation.parse>, { operation: 'plan' }>
type InspectResult = TeamInspectResult

let db: OrchestrationDb
let coordinator: OrcaSessionId
let coordinatorContext: RpcContext
let team: RepoAgentTeam

function sessionCaller(session: OrcaSessionId): OrchestrationSessionCaller {
  return {
    address: 'term_coord',
    terminalHandle: 'term_coord',
    paneKey: null,
    orcaSessionId: session,
    sessionId: session,
    workspaceId
  }
}

function planCommand(keys: string[]): PlanCommand {
  const command = TeamOperation.parse({
    operation: 'plan',
    requestId: randomUUID(),
    objective: 'ship',
    steps: keys.map((key) => ({
      key,
      memberId,
      objective: key,
      dependsOn: [],
      acceptance: ['done']
    }))
  })
  if (command.operation !== 'plan') {
    throw new Error('expected plan')
  }
  return command
}

function createPlan(keys: string[]): TeamPlan {
  return runTeamCommandInWorker(
    db,
    planCommand(keys),
    sessionCaller(coordinator),
    team,
    randomUUID()
  ).plan
}

async function submitPlan(keys: string[]): Promise<TeamPlan> {
  const result = await callTeam(planCommand(keys), coordinatorContext)
  const planId =
    typeof result === 'object' && result !== null && 'planId' in result ? result.planId : undefined
  if (typeof planId !== 'string') {
    throw new Error('expected a plan result')
  }
  return readTeamPlans(db, coordinator).find((plan) => plan.id === planId)!
}

function inspectTeam(): Promise<InspectResult> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: team-runtime answers inspect with this shape.
  return callTeam({ operation: 'inspect' }, coordinatorContext) as Promise<InspectResult>
}

function stepOf(plans: readonly TeamPlan[], planId: string, key: string) {
  return plans.find((plan) => plan.id === planId)!.steps.find((step) => step.key === key)!
}

function workerContext(dispatchId: string): RpcContext {
  const dispatch = db.getDispatchContextById(dispatchId)!
  const session = createOrcaSessionId(randomUUID)
  return {
    runtime: coordinatorContext.runtime,
    orchestrationCaller: {
      ...sessionCaller(session),
      address: dispatch.assignee_handle!,
      terminalHandle: dispatch.assignee_handle!
    }
  }
}

function createCancelledRunningPlan(keys: string[]): TeamPlan {
  const plan = createPlan(keys)
  const current = readTeamPlans(db, coordinator).find((row) => row.id === plan.id)!
  current.steps[0]!.status = 'running'
  writeTeamPlanInWorker(db, current, 'test-start')
  const cancel = TeamOperation.parse({
    operation: 'cancel',
    requestId: randomUUID(),
    planId: current.id,
    expectedRevision: current.revision,
    reason: 'user cancelled'
  })
  if (cancel.operation !== 'cancel') {
    throw new Error('expected cancel')
  }
  runTeamCommandInWorker(db, cancel, sessionCaller(coordinator), null, randomUUID())
  return readTeamPlans(db, coordinator).find((row) => row.id === current.id)!
}

function createStructuredWorkerDispatch(taskId: string) {
  const sessionId = createOrcaSessionId(randomUUID)
  const handle = mintStructuredWorkerHandle()
  const paneKey = mintStructuredWorkerPaneKey(sessionId)
  const { dispatch } = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER,
    taskId,
    startOptions: {},
    runtimeEpoch: 'runtime_test',
    chatLineage: true
  })
  db.prepareStartingWorkerAuthority({
    dispatchId: dispatch.id,
    handle,
    paneKey,
    processIncarnation: structuredWorkerProcessIncarnation(sessionId),
    worktreeId: workspaceId,
    hostScope: JSON.stringify({ kind: 'local', hostId: 'local' }),
    setupState: 'succeeded',
    effects: [],
    terminalOwnership: 'created'
  })
  db.markWorkerDispatchReady(dispatch.id)
  return { dispatchId: dispatch.id, sessionId, paneKey, handle }
}

function installStructuredHost(
  interruptTurn: StructuredAgentSessionHost['mutations']['interruptTurn']
) {
  const currentWork: StructuredAgentSessionHost['currentWork'] = async () => null
  setStructuredAgentSessionHost({
    currentWork,
    mutations: { interruptTurn },
    deps: {
      store: {
        getConversation: () => null,
        listConversations: () => [],
        getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
      }
    }
  } as unknown as StructuredAgentSessionHost)
  return { currentWork, interruptTurn }
}

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  coordinator = createOrcaSessionId(randomUUID)
  team = {
    coordinator: { agent: 'codex', responsibility: 'review' },
    workers: [{ id: memberId, agent: 'codex', responsibility: 'execute', maxParallelSteps: 2 }]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scheduling path reads only these runtime methods.
  const runtime = {
    getOrchestrationDb: () => db,
    getRuntimeId: () => 'runtime_test',
    getStructuredAgentSessionCreateSupport: async () => ({ supported: true }),
    listRepos: () => [],
    notifyMessageArrived: () => undefined,
    ensureStructuredAgentSessionHost: async () => undefined,
    forgetStructuredSessionMail: () => undefined,
    getExactWorkerProviderSession: () => null,
    withdrawStaleChatMail: () => undefined
  } as unknown as RpcContext['runtime']
  coordinatorContext = { runtime, orchestrationCaller: sessionCaller(coordinator) }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the report path reads only the coordinator workspace from this record.
  const record = {
    sessionId: coordinator,
    provider: 'codex',
    location: { workspaceId, executionHostId: 'local' }
  } as unknown as AgentSessionRecord
  mocks.readActingSessionRecord.mockResolvedValue({ sessionId: coordinator, record })
  // Replace only the physical launch; admission, plan writes and dispatches stay real.
  mocks.startWorker.mockImplementation(async (args: { task?: string }) => {
    if (!args.task) {
      throw new Error('missing task')
    }
    const { dispatch } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER,
      taskId: args.task,
      startOptions: {},
      runtimeEpoch: 'runtime_test'
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: `term_${args.task}`,
      paneKey: `pane_${args.task}`,
      processIncarnation: 'pty-live:22222222-2222-4222-8222-222222222222',
      worktreeId: workspaceId,
      hostScope: JSON.stringify({ kind: 'local', hostId: 'local' }),
      setupState: 'succeeded',
      effects: [],
      terminalOwnership: 'created'
    })
    db.markWorkerDispatchReady(dispatch.id)
    return { dispatchId: dispatch.id }
  })
  vi.spyOn(orchestrationDbWorker(), 'writeTeam').mockImplementation(async (connection, write) => {
    if (!(connection instanceof OrchestrationDb)) {
      throw new Error('test expects an OrchestrationDb connection')
    }
    const teamDb = connection
    switch (write.op) {
      case 'writeSessionBinding':
        return writeTeamSessionBindingInWorker(teamDb, write.binding)
      case 'writePlan':
        writeTeamPlanInWorker(teamDb, write.plan, write.event)
        return { revision: write.plan.revision }
      case 'command':
        return runTeamCommandInWorker(
          teamDb,
          write.operation,
          write.caller,
          write.planTeam,
          write.fingerprint,
          write.carriedReworkReason
        )
      case 'report':
        return runTeamReportInWorker(
          teamDb,
          write.operation,
          write.caller,
          write.fingerprint,
          write.workerAutoReleaseEnabled
        )
      case 'remap':
        throw new Error('test scheduling must not remap')
    }
  })
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  structuredWorkerIdentities.clear()
  vi.restoreAllMocks()
  mocks.startWorker.mockReset()
  mocks.stopWorkerAndHelpers.mockReset()
  mocks.readActingSessionRecord.mockReset()
  db.close()
})

it('starts steps from two active plans and refills the freed slot after a report', async () => {
  writeTeamSessionBindingInWorker(db, {
    sessionId: coordinator,
    workspaceId,
    repoId: 'repo-1',
    provider: 'codex',
    mode: 'team',
    team
  })
  const first = await submitPlan(['a1', 'a2'])
  expect(mocks.startWorker).toHaveBeenCalledTimes(2)
  // The second plan is accepted while the first is still running; capacity is full.
  const second = await submitPlan(['b1'])
  expect(mocks.startWorker).toHaveBeenCalledTimes(2)

  const inspected = await inspectTeam()
  expect(stepOf(inspected.plans, first.id, 'a1').status).toBe('running')
  expect(stepOf(inspected.plans, first.id, 'a2').status).toBe('running')
  expect(stepOf(inspected.plans, second.id, 'b1').status).toBe('pending')

  const firstTask = stepOf(inspected.plans, first.id, 'a1').taskId
  const dispatch = getActiveDispatchForTask(db, firstTask)!
  await callTeam(
    {
      operation: 'report',
      requestId: randomUUID(),
      taskId: firstTask,
      outcome: 'succeeded',
      summary: 'a1 done',
      artifacts: []
    },
    workerContext(dispatch.id)
  )

  expect(mocks.startWorker).toHaveBeenCalledTimes(3)
  const after = readTeamPlans(db, coordinator)
  expect(stepOf(after, first.id, 'a1').status).toBe('awaitingReview')
  expect(stepOf(after, second.id, 'b1').status).toBe('running')
})

it('seals the failed dispatch, keeps its retained terminal, and starts one fresh attempt', async () => {
  const plan = createPlan(['a'])
  const step = plan.steps[0]!
  step.status = 'running'
  writeTeamPlanInWorker(db, plan, 'start')
  const { dispatch } = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER,
    taskId: step.taskId,
    startOptions: {}
  })
  db.prepareStartingWorkerAuthority({
    dispatchId: dispatch.id,
    handle: 'term_old',
    paneKey: 'pane_old',
    processIncarnation: 'process_old',
    worktreeId: workspaceId,
    hostScope: '{"kind":"local","hostId":"local"}',
    setupState: 'succeeded',
    effects: [],
    terminalOwnership: 'created'
  })
  writeWorkerPresence(db, dispatch.id, {
    presence: 'resting',
    generation: 1,
    fence: 'request:req_1',
    report: JSON.stringify({
      from: 'term_old',
      reason: 'errored',
      requestError: {
        text: '503 Service Unavailable: Request body buffering capacity is exhausted',
        facts: { requestId: 'req_1' }
      }
    }),
    reportedGeneration: null,
    reportedMailCount: null
  })
  const previousTaskId = step.taskId
  db.db
    .prepare("UPDATE tasks SET spec = json_set(spec, '$.reworkReason', ?) WHERE id = ?")
    .run('Keep the parser flag table single-sourced', previousTaskId)

  const result = await startFreshRecoveredTeamStep({
    runtime: coordinatorContext.runtime,
    planId: plan.id,
    stepKey: step.key,
    dispatchId: dispatch.id,
    generation: 1,
    fence: 'request:req_1',
    expectedRevision: plan.revision
  })

  expect(result.taskId).toBeTruthy()
  expect(result.taskId).not.toBe(previousTaskId)
  expect(mocks.startWorker).toHaveBeenCalledTimes(1)
  const after = readTeamPlans(db, coordinator).find((row) => row.id === plan.id)!
  expect(after.steps[0]).toMatchObject({ execution: 'fresh', attempt: 2, status: 'running' })
  expect(db.getTask(result.taskId!)?.parent_id).toBe(previousTaskId)
  expect(db.getDispatchContextById(dispatch.id)?.status).toBe('failed')
  expect(db.getWorkerDispatch(dispatch.id)?.state).toBe('abandoned')
  expect(db.getWorkerTerminalResourceByOwner(dispatch.id)?.release_state).toBe('retained')
  expect(db.getWorkerTerminalResourceByOwner(dispatch.id)?.worktree_id).toBe(workspaceId)
  const freshDispatch = getActiveDispatchForTask(db, result.taskId!)!
  const prompt = teamStepPreamble({
    db,
    taskId: result.taskId!,
    dispatchId: freshDispatch.id,
    taskSpec: db.getTask(result.taskId!)!.spec,
    cli: 'orca'
  })!
  expect(prompt).toContain('Rework requested for this attempt')
  expect(prompt).toContain('Keep the parser flag table single-sourced')
})

it('isolates a refused cancelled-worker stop and frees its slot only after settlement', async () => {
  const active = createPlan(['a1', 'a2'])
  const cancelled = createPlan(['c1'])
  const plan = readTeamPlans(db, coordinator).find((row) => row.id === cancelled.id)!
  plan.steps[0]!.status = 'running'
  writeTeamPlanInWorker(db, plan, 'test-start')
  const cancel = TeamOperation.parse({
    operation: 'cancel',
    requestId: randomUUID(),
    planId: plan.id,
    expectedRevision: plan.revision,
    reason: 'user cancelled'
  })
  if (cancel.operation !== 'cancel') {
    throw new Error('expected cancel')
  }
  runTeamCommandInWorker(db, cancel, sessionCaller(coordinator), null, randomUUID())
  const dispatch = db.createDispatchContext({
    taskId: plan.steps[0]!.taskId,
    assigneeHandle: 'term_cancelled',
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER
  })
  db.db.prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?").run(dispatch.id)
  mocks.stopWorkerAndHelpers.mockRejectedValue(new Error('terminal_kept_open'))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)

  const inspected = await inspectTeam()
  expect(mocks.stopWorkerAndHelpers).toHaveBeenCalledTimes(1)
  expect(mocks.startWorker).toHaveBeenCalledTimes(1)
  expect(stepOf(inspected.plans, active.id, 'a1').status).toBe('running')
  expect(stepOf(inspected.plans, active.id, 'a2').status).toBe('pending')
  expect(stepOf(inspected.plans, cancelled.id, 'c1').status).toBe('running')

  db.db.prepare("UPDATE dispatch_contexts SET status = 'completed' WHERE id = ?").run(dispatch.id)
  await inspectTeam()
  expect(mocks.startWorker).toHaveBeenCalledTimes(2)
  const after = readTeamPlans(db, coordinator)
  expect(stepOf(after, cancelled.id, 'c1').status).toBe('failed')
  expect(stepOf(after, active.id, 'a2').status).toBe('running')
})

it('retains a scheduled team worker for the coordinator and lets cancel stop it', async () => {
  writeTeamSessionBindingInWorker(db, {
    sessionId: coordinator,
    workspaceId,
    repoId: 'repo-1',
    provider: 'codex',
    mode: 'team',
    team
  })
  const plan = await submitPlan(['a'])
  const dispatch = getActiveDispatchForTask(db, plan.steps[0]!.taskId)!
  const resource = db.getWorkerTerminalResourceByOwner(dispatch.id)!
  expect(resource).toMatchObject({
    ownership_state: 'owned',
    release_state: 'retained',
    retained_reason: 'user_requested'
  })
  expect(db.getWorkerAutoCloseState(dispatch.assignee_pane_key!)).toBeNull()
  db.armWorkerTerminalAutoReleaseStatement(dispatch.id, 1_700_000_000_000)
  expect(db.claimDueWorkerTerminalAutoReleases(1_700_000_000_000 + 10 * 60_000)).toBe(0)
  expect(db.getWorkerTerminalResourceByOwner(dispatch.id)).toMatchObject({
    release_state: 'retained',
    retained_reason: 'user_requested',
    auto_release_at: null
  })

  mocks.stopWorkerAndHelpers.mockImplementation(async (_runtime, dispatchId: string) => {
    const begun = db.beginWorkerStop(dispatchId, 'runtime_test')
    if (begun.disposition === 'stopping') {
      db.settleWorkerStop(dispatchId)
    }
    return { dispatchId, state: 'stopped', alreadySettled: false, processAction: 'none' }
  })
  const current = readTeamPlans(db, coordinator).find((row) => row.id === plan.id)!
  const cancel = TeamOperation.parse({
    operation: 'cancel',
    requestId: randomUUID(),
    planId: current.id,
    expectedRevision: current.revision,
    reason: 'user cancelled'
  })
  if (cancel.operation !== 'cancel') {
    throw new Error('expected cancel')
  }
  runTeamCommandInWorker(db, cancel, sessionCaller(coordinator), null, randomUUID())
  const inspected = await inspectTeam()
  expect(stepOf(inspected.plans, plan.id, 'a').status).toBe('failed')
  expect(db.getWorkerDispatch(dispatch.id)?.state).toBe('stopped')
  expect(db.getDispatchContextById(dispatch.id)?.status).toBe('failed')
  expect(db.getWorkerTerminalResourceByOwner(dispatch.id)).toMatchObject({
    ownership_state: 'owned',
    release_state: 'retained',
    retained_reason: 'user_requested'
  })
})

it('interrupts a user-kept team worker in place and frees its cancel slot without closing its tab', async () => {
  team.workers[0]!.maxParallelSteps = 1
  writeTeamSessionBindingInWorker(db, {
    sessionId: coordinator,
    workspaceId,
    repoId: 'repo-1',
    provider: 'codex',
    mode: 'team',
    team
  })
  const cancelled = createCancelledRunningPlan(['c1'])
  const active = createPlan(['a1'])
  const worker = createStructuredWorkerDispatch(cancelled.steps[0]!.taskId)
  keepPaneOpen(db, worker.paneKey)
  expect(db.getWorkerTerminalResourceByOwner(worker.dispatchId)).toMatchObject({
    ownership_state: 'owned',
    release_state: 'retained',
    retained_reason: 'user_kept'
  })
  db.retainWorkerTerminalResource(worker.dispatchId)
  expect(db.getWorkerTerminalResourceByOwner(worker.dispatchId)).toMatchObject({
    ownership_state: 'owned',
    release_state: 'retained',
    retained_reason: 'user_kept'
  })
  const forgetMail = vi.fn()
  const notify = vi.fn()
  Object.assign(coordinatorContext.runtime, {
    forgetStructuredSessionMail: forgetMail,
    notifyMessageArrived: notify
  })
  const interruptTurn = vi.fn(async () => ({ cancelled: true, turnId: 'turn-1' }))
  const { currentWork } = installStructuredHost(interruptTurn)
  mocks.stopWorkerAndHelpers.mockRejectedValue(
    new OrchestrationError('terminal_kept_open', 'user kept this worker open')
  )

  const inspected = await inspectTeam()

  expect(interruptTurn).toHaveBeenCalledWith(worker.sessionId, currentWork)
  expect(db.getWorkerDispatch(worker.dispatchId)).toMatchObject({
    state: 'stopped',
    stage: 'process_stopped'
  })
  expect(db.getDispatchContextById(worker.dispatchId)).toMatchObject({
    status: 'failed',
    last_failure: 'stopped'
  })
  expect(db.getDispatchContextById(worker.dispatchId)?.capability_revoked_at).toBeTruthy()
  expect(db.getWorkerTerminalResourceByOwner(worker.dispatchId)).toMatchObject({
    ownership_state: 'owned',
    release_state: 'retained',
    retained_reason: 'user_kept'
  })
  expect(forgetMail).toHaveBeenCalledWith(worker.sessionId)
  expect(notify).toHaveBeenCalledWith(`dispatch:${worker.dispatchId}`, 'status')
  expect(stepOf(inspected.plans, cancelled.id, 'c1').status).toBe('failed')
  expect(stepOf(inspected.plans, active.id, 'a1').status).toBe('running')
  expect(mocks.startWorker).toHaveBeenCalledTimes(1)
})

const interruptionFailureCases: [
  string,
  StructuredAgentSessionHost['mutations']['interruptTurn']
][] = [
  ['refuses', async () => ({ cancelled: false, refusal: { turnMayOpen: true } })],
  [
    'throws',
    async () => {
      throw new Error('interrupt failed')
    }
  ]
]

it.each(interruptionFailureCases)(
  'keeps a user-kept team worker active when turn interruption %s without proving it stopped',
  async (_case, interrupt) => {
    team.workers[0]!.maxParallelSteps = 1
    writeTeamSessionBindingInWorker(db, {
      sessionId: coordinator,
      workspaceId,
      repoId: 'repo-1',
      provider: 'codex',
      mode: 'team',
      team
    })
    const cancelled = createCancelledRunningPlan(['c1'])
    const blocked = createPlan(['a1'])
    const worker = createStructuredWorkerDispatch(cancelled.steps[0]!.taskId)
    keepPaneOpen(db, worker.paneKey)
    const interruptTurn = vi.fn(interrupt)
    installStructuredHost(interruptTurn)
    mocks.stopWorkerAndHelpers.mockRejectedValue(
      new OrchestrationError('terminal_kept_open', 'user kept this worker open')
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const inspected = await inspectTeam()

    expect(interruptTurn).toHaveBeenCalledTimes(1)
    expect(db.getWorkerDispatch(worker.dispatchId)?.state).toBe('ready')
    expect(db.getDispatchContextById(worker.dispatchId)?.status).toBe('dispatched')
    expect(db.getWorkerTerminalResourceByOwner(worker.dispatchId)).toMatchObject({
      ownership_state: 'owned',
      release_state: 'retained',
      retained_reason: 'user_kept'
    })
    expect(stepOf(inspected.plans, cancelled.id, 'c1').status).toBe('running')
    expect(stepOf(inspected.plans, blocked.id, 'a1').status).toBe('pending')
    expect(mocks.startWorker).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  }
)

it('returns the frozen team only to a bound coordinator with no plans', async () => {
  writeTeamSessionBindingInWorker(db, {
    sessionId: coordinator,
    workspaceId,
    repoId: 'repo-1',
    provider: 'codex',
    mode: 'team',
    team
  })

  const empty = await inspectTeam()
  expect(empty).toEqual({ plans: [], conversations: [], team })

  const filtered = await callTeam(
    { operation: 'inspect', planId: 'missing-plan' },
    coordinatorContext
  )
  expect(filtered).toEqual({ plans: [], conversations: [] })

  const plan = await submitPlan(['a1'])
  const planned = await inspectTeam()
  expect(planned).not.toHaveProperty('team')
  expect(planned.plans).toMatchObject([{ id: plan.id, team }])
  expect(planned.conversations).toEqual([])
})

it('does not expose the frozen team to unbound, team-off, or worker callers', async () => {
  expect(await inspectTeam()).not.toHaveProperty('team')

  writeTeamSessionBindingInWorker(db, {
    sessionId: coordinator,
    workspaceId,
    repoId: 'repo-1',
    provider: 'codex',
    mode: 'none',
    team: null
  })
  expect(await inspectTeam()).not.toHaveProperty('team')

  const task = db.createTask({ runId: 'run_legacy_local', spec: 'worker work' })
  const worker = createStructuredWorkerDispatch(task.id)
  const workerCaller = workerContext(worker.dispatchId)
  const workerOrchestrationCaller = workerCaller.orchestrationCaller
  if (!workerOrchestrationCaller || workerOrchestrationCaller.kind === 'peer') {
    throw new Error('expected a worker session caller')
  }
  writeTeamSessionBindingInWorker(db, {
    sessionId: workerOrchestrationCaller.sessionId,
    workspaceId,
    repoId: 'repo-1',
    provider: 'codex',
    mode: 'team',
    team
  })
  const inspected = await callTeam({ operation: 'inspect' }, workerCaller)
  expect(inspected).not.toHaveProperty('team')
})
