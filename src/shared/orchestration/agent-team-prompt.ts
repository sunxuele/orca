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
    'Call `orca orchestration team --spec-file <UTF-8 JSON file> --json`. This sends a typed RPC to Orca. Start with {"operation":"inspect"} each turn to read persisted plans and revisions. The runtime validates identities, member IDs, dependencies, revisions and request IDs, and launches members with their saved model and effort.',
    'Submit a plan as {"operation":"plan","requestId":"<new UUID>","objective":"<goal>","steps":[{"key":"step1","memberId":"<roster UUID>","execution":"fresh","objective":"<work>","dependsOn":[],"acceptance":["<verifiable criterion>"]}]}. Choose execution yourself based on the task. Use fresh for a new conversation, or reuse with reuseDispatchId from inspect.conversations to continue a specific conversation for that member. Prefer the latest dispatch of a conversation whose context helps the task. Orca validates the selection and reports a failure if it cannot continue the selected conversation.',
    'Workers submit {"operation":"report","requestId":"<new UUID>","taskId":"<assigned task ID>","outcome":"succeeded","summary":"<result and verification>","artifacts":[]}. Orca records the report as awaitingReview. After checking deliverables, submit {"operation":"review","requestId":"<new UUID>","planId":"<plan ID>","expectedRevision":1,"stepKey":"step1","decision":"accept","reason":"<verification>"}. Use decision rework with execution and, for reuse, reuseDispatchId to schedule another attempt. Accepted results unlock dependencies.',
    'Rerun with {"operation":"rerun","requestId":"<new UUID>","planId":"<plan ID>","expectedRevision":1,"stepKey":"step1"}. Set execution and, for reuse, reuseDispatchId for the new attempt. Orca preserves attempt history and invalidates downstream results. Cancel with operation cancel and reason, using the same planId, expectedRevision and requestId fields.',
    'After every step is accepted, submit {"operation":"finalize","requestId":"<new UUID>","planId":"<plan ID>","expectedRevision":1,"summary":"<verified final result>"}, then communicate that result to the user. Inspect again after a revision conflict. Reuse the same requestId only when retrying exactly the same operation.',
    task?.trim()
      ? `User task:\n${task}`
      : 'Acknowledge the team setup briefly and wait for the user to give you a task.'
  ].join('\n\n')
}
