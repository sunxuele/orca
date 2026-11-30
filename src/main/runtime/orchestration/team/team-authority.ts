import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import type { RpcContext } from '../../rpc/core'
import { readTeamPlans, teamPlanForTask } from './team-store'

type TeamRuntimeContext = Pick<RpcContext, 'runtime'>
const authorized = new WeakSet<TeamRuntimeContext>()

export function isTeamScheduler(ctx: TeamRuntimeContext) {
  return authorized.has(ctx)
}

export function assertTeamWorkerStart(
  ctx: Parameters<typeof assertTeamStartAuthority>[0],
  task?: string
) {
  assertTeamStartAuthority(ctx)
  if (task) {
    assertTeamTaskAuthority(ctx, task)
  }
}

export async function withTeamAuthority<T>(
  ctx: TeamRuntimeContext,
  action: () => Promise<T>
): Promise<T> {
  authorized.add(ctx)
  try {
    return await action()
  } finally {
    authorized.delete(ctx)
  }
}

/** 已有团队计划的会话和计划成员必须通过团队调度入口派发。 */
export function assertTeamStartAuthority(ctx: Pick<RpcContext, 'runtime' | 'orchestrationCaller'>) {
  if (authorized.has(ctx)) {
    return
  }
  const caller = ctx.orchestrationCaller
  if (!caller || caller.kind === 'peer') {
    return
  }
  const db = ctx.runtime.getOrchestrationDb()
  const dispatch = db.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined)
  if (
    readTeamPlans(db, caller.sessionId).length ||
    (dispatch && teamPlanForTask(db, dispatch.task_id))
  ) {
    throw new Error(
      'Project team policy requires orchestration team --spec-file. Orca schedules workers from the accepted plan.'
    )
  }
}

export function assertTeamTaskAuthority(ctx: Pick<RpcContext, 'runtime'>, taskId: string) {
  if (!authorized.has(ctx) && teamPlanForTask(ctx.runtime.getOrchestrationDb(), taskId)) {
    throw new Error('Managed team tasks can only be changed through team report/review/rerun')
  }
}

export function assertTeamRunAuthority(ctx: Pick<RpcContext, 'runtime'>, runId: string) {
  if (
    !authorized.has(ctx) &&
    readTeamPlans(ctx.runtime.getOrchestrationDb()).some((plan) => plan.runId === runId)
  ) {
    throw new Error('Managed team plans own the tasks in this Run')
  }
}

export function sessionCaller(ctx: RpcContext): OrchestrationSessionCaller {
  const caller = ctx.orchestrationCaller
  if (!caller || caller.kind === 'peer') {
    throw new Error('A verified project chat session is required')
  }
  return caller
}
