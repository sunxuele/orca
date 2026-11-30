import type { RpcContext } from '../../rpc/core'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import type { TeamOperationInput } from '../../../../shared/rpc-contract/orchestration/team-params'
import { stopWorkerAndHelpers } from '../../rpc/methods/orchestration/worker/worker-stop'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { runLifecycleWriteTransaction } from '../db/lifecycle-write-transaction-runner'
import { sessionCaller } from './team-authority'
import { createTeamPlan, requireCoordinatorPlan, changeTeamPlan } from './team-plan-transitions'
import { reconcileTeam, scheduleTeam } from './team-scheduler'
import {
  readTeamPlans,
  readTeamSessionBinding,
  writeTeamPlan,
  replayTeamRequest,
  rememberTeamRequest,
  teamPlanForTask,
  type TeamPlan
} from './team-store'
import type { OrchestrationDb } from '../db/orchestration-db'
import { captureReportedWorkerResumeSession } from '../../rpc/methods/orchestration/worker/follow-up/worker-resume-session-capture'
import { readActingSessionRecord } from '../../rpc/orchestration/callers/orchestration-session-caller'
import { resolveOrcaSessionParty } from '../addressing/orchestration-party'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { requirePlanTeam } from './team-session-binding'
import { teamConversations } from './team-conversation'

const queues = new WeakMap<OrchestrationDb, Promise<unknown>>()

/** 同一数据库的团队命令串行执行，避免验收和重跑同时改变依赖。 */
export async function callTeam(operation: TeamOperationInput, ctx: RpcContext) {
  const db = ctx.runtime.getOrchestrationDb()
  const previous = queues.get(db) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(() => executeTeam(operation, ctx))
  queues.set(db, next)
  try {
    return await next
  } finally {
    if (queues.get(db) === next) {
      queues.delete(db)
    }
  }
}

async function executeTeam(operation: TeamOperationInput, ctx: RpcContext) {
  const caller = sessionCaller(ctx)
  const db = ctx.runtime.getOrchestrationDb()
  let planTeam: RepoAgentTeam | null = null
  if (operation.operation === 'plan') {
    const { record } = await readActingSessionRecord(
      ctx.runtime,
      caller.sessionId,
      'orchestration.team'
    )
    planTeam = requireCoordinatorTeam(ctx.runtime, db, caller, record)
  }
  if (operation.operation === 'inspect') {
    const dispatch = db.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined)
    const plans = readTeamPlans(db).filter(
      (plan) =>
        (plan.sessionId === caller.sessionId ||
          plan.steps.some((step) => step.taskId === dispatch?.task_id)) &&
        (!operation.planId || plan.id === operation.planId)
    )
    for (const plan of plans) {
      reconcileTeam(db, plan)
      if (plan.sessionId === caller.sessionId) {
        await advanceTeam(plan, ctx)
      }
    }
    const owned = plans.filter((plan) => plan.sessionId === caller.sessionId)
    return { plans, conversations: teamConversations(db, owned) }
  }
  const fingerprint = JSON.stringify(operation)
  const replay = replayTeamRequest(db, operation.requestId, caller.sessionId, fingerprint)
  if (replay !== undefined) {
    for (const plan of readTeamPlans(db, caller.sessionId)) {
      await advanceTeam(plan, ctx)
    }
    return replay
  }
  if (operation.operation === 'report') {
    return reportTeam(operation, ctx, fingerprint)
  }
  const plan = runLifecycleWriteTransaction(db.db, 'team_command', () => {
    const current =
      operation.operation === 'plan'
        ? createTeamPlan(operation, ctx, caller, planTeam!)
        : requireCoordinatorPlan(operation, db, caller)
    if (operation.operation !== 'plan') {
      changeTeamPlan(operation, current, db)
    }
    writeTeamPlan(db, current, operation.operation)
    rememberTeamRequest(db, operation.requestId, caller.sessionId, fingerprint, {
      planId: current.id
    })
    return current
  })
  await advanceTeam(plan, ctx)
  return { planId: plan.id }
}

/** A coordinator's authority comes from its created session metadata, never from prompt text. */
function requireCoordinatorTeam(
  runtime: Pick<OrcaRuntimeService, 'listRepos'>,
  db: OrchestrationDb,
  caller: OrchestrationSessionCaller,
  record: AgentSessionRecord
): RepoAgentTeam {
  if (caller.sessionId !== record.sessionId) {
    throw new Error('The team caller does not match the verified session')
  }
  if (caller.workspaceId !== record.location.workspaceId) {
    throw new Error('The team caller does not match the session workspace')
  }
  const repoId = getRepoIdFromWorktreeId(record.location.workspaceId)
  return requirePlanTeam({
    binding: readTeamSessionBinding(db, caller.sessionId),
    sessionId: record.sessionId,
    workspaceId: record.location.workspaceId,
    provider: record.provider,
    // Sessions created before bindings keep their existing project team; saved plans need no re-resolution.
    legacyTeam: runtime.listRepos().find((repo) => repo.id === repoId)?.agentTeam ?? null
  })
}

async function advanceTeam(plan: TeamPlan, ctx: RpcContext) {
  const db = ctx.runtime.getOrchestrationDb()
  if (plan.status === 'cancelled') {
    for (const step of plan.steps) {
      const dispatch = getActiveDispatchForTask(db, step.taskId)
      if (dispatch) {
        await stopWorkerAndHelpers(ctx.runtime, dispatch.id, undefined)
      }
    }
  } else {
    await scheduleTeam(plan, ctx)
  }
}

function reportTeam(
  operation: Extract<TeamOperationInput, { operation: 'report' }>,
  ctx: RpcContext,
  fingerprint: string
) {
  const caller = sessionCaller(ctx)
  const db = ctx.runtime.getOrchestrationDb()
  const plan = teamPlanForTask(db, operation.taskId)
  const step = plan?.steps.find((row) => row.taskId === operation.taskId)
  const dispatch = db.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined)
  if (!plan || !step || plan.status !== 'active' || dispatch?.task_id !== step.taskId) {
    throw new Error('Only the current dispatched worker can report this step')
  }
  step.report = {
    outcome: operation.outcome,
    summary: operation.summary,
    artifacts: operation.artifacts
  }
  step.status = 'awaitingReview'
  const recipient = `run:${plan.runId}`
  runLifecycleWriteTransaction(db.db, 'team_report', () => {
    const settlement = db.settleWorkerReportInTransaction({
      taskId: step.taskId,
      dispatchId: dispatch.id,
      outcome: operation.outcome,
      result: JSON.stringify(step.report),
      structuredTeamReport: true
    })
    if (settlement.action !== 'settled') {
      throw new Error('Worker report settlement was refused')
    }
    writeTeamPlan(db, plan, 'report')
    rememberTeamRequest(db, operation.requestId, caller.sessionId, fingerprint, {
      planId: plan.id,
      status: step.status
    })
    db.insertMessage({
      from: caller.address,
      to: recipient,
      runId: plan.runId,
      senderDispatchId: dispatch.id,
      subject: `Team review required: ${step.key}`,
      type: 'status',
      body: JSON.stringify({
        planId: plan.id,
        stepKey: step.key,
        report: step.report,
        next: 'Inspect current revision and review this structured report.'
      })
    })
  })
  captureReportedWorkerResumeSession(ctx.runtime, db, dispatch.id)
  ctx.runtime.notifyMessageArrived(recipient, 'status')
  return { planId: plan.id, status: step.status }
}

/** 启动后恢复已持久化的计划，启动中断交由任务记录判定。 */
export function recoverTeamsSoon(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  current: () => boolean
) {
  queueMicrotask(() => {
    if (!current()) {
      return
    }
    for (const plan of readTeamPlans(db).filter((row) => row.status !== 'completed')) {
      void recoverTeam(runtime, plan, current).catch((error: unknown) => {
        console.warn('[team] plan recovery deferred', plan.id, error)
      })
    }
  })
}

async function recoverTeam(runtime: OrcaRuntimeService, plan: TeamPlan, current: () => boolean) {
  const { sessionId, record } = await readActingSessionRecord(
    runtime,
    plan.sessionId,
    'orchestration.team'
  )
  if (!current()) {
    return
  }
  await callTeam(
    { operation: 'inspect', planId: plan.id },
    {
      runtime,
      orchestrationCaller: {
        ...resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb()),
        sessionId,
        workspaceId: record.location.workspaceId
      }
    }
  )
}
