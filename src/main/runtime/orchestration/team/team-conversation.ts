import type { RpcContext } from '../../rpc/core'
import type { OrchestrationDb } from '../db/orchestration-db'
import { chooseWorkerFollowUpPlacement } from '../../rpc/methods/orchestration/worker/follow-up/worker-follow-up-choice'
import type { WorkerFollowUp } from '../../rpc/methods/orchestration/worker/follow-up/worker-follow-up-placement'
import type { TeamPlan } from './team-plan-types'
import { assertTeamReuseTarget, type TeamReuseTarget } from './team-reuse-target'

const TOPIC_MAX_LENGTH = 64

/** 复用线索只输出步骤短主题；缺省时用目标单行短摘，避免带出完整长目标、报告或历史。 */
function conversationTopic(step: TeamPlan['steps'][number]) {
  const topic = step.topic?.trim()
  if (topic) {
    return topic
  }
  return step.objective.replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX_LENGTH).trimEnd()
}

/** 列出主 Agent 所属计划中现在可复用的已结算会话，用与派发相同的资格校验排除失效来源。 */
export function teamConversations(db: OrchestrationDb, plans: readonly TeamPlan[]) {
  return plans.flatMap((plan) =>
    plan.steps.flatMap((step) =>
      [...step.history.map((attempt) => attempt.taskId), step.taskId].flatMap((taskId) => {
        const dispatch = db.getDispatchContext(taskId)
        if (dispatch?.status !== 'completed' || !dispatch.assignee_orca_session_id) {
          return []
        }
        try {
          assertTeamReuseTarget(db, plan, step, { plan, step, dispatch })
        } catch {
          return []
        }
        return [
          {
            planId: plan.id,
            stepKey: step.key,
            memberId: step.memberId,
            taskId,
            dispatchId: dispatch.id,
            sessionId: dispatch.assignee_orca_session_id,
            topic: conversationTopic(step)
          }
        ]
      })
    )
  )
}

/** 摘要只列每步当前轮次的可复用来源，并裁剪为复用定位所需字段，历史来源留给完整查看。 */
export function summarizeTeamConversations(db: OrchestrationDb, plans: readonly TeamPlan[]) {
  const currentTaskIds = new Set(plans.flatMap((plan) => plan.steps.map((step) => step.taskId)))
  return teamConversations(db, plans)
    .filter((row) => currentTaskIds.has(row.taskId))
    .map(({ planId, stepKey, memberId, dispatchId, topic }) => ({
      planId,
      stepKey,
      memberId,
      dispatchId,
      topic
    }))
}

/** 复用只接受已解析的团队来源，并由既有 Worker 生命周期继续该会话。 */
export function selectedTeamFollowUp(
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  target: TeamReuseTarget,
  ctx: Pick<RpcContext, 'runtime'>
): WorkerFollowUp {
  const db = ctx.runtime.getOrchestrationDb()
  const { dispatch } = target
  assertTeamReuseTarget(db, plan, step, target, {
    allowFailed: target.plan.id === plan.id && target.step.key === step.key
  })
  const handle = dispatch.assignee_handle!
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
