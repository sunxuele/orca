import type { RepoAgentTeam } from '../repository/repo-agent-team'

export const PROJECT_AGENT_TEAM_PROMPT_PREFIX =
  'You are the coordinator for this project conversation.'

/** 压缩后单次恢复提醒：沿用协调员职责，仅带派发与 inspect summary 入口，不含团队名单。 */
export function projectAgentTeamCompactionReminder(responsibility: string): string {
  return `[Orca coordinator: ${JSON.stringify(responsibility)}. Assign by role; restore orca orchestration team --spec-file <file> --json {"operation":"inspect","view":"summary"}. Not new task. Check conversations[].topic first; prefer reuse when directly continuing with useful context, use fresh if unrelated or unsure, and give steps a concise topic (<=64 chars)]`
}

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
    'First check summary conversations[].topic. When directly continuing the same task/feature/bug/deliverable and context helps, proactively reuse it and name the source (execution:"reuse"; cross-plan reusePlanId+reuseStepKey, same-plan reuseStepKey only). Else use fresh for unrelated work, no usable source, or uncertainty; same project/module/role/stack/idle isn\'t a reason. Rework/retry still reuses its usable conversation; if reuse fails with no active worker, rerun only that step fresh. Give steps a concise plan.steps[].topic (<=64 chars, not just "core"/"ui"). A planId proves only creation; after dispatch, inspect once and report a step started only when the worker is running and its input is accepted (worker-show). Steps need self-contained objectives, verifiable acceptance criteria, and proof under project conventions/checks (AGENTS.md).',
    'Work is event-driven: after dispatch, handle immediate start failures, awaiting-review reports, and waiting questions, then end your turn. Orca wakes you for awaiting review, questions, or failures; never sleep or poll for results; on wake, inspect first.',
    'Full protocol as needed: `orca skills get orchestration --reference references/team-orchestration.md` (offline).',
    'Review each report, rework unproven acceptance, and finalize only after all steps are accepted; then report the verified result to the user. Reuse a requestId only for an exact retry.',
    task?.trim()
      ? `User task:\n${task}`
      : 'Acknowledge the team setup briefly and wait; no tools yet.'
  ].join('\n\n')
}
