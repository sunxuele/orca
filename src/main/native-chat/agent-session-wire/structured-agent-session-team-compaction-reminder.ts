/** 团队协调员压缩后的单次角色提醒；压缩行标识代次，instructionsKey 记录已送达回执。 */

import { createHash } from 'node:crypto'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { PROJECT_AGENT_TEAM_COMPACTION_REMINDER } from '../../../shared/orchestration/agent-team-prompt'
import type { TeamSessionBinding } from '../../runtime/orchestration/team/team-plan-types'
import type { StructuredAgentSessionTurnContext } from './structured-agent-session-turn-context'

const REMINDER_PROVIDERS: ReadonlySet<string> = new Set(['codex', 'claude'])

/** 压缩行 itemId 对应的提醒回执键。 */
export function teamCompactionReminderKey(itemId: string): string {
  return `team-compaction-reminder:v1:${createHash('sha256').update(itemId).digest('hex')}`
}

export type TeamCompactionReminderDeps = {
  readCompactionItemId: (sessionId: string) => Promise<string | null>
  readTeamSessionBinding: (sessionId: string) => TeamSessionBinding | null
  readRecord: (sessionId: string) => AgentSessionRecord | null | undefined
}

/** 在既有 turnContext 后叠加团队提醒，保持原计划不变。 */
export function withTeamCoordinatorCompactionReminder(
  base: StructuredAgentSessionTurnContext | undefined,
  deps: TeamCompactionReminderDeps
): StructuredAgentSessionTurnContext {
  return {
    ...base,
    plan: async (sessionId, message, held, clientMessageId) => {
      const planned = base ? await base.plan(sessionId, message, held, clientMessageId) : null
      if (planned) {
        return planned
      }
      const record = deps.readRecord(sessionId)
      if (!record || !REMINDER_PROVIDERS.has(record.provider)) {
        return null
      }
      const binding = deps.readTeamSessionBinding(sessionId)
      if (
        !binding ||
        binding.sessionId !== sessionId ||
        binding.mode !== 'team' ||
        !binding.team ||
        binding.provider !== record.provider
      ) {
        return null
      }
      const itemId = await deps.readCompactionItemId(sessionId)
      if (!itemId) {
        return null
      }
      const key = teamCompactionReminderKey(itemId)
      const current = held === undefined ? (record.instructionsKey ?? null) : held
      if (current === key) {
        return null
      }
      return {
        text: PROJECT_AGENT_TEAM_COMPACTION_REMINDER,
        instructionsKey: key,
        given: () => {}
      }
    }
  }
}
