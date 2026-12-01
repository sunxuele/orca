import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { createOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { TeamOperationInput } from '../../../../shared/rpc-contract/orchestration/team-params'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import { OrchestrationDb } from '../db/orchestration-db'
import { structuredWorkerProcessIncarnation } from '../terminal-authority/structured-sessions/structured-worker-incarnation'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerIdentities
} from '../terminal-authority/structured-sessions/structured-worker-identity'
import { resolveStructuredWorkerIdentity } from '../terminal-authority/structured-sessions/structured-worker-authority'
import { runTeamCommandInWorker } from './team-write-transactions'
import { writeTeamPlanInWorker } from './team-store-writes'

it('数据库线程没有会话宿主时仍能记录跨计划复用的来源派发', () => {
  const db = new OrchestrationDb(':memory:')
  const handle = mintStructuredWorkerHandle()
  try {
    const sessionId = createOrcaSessionId(randomUUID)
    const workerSessionId = createOrcaSessionId(randomUUID)
    const caller: OrchestrationSessionCaller = {
      address: 'term_coord',
      terminalHandle: 'term_coord',
      paneKey: null,
      orcaSessionId: sessionId,
      sessionId,
      workspaceId: 'repo::worktree'
    }
    const memberId = randomUUID()
    const team: RepoAgentTeam = {
      coordinator: { agent: 'codex', responsibility: '验收' },
      workers: [{ id: memberId, agent: 'dsh', responsibility: '执行' }]
    }
    const step = {
      key: 'work',
      memberId,
      objective: '执行任务',
      dependsOn: [],
      acceptance: ['通过']
    }
    const create = (input: Extract<TeamOperationInput, { operation: 'plan' }>['steps'][number]) =>
      runTeamCommandInWorker(
        db,
        { operation: 'plan', requestId: randomUUID(), objective: '验证复用', steps: [input] },
        caller,
        team,
        randomUUID()
      ).plan
    const source = create({ ...step, execution: 'fresh' })
    const { dispatch } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER,
      taskId: source.steps[0]!.taskId,
      startOptions: {},
      chatLineage: true
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle,
      paneKey: mintStructuredWorkerPaneKey(workerSessionId),
      processIncarnation: structuredWorkerProcessIncarnation(workerSessionId),
      worktreeId: caller.workspaceId,
      hostScope: JSON.stringify({ kind: 'local', hostId: 'local' }),
      setupState: 'succeeded',
      effects: [],
      terminalOwnership: 'created'
    })
    db.db
      .prepare(
        "UPDATE dispatch_contexts SET status = 'completed', assignee_orca_session_id = ? WHERE id = ?"
      )
      .run(workerSessionId, dispatch.id)
    source.steps[0]!.status = 'accepted'
    source.status = 'completed'
    writeTeamPlanInWorker(db, source, 'finalize')
    expect(resolveStructuredWorkerIdentity(handle, db)?.sessionId).toBe(workerSessionId)

    const continuation = create({
      ...step,
      execution: 'reuse',
      reusePlanId: source.id,
      reuseStepKey: step.key
    })
    expect(continuation.steps[0]).toMatchObject({
      execution: 'reuse',
      reuseDispatchId: dispatch.id,
      status: 'pending'
    })
  } finally {
    structuredWorkerIdentities.forget(handle)
    db.close()
  }
})
