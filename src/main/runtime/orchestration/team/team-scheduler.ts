import type { RpcContext } from '../../rpc/core'
import { isStructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { startWorker } from '../../rpc/methods/orchestration/worker/worker-start-method'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { keepPaneOpen } from '../db/worker-terminal/worker-bound-terminals'
import {
  resolveStructuredWorkerIdentity,
  observeStructuredWorker,
  readStructuredAgentSessionRecord
} from '../terminal-authority/structured-sessions/structured-worker-authority'
import { withTeamAuthority, sessionCaller } from './team-authority'
import { writeTeamPlan, readTeamPlans, type TeamPlan } from './team-store'
import type { OrchestrationDb } from '../db/orchestration-db'
import { selectedTeamFollowUp } from './team-conversation'

/** 从现有任务恢复故障状态，普通完成信号始终需要结构化报告和验收。 */
export function reconcileTeam(db: OrchestrationDb, plan: TeamPlan) {
  let changed = false
  for (const step of plan.steps) {
    const status = db.getTask(step.taskId)?.status
    if (step.status === 'running' && !getActiveDispatchForTask(db, step.taskId)) {
      step.status = 'failed'
      step.error = `Worker is ${status ?? 'missing'} without an active dispatch or structured report. Rerun this step.`
      changed = true
    }
  }
  if (changed) {
    writeTeamPlan(db, plan, 'reconcile')
  }
}

export async function scheduleTeam(plan: TeamPlan, ctx: RpcContext) {
  if (plan.status !== 'active') {
    return
  }
  const db = ctx.runtime.getOrchestrationDb()
  for (const step of plan.steps) {
    if (
      step.status !== 'pending' ||
      !step.dependsOn.every(
        (key) => plan.steps.find((row) => row.key === key)?.status === 'accepted'
      )
    ) {
      continue
    }
    if (plan.steps.some((row) => row.memberId === step.memberId && row.status === 'running')) {
      continue
    }
    const member = plan.team.workers.find((row) => row.id === step.memberId)!
    step.status = 'running'
    writeTeamPlan(db, plan, 'start')
    try {
      const followUp = step.reuseDispatchId
        ? selectedTeamFollowUp(plan, step.memberId, step.reuseDispatchId, ctx)
        : undefined
      const terminal = followUp ? undefined : reusableTeamWorker(plan, step, ctx)
      if (step.execution === 'reuse' && !terminal && !followUp) {
        throw new Error('No matching reusable member is currently available')
      }
      if (
        !terminal &&
        !followUp &&
        (!isStructuredAgentId(member.agent) ||
          !(
            await ctx.runtime.getStructuredAgentSessionCreateSupport(
              `id:${plan.workspaceId}`,
              member.agent,
              { requireInstalledChatProgram: true }
            )
          ).supported)
      ) {
        throw new Error('This member cannot start a structured chat on the project execution host')
      }
      const context = step.dependsOn.map((key) => ({
        key,
        report: plan.steps.find((row) => row.key === key)?.report
      }))
      const task = db.getTask(step.taskId)!
      db.db
        .prepare('UPDATE tasks SET spec = ? WHERE id = ?')
        .run(`${task.spec}\nAccepted dependency results:\n${JSON.stringify(context)}`, step.taskId)
      const launchContext = { ...ctx, orchestrationMutation: undefined }
      await withTeamAuthority(launchContext, () =>
        startWorker(
          {
            from: sessionCaller(ctx).address,
            task: step.taskId,
            run: plan.runId,
            ...(followUp
              ? {}
              : terminal
                ? { terminal }
                : {
                    worktree: `id:${plan.workspaceId}`,
                    agent: member.agent,
                    model: member.model,
                    effort: member.effort
                  }),
            chatLineage: true
          },
          launchContext,
          followUp
        )
      )
      const dispatch = getActiveDispatchForTask(db, step.taskId)
      if (dispatch?.assignee_pane_key) {
        keepPaneOpen(db, dispatch.assignee_pane_key)
      }
      if (!dispatch) {
        throw new Error(
          db.getTask(step.taskId)?.result ?? 'Worker start did not produce an active dispatch'
        )
      }
    } catch (error) {
      step.status = 'failed'
      step.error = error instanceof Error ? error.message : String(error)
      writeTeamPlan(db, plan, 'start-failed')
    }
  }
}

function reusableTeamWorker(plan: TeamPlan, step: TeamPlan['steps'][number], ctx: RpcContext) {
  if (step.execution === 'fresh') {
    return undefined
  }
  const db = ctx.runtime.getOrchestrationDb()
  const member = plan.team.workers.find((row) => row.id === step.memberId)!
  const previous = readTeamPlans(db)
    .filter((row) => row.workspaceId === plan.workspaceId)
    .toReversed()
  for (const candidate of previous) {
    const saved = candidate.team.workers.find((row) => row.id === member.id)
    if (
      !saved ||
      saved.agent !== member.agent ||
      saved.model !== member.model ||
      saved.effort !== member.effort
    ) {
      continue
    }
    for (const prior of candidate.steps
      .filter((row) => row.memberId === step.memberId && row.report)
      .toReversed()) {
      const dispatch = db.db
        .prepare(
          "SELECT assignee_handle FROM dispatch_contexts WHERE task_id = ? AND status = 'completed' ORDER BY rowid DESC LIMIT 1"
        )
        .get(prior.taskId)
      const handle = typeof dispatch?.assignee_handle === 'string' ? dispatch.assignee_handle : null
      if (!handle || db.getActiveDispatchForIdentity(handle)) {
        continue
      }
      const structured = resolveStructuredWorkerIdentity(handle, db)
      const record = structured && readStructuredAgentSessionRecord(structured.sessionId)
      if (
        structured &&
        record?.provider === member.agent &&
        (!member.model || record.options?.model === member.model) &&
        (!member.effort || record.options?.effort === member.effort) &&
        observeStructuredWorker(structured).status === 'live'
      ) {
        return handle
      }
    }
  }
  return undefined
}
