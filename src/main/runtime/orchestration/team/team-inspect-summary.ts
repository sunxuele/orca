import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { OrchestrationDb } from '../db/orchestration-db'
import { summarizeTeamConversations, teamConversations } from './team-conversation'
import type { TeamPlan, TeamSessionBinding } from './team-plan-types'

/** 摘要只留调度所需进度；总览把冻结团队提到顶层一次，避免每个计划重复完整名单。 */
export function summarizeTeamPlan(
  plan: TeamPlan,
  options: { includeTeam?: boolean; includeTopic?: boolean } = {}
) {
  const { includeTeam = true, includeTopic = false } = options
  return {
    id: plan.id,
    revision: plan.revision,
    status: plan.status,
    ...(includeTeam ? { team: plan.team } : {}),
    steps: plan.steps.map(({ key, memberId, topic, taskId, attempt, status }) => ({
      key,
      memberId,
      ...(includeTopic && topic !== undefined ? { topic } : {}),
      taskId,
      attempt,
      status
    }))
  }
}

/** 只接受当前会话与工作区的有效冻结团队绑定。 */
export function boundTeamForSession(
  binding: TeamSessionBinding | null,
  sessionId: string,
  workspaceId: string
): RepoAgentTeam | undefined {
  return binding?.mode === 'team' &&
    binding.team &&
    binding.sessionId === sessionId &&
    binding.workspaceId === workspaceId
    ? binding.team
    : undefined
}

/** 摘要只列未关闭计划；旧会话无绑定时沿用自有计划里冻结的名单，不读取当前项目配置。 */
export function summaryTeam(
  binding: TeamSessionBinding | null,
  plans: readonly TeamPlan[],
  sessionId: string,
  workspaceId: string,
  hasDispatch: boolean
) {
  if (hasDispatch) {
    return undefined
  }
  return binding
    ? boundTeamForSession(binding, sessionId, workspaceId)
    : (plans.find((plan) => plan.status === 'active')?.team ?? plans.at(-1)?.team)
}

export function summarizeTeamPlans(plans: readonly TeamPlan[]) {
  return plans
    .filter((plan) => plan.status === 'active')
    .map((plan) => summarizeTeamPlan(plan, { includeTeam: false }))
}

/** 无 planId 摘要只读未关闭计划、顶层冻结团队与当前轮复用来源。 */
export function summarizeTeamInspect(
  db: OrchestrationDb,
  planId: string | undefined,
  plans: readonly TeamPlan[],
  owned: readonly TeamPlan[],
  binding: TeamSessionBinding | null,
  caller: { sessionId: string; workspaceId: string },
  hasDispatch: boolean
) {
  if (planId) {
    return {
      plans: plans.map((plan) => summarizeTeamPlan(plan, { includeTopic: true })),
      conversations: teamConversations(db, owned)
    }
  }
  const team = summaryTeam(binding, owned, caller.sessionId, caller.workspaceId, hasDispatch)
  return {
    plans: summarizeTeamPlans(plans),
    conversations: summarizeTeamConversations(db, owned),
    ...(team ? { team } : {})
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
      ...(step.topic === undefined ? {} : { topic: step.topic }),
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
