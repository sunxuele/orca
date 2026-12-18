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
