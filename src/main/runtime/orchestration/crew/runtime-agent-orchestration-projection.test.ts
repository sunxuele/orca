import { expect, it } from 'vitest'
import { OrchestrationDb } from '../db/orchestration-db'
import '../db/contract-constants'
import '../db/dispatch-row-writer'
import '../db/attempt-outcome-projection'
import { createRootDispatch } from '../db/root-dispatch-test-fixture'
import { RuntimeAgentOrchestrationProjection } from './runtime-agent-orchestration-projection'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { testOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import type { AgentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  mintStructuredWorkerHandle,
  structuredWorkerProcessIncarnation
} from '../terminal-authority/structured-sessions/structured-worker-identity'

const COORDINATOR = testOrcaSessionId('11111111-1111-4111-8111-111111111111')
const WORKER = testOrcaSessionId('22222222-2222-4222-8222-222222222222')
const paneKey = (sessionId: string) =>
  structuredAgentSessionPaneKey(structuredAgentSessionTabId(sessionId), sessionId)

it('keeps a completed team worker under its coordinator after the presentation window', () => {
  const db = new OrchestrationDb(':memory:')
  const run = db.createRun({
    objective: 'durable team lineage',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: COORDINATOR
  })
  const task = db.createTask({ runId: run.id, spec: 'completed team step' })
  const workerHandle = mintStructuredWorkerHandle()
  const dispatch = createRootDispatch(
    db,
    task.id,
    workerHandle,
    paneKey(WORKER),
    undefined,
    structuredWorkerProcessIncarnation(WORKER)
  )
  const completedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
  db.db
    .prepare("UPDATE dispatch_contexts SET status = 'completed', completed_at = ? WHERE id = ?")
    .run(completedAt, dispatch.id)
  db.db.prepare("UPDATE tasks SET status = 'completed' WHERE id = ?").run(task.id)

  // The old Dispatch is no longer a recent presentation row, but its structured chat is still a row.
  expect(db.listSessionDispatchesForPresentation(Date.now())).toEqual([])
  expect(db.listSessionDispatchesForPresentation(Date.now(), [WORKER])).toMatchObject([
    { dispatch: { id: dispatch.id }, order: expect.any(Number) }
  ])

  const records = [COORDINATOR, WORKER].map((sessionId) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection reads only these durable identity fields here.
    return {
      sessionId,
      location: { executionHostId: 'local', wslDistro: null }
    } as unknown as AgentSessionConversationView
  })
  const projection = new RuntimeAgentOrchestrationProjection({
    getDb: () => db,
    getSessionRecords: () => ({
      getRecord: (sessionId) => records.find((record) => record.sessionId === sessionId) ?? null,
      listRecords: () => records
    }),
    getLeaves: () => [],
    getPtys: () => [],
    paneOf: () => ({ tabId: null, paneKey: null, recordedAtGraphSequence: 0 }),
    issueLeafHandle: () => '',
    issuePtyHandle: () => '',
    makePaneKey: () => '',
    getWorktreeId: () => null,
    getHandleForPaneKey: () => null,
    getPaneKey: () => null,
    getDispatchAuthority: () => null,
    getAgentStatusSnapshot: () => []
  })
  expect(projection.buildByPaneKey()?.[paneKey(WORKER)]).toMatchObject({
    taskId: task.id,
    dispatchId: dispatch.id,
    dispatchStatus: 'completed',
    parentPaneKey: paneKey(COORDINATOR)
  })

  const nextTask = db.createTask({ runId: run.id, spec: 'next team step' })
  const nextDispatch = createRootDispatch(
    db,
    nextTask.id,
    workerHandle,
    paneKey(WORKER),
    undefined,
    structuredWorkerProcessIncarnation(WORKER)
  )
  expect(projection.buildByPaneKey()?.[paneKey(WORKER)]).toMatchObject({
    taskId: nextTask.id,
    dispatchId: nextDispatch.id,
    dispatchStatus: 'dispatched',
    parentPaneKey: paneKey(COORDINATOR)
  })
  db.close()
})
