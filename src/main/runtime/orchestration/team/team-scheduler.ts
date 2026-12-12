import type { RpcContext } from '../../rpc/core'
import { isStructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { startWorker } from '../../rpc/methods/orchestration/worker/worker-start-method'
import type { WorkerFollowUp } from '../../rpc/methods/orchestration/worker/follow-up/worker-follow-up-placement'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { keepPaneOpen } from '../db/worker-terminal/worker-bound-terminals'
import { withTeamAuthority, sessionCaller } from './team-authority'
import { readTeamPlans, writeTeamPlan, type TeamPlan } from './team-store'
import type { OrchestrationDb } from '../db/orchestration-db'
import { selectedTeamFollowUp } from './team-conversation'
import { pinTeamReuseStep, resolveImplicitTeamReuse, resolveStoredTeamReuse } from './team-reuse'
import { teamStepCanStart } from './team-step-admission'
import type { TeamReuseTarget } from './team-reuse-target'
import { notifyTeamWakes, teamFailureNoticeExists, teamStepFailureWake } from './team-wake'

type WakeNotifier = { notifyMessageArrived: (handle: string, type?: string) => void }

/** 从现有任务恢复故障状态，普通完成信号始终需要结构化报告和验收。 */
export async function reconcileTeam(db: OrchestrationDb, plan: TeamPlan, notify?: WakeNotifier) {
  const failed: TeamPlan['steps'] = []
  for (const step of plan.steps) {
    const status = db.getTask(step.taskId)?.status
    if (step.status === 'running' && !getActiveDispatchForTask(db, step.taskId)) {
      step.status = 'failed'
      step.error = `Worker is ${status ?? 'missing'} without an active dispatch or structured report. Rerun this step.`
      failed.push(step)
    }
  }
  if (failed.length === 0) {
    return
  }
  const wakes =
    plan.status === 'active'
      ? failed
          .filter((step) => !teamFailureNoticeExists(db, plan, step.taskId))
          .map((step) => teamStepFailureWake(plan, step))
      : []
  const notices = await writeTeamPlan(db, plan, 'reconcile', wakes)
  notifyTeamWakes(notify ?? { notifyMessageArrived: () => undefined }, notices)
}

export async function scheduleTeam(plan: TeamPlan, ctx: RpcContext): Promise<boolean> {
  if (plan.status !== 'active') {
    return false
  }
  const db = ctx.runtime.getOrchestrationDb()
  const sessionPlans = [
    plan,
    ...readTeamPlans(db, plan.sessionId).filter((row) => row.id !== plan.id)
  ]
  let changed = false
  for (const step of plan.steps) {
    if (!teamStepCanStart(sessionPlans, plan, step)) {
      continue
    }
    const member = plan.team.workers.find((row) => row.id === step.memberId)!
    try {
      const followUp = await teamReuseFollowUp(plan, step, ctx)
      step.status = 'running'
      changed = true
      await writeTeamPlan(db, plan, 'start')
      if (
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
      // Delivery reads accepted dependency conclusions from the plan; the Task record stays untouched.
      const launchContext = { ...ctx, orchestrationMutation: undefined }
      await withTeamAuthority(launchContext, () =>
        startWorker(
          {
            from: sessionCaller(ctx).address,
            task: step.taskId,
            run: plan.runId,
            ...(followUp
              ? {}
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
      changed = true
      const notices = await writeTeamPlan(db, plan, 'start-failed', [
        teamStepFailureWake(plan, step)
      ])
      notifyTeamWakes(ctx.runtime, notices)
    }
  }
  return changed
}

/** A same-plan dependency selects its attempt only now, once that dependency is accepted. */
async function pinResolvedReuse(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  target: TeamReuseTarget
) {
  if (
    step.reusePlanId === target.plan.id &&
    step.reuseStepKey === target.step.key &&
    step.reuseDispatchId === target.dispatch.id
  ) {
    return
  }
  pinTeamReuseStep(step, target)
  await writeTeamPlan(db, plan, 'reuse-pin')
}

async function teamReuseFollowUp(
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  ctx: RpcContext
): Promise<WorkerFollowUp | undefined> {
  if (step.execution === 'fresh') {
    return undefined
  }
  const db = ctx.runtime.getOrchestrationDb()
  if (step.execution === 'reuse') {
    const target = resolveStoredTeamReuse(db, plan, step)
    const followUp = selectedTeamFollowUp(plan, step, target, ctx)
    await pinResolvedReuse(db, plan, step, target)
    return followUp
  }
  const target = resolveImplicitTeamReuse(db, plan, step)
  if (!target) {
    return undefined
  }
  try {
    return selectedTeamFollowUp(plan, step, target, ctx)
  } catch {
    // The prior conversation stopped being addressable between selection and launch.
    return undefined
  }
}
