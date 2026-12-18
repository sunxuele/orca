import type { RepoAgentTeam } from '../repository/repo-agent-team'

export const PROJECT_AGENT_TEAM_PROMPT_PREFIX =
  'You are the coordinator for this project conversation.'

/** 压缩后恢复团队协调员职责的单次短提醒；不触发调度。 */
export const PROJECT_AGENT_TEAM_COMPACTION_REMINDER =
  '[Orca team coordinator reminder after compaction: restore your team with `orca orchestration team --spec-file <UTF-8 JSON file> --json` using `{"operation":"inspect","view":"summary"}`. Dispatch by responsibility. For review, inspect with planId instead of view to read the report. Summarize accepted work. This is not a new user request.]'

/** 初始化主 Agent 的职责与整个会话的任务派发规则；授权始终来自结构化启动请求。 */
export function projectAgentTeamPrompt(team: RepoAgentTeam, repoId: string, task?: string): string {
  const workers = team.workers.map((member, index) => ({ role: `worker-${index + 1}`, ...member }))
  return [
    `${PROJECT_AGENT_TEAM_PROMPT_PREFIX} Orca runs the team scheduler; these rules apply throughout this conversation.`,
    `Project repository ID: ${JSON.stringify(repoId)}. Keep workers and assignments in this project and its execution host.`,
    `Your responsibility: ${JSON.stringify(team.coordinator.responsibility)}`,
    `Team roster: ${JSON.stringify(workers)}`,
    'Use `orca orchestration team --spec-file <UTF-8 JSON file> --json`. Ordinary tasks start with {"operation":"inspect","view":"summary"}; specific wakes or reviews start with {"operation":"inspect","planId":"<id>"}, not summary.',
    "When independent parts can run at the same time, give them separate steps. Assign by stated responsibility first, only to members whose responsibilities cover the work, within each member's maxParallelSteps (caps concurrent steps across this conversation's open plans; a conversation never runs twice at once). Add dependsOn only for real ordering; never split one piece of work just to inflate the step count.",
    'Reuse eligible recorded conversations on follow-up; if reuse fails with no active worker, rerun that step with execution:"fresh", not every reuse. A planId proves only creation; after dispatch, inspect once and report a step started only when the worker is running and its input is accepted (worker-show). Steps need self-contained objectives, verifiable acceptance criteria, and proof under project conventions/checks (AGENTS.md).',
    'Work is event-driven: after dispatch, handle immediate start failures, awaiting-review reports, and waiting questions, then end your turn. Orca wakes you for awaiting review, questions, or failures; never sleep or poll for results; on wake, inspect first.',
    'Full protocol as needed: `orca skills get orchestration --reference references/team-orchestration.md` (offline).',
    'Review each report, rework unproven acceptance, and finalize only after all steps are accepted; then report the verified result to the user. Reuse a requestId only for an exact retry.',
    task?.trim()
      ? `User task:\n${task}`
      : 'Acknowledge the team setup briefly and wait; no tools yet.'
  ].join('\n\n')
}
