import type { RpcContext } from '../../rpc/core'
import type { OrchestrationDb } from '../db/orchestration-db'
import { chooseWorkerFollowUpPlacement } from '../../rpc/methods/orchestration/worker/follow-up/worker-follow-up-choice'
import type { WorkerFollowUp } from '../../rpc/methods/orchestration/worker/follow-up/worker-follow-up-placement'
import {
  readStructuredAgentSessionRecord,
  resolveStructuredWorkerIdentity,
  structuredWorkerSession
} from '../terminal-authority/structured-sessions/structured-worker-authority'
import { teamPlanForTask, type TeamPlan } from './team-store'

/** 列出主 Agent 所属计划中的已结算会话，保留每次派发和任务的关联。 */
export function teamConversations(db: OrchestrationDb, plans: readonly TeamPlan[]) {
  return plans.flatMap((plan) =>
    plan.steps.flatMap((step) =>
      [...step.history.map((attempt) => attempt.taskId), step.taskId].flatMap((taskId) => {
        const dispatch = db.getDispatchContext(taskId)
        return dispatch?.status === 'completed' && dispatch.assignee_orca_session_id
          ? [
              {
                planId: plan.id,
                stepKey: step.key,
                memberId: step.memberId,
                taskId,
                dispatchId: dispatch.id,
                sessionId: dispatch.assignee_orca_session_id
              }
            ]
          : []
      })
    )
  )
}

function readSelectedDispatch(
  db: OrchestrationDb,
  plan: TeamPlan,
  memberId: string,
  dispatchId: string
) {
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!dispatch?.assignee_handle || dispatch.status !== 'completed') {
    throw new Error('The selected worker dispatch is missing or has not completed')
  }
  const source = teamPlanForTask(db, dispatch.task_id)
  const sourceStep = source?.steps.find(
    (step) =>
      step.taskId === dispatch.task_id ||
      step.history.some((attempt) => attempt.taskId === dispatch.task_id)
  )
  if (
    source?.sessionId !== plan.sessionId ||
    source.workspaceId !== plan.workspaceId ||
    sourceStep?.memberId !== memberId
  ) {
    throw new Error('The selected dispatch does not belong to this team member')
  }
  return { dispatch, handle: dispatch.assignee_handle }
}

function requireMatchingSession(
  db: OrchestrationDb,
  plan: TeamPlan,
  memberId: string,
  handle: string
) {
  const identity = resolveStructuredWorkerIdentity(handle, db)
  const member = plan.team.workers.find((row) => row.id === memberId)
  if (!identity || !member) {
    throw new Error('The selected worker conversation cannot be recovered')
  }
  const running = structuredWorkerSession(identity)
  const record = readStructuredAgentSessionRecord(
    running.kind === 'here' ? running.sessionId : identity.sessionId
  )
  const coordinator = readStructuredAgentSessionRecord(plan.sessionId)
  if (
    record?.provider !== member.agent ||
    record.location.workspaceId !== plan.workspaceId ||
    !coordinator ||
    record.location.executionHostId !== coordinator.location.executionHostId ||
    record.location.wslDistro !== coordinator.location.wslDistro ||
    (member.model && record.options?.model !== member.model) ||
    (member.effort && record.options?.effort !== member.effort)
  ) {
    throw new Error(
      'The selected conversation does not match this member, workspace or execution host'
    )
  }
}

/** 复用只接受主 Agent 指定的团队派发，并由既有 Worker 生命周期继续该会话。 */
export function selectedTeamFollowUp(
  plan: TeamPlan,
  memberId: string,
  dispatchId: string,
  ctx: Pick<RpcContext, 'runtime'>
): WorkerFollowUp {
  const db = ctx.runtime.getOrchestrationDb()
  const { dispatch, handle } = readSelectedDispatch(db, plan, memberId, dispatchId)
  requireMatchingSession(db, plan, memberId, handle)
  const resource = db.getWorkerTerminalResourceByHandle(handle)
  if (!resource) {
    throw new Error('The selected worker conversation cannot be recovered')
  }
  const requireIdle = () => {
    const pane = dispatch.assignee_pane_key ?? undefined
    if (db.getActiveDispatchForIdentity(handle, pane)) {
      throw new Error('The selected worker conversation is busy')
    }
    if (db.getLatestDispatchForTerminal(handle, pane)?.id !== dispatch.id) {
      throw new Error('The selected conversation has a newer dispatch. Select its latest dispatch.')
    }
  }
  return {
    of: dispatch.id,
    addressed: dispatch.id,
    custodian: resource.owner_dispatch_id,
    place: async (assertCreatorCurrent) => {
      assertCreatorCurrent()
      requireIdle()
      const placement = await chooseWorkerFollowUpPlacement(ctx.runtime, db, dispatch, resource, {
        admit: () => {
          throw new Error('The selected conversation is no longer a structured worker')
        },
        requested: () => undefined
      })
      requireIdle()
      if (placement.delivery === 'started_fresh' || placement.worktreeId !== plan.workspaceId) {
        throw new Error('The selected worker conversation could not be reused')
      }
      return placement
    }
  }
}
