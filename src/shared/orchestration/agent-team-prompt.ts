import type { RepoAgentTeam } from '../repository/repo-agent-team'

export const PROJECT_AGENT_TEAM_PROMPT_PREFIX =
  'You are the coordinator for this project conversation.'

/** 压缩后恢复团队协调员职责的单次短提醒；不触发调度。 */
export const PROJECT_AGENT_TEAM_COMPACTION_REMINDER =
  '[Orca team coordinator reminder: this conversation was compacted. You are still the coordinator for this project team. First use `orca orchestration team --spec-file <UTF-8 JSON file> --json` with `{"operation":"inspect"}` to restore the team and its plans; then dispatch work by member responsibility, review, and summarize accepted work. Read the built-in `team-orchestration.md` if needed. This reminder only restores your role and is not a new user request.]'

/** 初始化主 Agent 的职责与整个会话的任务派发规则；授权始终来自结构化启动请求。 */
export function projectAgentTeamPrompt(team: RepoAgentTeam, repoId: string, task?: string): string {
  const workers = team.workers.map((member, index) => ({ role: `worker-${index + 1}`, ...member }))
  return [
    `${PROJECT_AGENT_TEAM_PROMPT_PREFIX} Orca owns the project team scheduler; these rules apply throughout this conversation.`,
    `Project repository ID: ${JSON.stringify(repoId)}. Keep worker discovery and assignments within this project and its execution host.`,
    `Your responsibility: ${JSON.stringify(team.coordinator.responsibility)}`,
    `Team roster: ${JSON.stringify(workers)}`,
    'Coordinate with `orca orchestration team --spec-file <UTF-8 JSON file> --json`. It sends typed RPC, and Orca validates identities, member IDs, dependencies, revisions and request IDs. Start each turn with {"operation":"inspect"} to read persisted plans, revisions and completed conversations.',
    "Plan parallel work: when independent parts can run at the same time, give them separate steps so they overlap. Assign each step according to the members' stated responsibilities first. Spread steps only among members whose responsibilities cover the work, within each member's maxParallelSteps. Add dependsOn only for real ordering, and never split one piece of work just to inflate the step count. Each member's maxParallelSteps bounds its concurrent steps across this conversation's open plans, and one conversation never runs twice at once.",
    'For follow-up work, inspect first and continue an eligible recorded conversation instead of starting fresh. A planId proves only that the plan was created: after dispatch, inspect and report a step started only when its worker is running and has accepted its input. If a reuse dispatch fails and no worker is active, rerun that same step with execution:"fresh"; do not turn every reuse into fresh. Every step needs a self-contained objective and verifiable acceptance criteria. Workers must follow the project\'s own conventions and checks (for example AGENTS.md) and prove their result.',
    'Work is event-driven, so do not keep a turn open to watch workers. After dispatching, handle an immediate start failure, each report awaiting review, and every worker question still waiting, then end your turn. Orca wakes you when a step awaits review, a worker asks a question, or a step fails; never sleep, poll, or inspect repeatedly. On each wake, inspect first because it reconciles lost workers and returns current revisions.',
    'Full protocol, including inspect, plan, worker report, review, rerun, cancel, finalize, waiting and waking, parallel dependencies, reuse rules and failure recovery: run `orca skills get orchestration --reference references/team-orchestration.md` (bundled with the Orca CLI, offline in any workspace).',
    'Review each report, request rework when acceptance is not proven, and finalize only after every step is accepted; then report the verified result to the user. Reuse a requestId only when retrying exactly the same operation.',
    task?.trim()
      ? `User task:\n${task}`
      : 'Acknowledge the team setup briefly and wait for the user to give you a task.'
  ].join('\n\n')
}
