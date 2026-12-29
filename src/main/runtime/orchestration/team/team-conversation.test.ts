import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import type { AgentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { agentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import { OrchestrationDb } from '../db/orchestration-db'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../terminal-authority/structured-sessions/structured-worker-identity'
import { teamConversations } from './team-conversation'
import { readTeamPlans } from './team-store'
import { writeTeamPlanInWorker } from './team-store-writes'
import { runTeamCommandInWorker } from './team-write-transactions'

const memberId = 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2'
const workspaceId = 'repo-1::worktree'
const team: RepoAgentTeam = {
  coordinator: { agent: 'codex', responsibility: 'review' },
  workers: [{ id: memberId, agent: 'codex', responsibility: 'execute' }]
}

let db: OrchestrationDb
let coordinator: ReturnType<typeof createOrcaSessionId>
let records: Map<string, AgentSessionConversationView>

function caller(): OrchestrationSessionCaller {
  return {
    address: 'term_coord',
    terminalHandle: 'term_coord',
    paneKey: null,
    orcaSessionId: coordinator,
    sessionId: coordinator,
    workspaceId
  }
}

function conversation(sessionId: string): AgentSessionConversationView {
  const base = agentSessionRecordFixture(
    agentSessionLeaseFixture({ sessionId, runtimeKind: 'native' })
  )
  return agentSessionConversationView({
    ...base,
    provider: 'codex',
    location: { ...base.location, workspaceId }
  })
}

function settle(
  taskId: string,
  handle: string,
  sessionId: string,
  status: 'completed' | 'dispatched',
  paneKey = mintStructuredWorkerPaneKey(sessionId)
): string {
  const { dispatch } = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER,
    taskId,
    startOptions: {},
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
  db.db.prepare('UPDATE dispatch_contexts SET status = ? WHERE id = ?').run(status, dispatch.id)
  return dispatch.id
}

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  coordinator = createOrcaSessionId(randomUUID)
  records = new Map([[coordinator, conversation(coordinator)]])
  const host = {
    deps: {
      store: {
        getConversation: (id: string) => records.get(id) ?? null,
        listConversations: () => [...records.values()],
        getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 此用例只读取宿主的会话存储。
  setStructuredAgentSessionHost(host as unknown as StructuredAgentSessionHost)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  structuredWorkerIdentities.clear()
  db.close()
})

it('lists only conversations the dispatcher would accept, dropping lost, busy, and superseded sources', () => {
  const plan = runTeamCommandInWorker(
    db,
    {
      operation: 'plan',
      requestId: randomUUID(),
      objective: 'reuse',
      steps: ['live', 'lost', 'busy', 'old'].map((key) => ({
        key,
        memberId,
        execution: 'fresh' as const,
        objective: key,
        dependsOn: [],
        acceptance: ['done']
      }))
    },
    caller(),
    team,
    randomUUID()
  ).plan
  const step = (key: string) => plan.steps.find((row) => row.key === key)!

  const liveSession = createOrcaSessionId(randomUUID)
  records.set(liveSession, conversation(liveSession))
  const liveDispatchId = settle(
    step('live').taskId,
    mintStructuredWorkerHandle(),
    liveSession,
    'completed'
  )

  // The scene's failure: the conversation has no durable record on this host.
  const lostSession = createOrcaSessionId(randomUUID)
  settle(step('lost').taskId, mintStructuredWorkerHandle(), lostSession, 'completed')

  // A newer Dispatch reused the terminal for different work: the settled conversation is busy.
  const busySession = createOrcaSessionId(randomUUID)
  records.set(busySession, conversation(busySession))
  const busyPane = mintStructuredWorkerPaneKey(busySession)
  settle(step('busy').taskId, mintStructuredWorkerHandle(), busySession, 'completed', busyPane)
  const newerTask = db.createTask({ runId: plan.runId, spec: 'newer work' }).id
  settle(
    newerTask,
    mintStructuredWorkerHandle(),
    createOrcaSessionId(randomUUID),
    'dispatched',
    busyPane
  )

  // A later Dispatch on the same terminal supersedes the older attempt's conversation.
  const oldSession = createOrcaSessionId(randomUUID)
  records.set(oldSession, conversation(oldSession))
  const oldHandle = mintStructuredWorkerHandle()
  const previousTask = db.createTask({ runId: plan.runId, spec: 'previous attempt' }).id
  settle(previousTask, oldHandle, oldSession, 'completed')
  const currentOldDispatchId = settle(step('old').taskId, oldHandle, oldSession, 'completed')
  const stored = readTeamPlans(db, coordinator).find((row) => row.id === plan.id)!
  stored.steps.find((row) => row.key === 'old')!.history = [
    { taskId: previousTask, status: 'completed' }
  ]
  writeTeamPlanInWorker(db, stored, 'test-history')
  const persisted = readTeamPlans(db, coordinator).find((row) => row.id === plan.id)!

  const listed = teamConversations(db, [persisted])
  expect(listed.map((row) => row.stepKey).sort()).toEqual(['live', 'old'])
  expect(listed.find((row) => row.stepKey === 'live')).toEqual({
    planId: plan.id,
    stepKey: 'live',
    memberId,
    taskId: persisted.steps.find((row) => row.key === 'live')!.taskId,
    dispatchId: liveDispatchId,
    sessionId: liveSession,
    topic: 'live'
  })
  expect(listed.find((row) => row.stepKey === 'old')?.dispatchId).toBe(currentOldDispatchId)
})
