import { z } from 'zod'
import type { RpcContext } from '../../rpc/core'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import type { TeamOperationInput } from '../../../../shared/rpc-contract/orchestration/team-params'
import { stopWorkerAndHelpers } from '../../rpc/methods/orchestration/worker/worker-stop'
import { settleKeptOpenWorkerInPlace } from '../../rpc/methods/orchestration/worker/stop/kept-open-worker-stop'
import { OrchestrationError } from '../orchestration-error'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { orchestrationDbWorker } from '../db/reader-worker/orchestration-reader-client'
import { revokeAgentSessionPublicationFences } from '../../agent-session/agent-session-publication-fence'
import { sessionCaller } from './team-authority'
import { reconcileTeam, scheduleTeam } from './team-scheduler'
import {
  readTeamPlans,
  readTeamSessionBinding,
  replayTeamRequest,
  TeamPlanState,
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
import {
  boundTeamForSession,
  projectTeamPlanForReview,
  summarizeTeamInspect
} from './team-inspect-summary'

export type TeamInspectResult = {
  plans: TeamPlan[]
  conversations: ReturnType<typeof teamConversations>
  /** 已绑定主控在无 planId 摘要中取回冻结名单；完整查看只在尚无计划时附加。 */
  team?: RepoAgentTeam
}

const queues = new WeakMap<OrchestrationDb, Promise<unknown>>()

export async function runQueuedTeam<T>(db: OrchestrationDb, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(db) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(run)
  queues.set(db, next)
  try {
    return await next
  } finally {
    if (queues.get(db) === next) {
      queues.delete(db)
    }
  }
}

/** 同一数据库的团队命令串行执行，避免验收和重跑同时改变依赖。 */
export async function callTeam(operation: TeamOperationInput, ctx: RpcContext) {
  const db = ctx.runtime.getOrchestrationDb()
  return runQueuedTeam(db, () => executeTeamOperation(operation, ctx))
}

export async function executeTeamOperation(
  operation: TeamOperationInput,
  ctx: RpcContext,
  options: { carriedReworkReason?: string } = {}
) {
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
    if (plans.some((plan) => plan.sessionId === caller.sessionId)) {
      await advanceCoordinatorPlans(caller.sessionId, ctx)
    } else {
      for (const plan of plans) {
        await reconcileTeam(db, plan, ctx.runtime)
      }
    }
    // Scheduling writes fresh revisions, so return the state inspect observed after it settled.
    const current = readTeamPlans(db).filter(
      (plan) =>
        (plan.sessionId === caller.sessionId ||
          plan.steps.some((step) => step.taskId === dispatch?.task_id)) &&
        (!operation.planId || plan.id === operation.planId)
    )
    const owned = current.filter((plan) => plan.sessionId === caller.sessionId)
    const binding =
      operation.planId === undefined &&
      !dispatch &&
      (operation.view === 'summary' || current.length === 0)
        ? readTeamSessionBinding(db, caller.sessionId)
        : null
    const boundTeam = boundTeamForSession(binding, caller.sessionId, caller.workspaceId)
    if (operation.view === 'summary') {
      return summarizeTeamInspect(
        db,
        operation.planId,
        current,
        owned,
        binding,
        caller,
        Boolean(dispatch)
      )
    }
    const team = operation.planId === undefined && current.length === 0 ? boundTeam : undefined
    const result: TeamInspectResult = {
      plans: current,
      conversations: teamConversations(db, owned),
      ...(team ? { team } : {})
    }
    // 指定 planId 默认返回精简审核视图；显式 view full 或无 planId 保留完整计划。
    return operation.view === 'full' || !operation.planId
      ? result
      : { ...result, plans: current.map(projectTeamPlanForReview) }
  }
  const fingerprint = JSON.stringify(operation)
  const replay = replayTeamRequest(db, operation.requestId, caller.sessionId, fingerprint)
  if (replay !== undefined) {
    await advanceCoordinatorPlans(caller.sessionId, ctx)
    return replay
  }
  if (operation.operation === 'report') {
    return reportTeam(operation, ctx, fingerprint)
  }
  const { plan } = z.object({ plan: TeamPlanState }).parse(
    await orchestrationDbWorker().writeTeam(db, {
      op: 'command',
      operation,
      caller,
      planTeam,
      fingerprint,
      ...(options.carriedReworkReason ? { carriedReworkReason: options.carriedReworkReason } : {})
    })
  )
  db.sessionWorkersListener?.(plan.sessionId)
  if (operation.operation !== 'plan') {
    try {
      // A rerun replaces Task ids: withdraw cards for wakes it retired in the write transaction.
      ctx.runtime.withdrawStaleChatMail([`run:${plan.runId}`])
    } catch (error) {
      console.warn('[team] withdrawing stale wake cards failed', plan.id, error)
    }
  }
  await advanceCoordinatorPlans(plan.sessionId, ctx)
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

/** Stop closed plans, then cover shared capacity again after every start or failure. */
async function advanceCoordinatorPlans(sessionId: string, ctx: RpcContext) {
  const db = ctx.runtime.getOrchestrationDb()
  for (const plan of readTeamPlans(db, sessionId)) {
    if (plan.status === 'active') {
      // A lost worker must free shared capacity before other plans are scheduled.
      await reconcileTeam(db, plan, ctx.runtime)
      continue
    }
    if (plan.status !== 'cancelled') {
      continue
    }
    for (const step of plan.steps) {
      const dispatch = getActiveDispatchForTask(db, step.taskId)
      if (!dispatch) {
        continue
      }
      try {
        await stopWorkerAndHelpers(ctx.runtime, dispatch.id, undefined)
      } catch (error) {
        if (
          error instanceof OrchestrationError &&
          error.code === 'terminal_kept_open' &&
          (await settleKeptOpenWorkerInPlace(ctx.runtime, dispatch.id))
        ) {
          continue
        }
        // A kept-open terminal must not block unrelated plans; its live dispatch keeps the slot.
        console.warn('[team] cancelled plan worker stop deferred', plan.id, dispatch.id, error)
      }
    }
    // Reconciliation frees only dispatches this stop settled; still-active ones stay counted.
    await reconcileTeam(db, plan, ctx.runtime)
  }
  let changed = true
  while (changed) {
    changed = false
    for (const plan of readTeamPlans(db, sessionId)) {
      if (plan.status === 'active' && (await scheduleTeam(plan, ctx))) {
        changed = true
      }
    }
  }
}

async function reportTeam(
  operation: Extract<TeamOperationInput, { operation: 'report' }>,
  ctx: RpcContext,
  fingerprint: string
) {
  const caller = sessionCaller(ctx)
  const db = ctx.runtime.getOrchestrationDb()
  const result = z
    .object({
      sessionId: z.string(),
      planId: z.string(),
      status: z.string(),
      recipient: z.string(),
      dispatchId: z.string(),
      wakeType: z.enum(['status', 'escalation'])
    })
    .parse(
      await orchestrationDbWorker().writeTeam(db, {
        op: 'report',
        operation,
        caller,
        fingerprint,
        workerAutoReleaseEnabled: db.workerAutoReleaseEnabled?.() !== false
      })
    )
  captureReportedWorkerResumeSession(ctx.runtime, db, result.dispatchId)
  revokeAgentSessionPublicationFences([JSON.stringify(['worker', result.dispatchId])])
  db.sessionWorkersListener?.(result.sessionId)
  db.workerStatusListener?.(result.dispatchId, 'written')
  db.workerDockSources.changedDispatch(result.dispatchId)
  db.workerTerminalAutoReleaseListener?.()
  ctx.runtime.notifyMessageArrived(result.recipient, result.wakeType)
  try {
    await advanceCoordinatorPlans(
      result.sessionId,
      await teamCoordinatorContext(ctx.runtime, result.sessionId)
    )
  } catch (error) {
    // The report is already durable; a later inspect retries the freed capacity.
    console.warn('[team] scheduling after report deferred', result.sessionId, error)
  }
  return { planId: result.planId, status: result.status }
}

/** Scheduling always launches as the plan's coordinator, never as the worker that reported. */
export async function teamCoordinatorContext(
  runtime: OrcaRuntimeService,
  claimed: string
): Promise<RpcContext> {
  const { sessionId, record } = await readActingSessionRecord(
    runtime,
    claimed,
    'orchestration.team'
  )
  return {
    runtime,
    orchestrationCaller: {
      ...resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb()),
      sessionId,
      workspaceId: record.location.workspaceId
    }
  }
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
  const coordinator = await teamCoordinatorContext(runtime, plan.sessionId)
  if (!current()) {
    return
  }
  await callTeam({ operation: 'inspect', planId: plan.id }, coordinator)
}
