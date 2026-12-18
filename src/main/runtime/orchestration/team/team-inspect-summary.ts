import type { TeamPlan } from './team-plan-types'

/** 恢复调度只需要成员和进度，完整报告与历次尝试留到验收时读取。 */
export function summarizeTeamPlan(plan: TeamPlan) {
  return {
    id: plan.id,
    revision: plan.revision,
    status: plan.status,
    team: plan.team,
    steps: plan.steps.map(({ key, memberId, taskId, attempt, status }) => ({
      key,
      memberId,
      taskId,
      attempt,
      status
    }))
  }
}

/** 日常审核只保留当前轮必要字段与待审核报告，不返回历史、已处理报告和审核意见。 */
export function projectTeamPlanForReview(plan: TeamPlan) {
  return {
    id: plan.id,
    sessionId: plan.sessionId,
    workspaceId: plan.workspaceId,
    runId: plan.runId,
    objective: plan.objective,
    revision: plan.revision,
    status: plan.status,
    ...(plan.summary === undefined ? {} : { summary: plan.summary }),
    team: plan.team,
    steps: plan.steps.map((step) => ({
      key: step.key,
      memberId: step.memberId,
      execution: step.execution,
      ...(step.reusePlanId === undefined ? {} : { reusePlanId: step.reusePlanId }),
      ...(step.reuseStepKey === undefined ? {} : { reuseStepKey: step.reuseStepKey }),
      ...(step.reuseDispatchId === undefined ? {} : { reuseDispatchId: step.reuseDispatchId }),
      objective: step.objective,
      acceptance: step.acceptance,
      dependsOn: step.dependsOn,
      taskId: step.taskId,
      attempt: step.attempt,
      status: step.status,
      ...(step.status === 'awaitingReview' && step.report ? { report: step.report } : {}),
      ...(step.error === undefined ? {} : { error: step.error }),
      ...(step.assignedAt === undefined ? {} : { assignedAt: step.assignedAt }),
      ...(step.reportedAt === undefined ? {} : { reportedAt: step.reportedAt }),
      ...(step.reviewedAt === undefined ? {} : { reviewedAt: step.reviewedAt })
    }))
  }
}
