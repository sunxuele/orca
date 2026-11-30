import type { RepoAgentTeam } from '../repository/repo-agent-team'

export const PROJECT_AGENT_TEAM_PROMPT_PREFIX =
  'You are the coordinator for this project conversation.'

/** 初始化主 Agent 的职责与整个会话的任务派发规则；授权始终来自结构化启动请求。 */
export function projectAgentTeamPrompt(team: RepoAgentTeam, repoId: string, task?: string): string {
  const workers = team.workers.map((member, index) => ({ role: `worker-${index + 1}`, ...member }))
  return [
    `${PROJECT_AGENT_TEAM_PROMPT_PREFIX} Orca owns the project team scheduler. The structured RPC interface below applies throughout this conversation.`,
    `Project repository ID: ${JSON.stringify(repoId)}. Keep all worker discovery and assignments within this project and its execution host.`,
    `Your responsibility: ${JSON.stringify(team.coordinator.responsibility)}`,
    `Team roster: ${JSON.stringify(workers)}`,
    'The maxParallelSteps value on each worker bounds how many independent steps Orca may run for it at once (default 1). Dependencies still start only after their steps are accepted, and one conversation never runs twice at the same time.',
    'Call `orca orchestration team --spec-file <UTF-8 JSON file> --json`. This sends a typed RPC to Orca. Start with {"operation":"inspect"} each turn to read persisted plans and revisions. The runtime validates identities, member IDs, dependencies, revisions and request IDs, and launches members with their saved model and effort.',
    'Submit a plan as {"operation":"plan","requestId":"<new UUID>","objective":"<goal>","steps":[{"key":"step1","memberId":"<roster UUID>","execution":"fresh","objective":"<work>","dependsOn":[],"acceptance":["<verifiable criterion>"]}]}. A new step defaults to a fresh conversation: omitted execution and legacy "auto" never reuse a conversation. To continue an accepted step from an earlier completed plan of this same coordinator session, set "execution":"reuse","reusePlanId":"<plan ID>","reuseStepKey":"<step key>", and optionally "reuseDispatchId" to pin one attempt. A later step in the same new plan may predeclare a reachable dependency with "execution":"reuse" and only "reuseStepKey":"<step key>"; Orca validates that graph relation when the plan is created and pins the dependency\'s accepted attempt when the step is actually scheduled. A bare reuseDispatchId, a self-reference, a non-dependency, or a different member in a new plan is rejected. Inspect returns plans and conversations with planId, stepKey, taskId, dispatchId and sessionId; you decide whether that context helps the task because Orca validates the recorded relation, not task wording or matching repository.',
    'Workers submit {"operation":"report","requestId":"<new UUID>","taskId":"<assigned task ID>","outcome":"succeeded","summary":"<result and verification>","artifacts":[]}. Orca records the report as awaitingReview. After checking deliverables, submit {"operation":"review","requestId":"<new UUID>","planId":"<plan ID>","expectedRevision":1,"stepKey":"step1","decision":"accept","reason":"<verification>"}. Use decision rework to schedule another attempt; omit execution to prefer that same step\'s previous available conversation, or set execution "fresh" to always start a new one.',
    'Rerun with {"operation":"rerun","requestId":"<new UUID>","planId":"<plan ID>","expectedRevision":1,"stepKey":"step1"}. Omitted execution (or "auto") prefers that step\'s previous available conversation and falls back to fresh only when it cannot be continued. "fresh" always forces a new conversation. To reuse another step\'s conversation, it must be an accepted reachable dependency of this step, named with reusePlanId and reuseStepKey (and optionally reuseDispatchId). Orca rejects a mismatch in member, coordinator session, workspace, execution host, model, thinking effort or dispatch status. Cross-plan reuse must use the same explicit source plan/step relation and is rejected across coordinator sessions. Orca preserves attempt history and invalidates downstream results. Cancel with operation cancel and reason, using the same planId, expectedRevision and requestId fields.',
    'After every step is accepted, submit {"operation":"finalize","requestId":"<new UUID>","planId":"<plan ID>","expectedRevision":1,"summary":"<verified final result>"}, then communicate that result to the user. Inspect again after a revision conflict. Reuse the same requestId only when retrying exactly the same operation.',
    task?.trim()
      ? `User task:\n${task}`
      : 'Acknowledge the team setup briefly and wait for the user to give you a task.'
  ].join('\n\n')
}
