import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AutomationRunMessage } from '../../shared/automations/automation-run-message'
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import { botLiveSessionMentionToken } from '../../shared/bots/bot-live-session-mention'
import {
  botLiveSessionAccessContext,
  botLiveSessionGrantOf,
  clearBotLiveSessionGrants,
  grantBotGroupLiveSessionForTurn,
  grantBotLiveSessionsFromJournalMessage,
  maskBotLiveSessionText,
  trustedPersonLiveSessionMessage
} from './bot-live-session-authority'

const DIRECT_A = 'bot-a-session'
const DIRECT_B = 'bot-b-session'
const GROUP_A = 'bot-group-member-a'
const GROUP_B = 'bot-group-member-b'
const TARGET_1 = 'session-target-1'
const TARGET_2 = 'session-target-2'
const TOKEN_1 = botLiveSessionMentionToken({ sessionId: TARGET_1, title: 'Fix `bug` @everyone' })
const TOKEN_2 = botLiveSessionMentionToken({ sessionId: TARGET_2, title: 'Second' })
const AUTOMATION_RUN: AutomationRunMessage = {
  runId: 'run-1',
  automation: {
    id: 'auto-1',
    name: 'Triage issues',
    enabled: true,
    nextRunAt: 0,
    updatedAt: 0,
    dtstart: 0,
    rrule: 'FREQ=MINUTELY;INTERVAL=15',
    workspaceId: 'folder:f1'
  },
  trigger: 'event',
  instructionsLength: 10
}

const personMessage = (
  text: string,
  extra: Partial<AgentJournalMessageItem> = {}
): AgentJournalMessageItem => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text }],
  typedBy: { by: 'host' },
  ...extra
})

afterEach(() => clearBotLiveSessionGrants())

describe('bot live session authorization', () => {
  it('requires host-stamped person provenance and ignores code and quotes', () => {
    expect(trustedPersonLiveSessionMessage(personMessage('hi'))).toBe(true)
    expect(trustedPersonLiveSessionMessage(personMessage('hi', { typedBy: undefined }))).toBe(false)
    expect(
      trustedPersonLiveSessionMessage(
        personMessage('hi', { typedBy: { by: 'device', deviceId: 'd1' } })
      )
    ).toBe(true)
    expect(trustedPersonLiveSessionMessage(personMessage('hi', { typedBy: { by: 'agent' } }))).toBe(
      false
    )
    expect(
      trustedPersonLiveSessionMessage(
        personMessage('hi', { from: { kind: 'agent', senders: [], orchestration: null } })
      )
    ).toBe(false)
    expect(trustedPersonLiveSessionMessage(personMessage('hi', { role: 'assistant' }))).toBe(false)
    expect(
      trustedPersonLiveSessionMessage(personMessage('hi', { command: { name: 'compact' } }))
    ).toBe(false)
    expect(trustedPersonLiveSessionMessage(personMessage('hi', { origin: 'connector' }))).toBe(
      false
    )

    const text = `Look at ${TOKEN_1} and ${TOKEN_2}.\n\`\`\`\n${botLiveSessionMentionToken({ sessionId: 'session-code', title: 'Code' })}\n\`\`\`\n> ${botLiveSessionMentionToken({ sessionId: 'session-quote', title: 'Quote' })}\n    ${botLiveSessionMentionToken({ sessionId: 'session-indented', title: 'Indented' })}`
    expect(maskBotLiveSessionText(text)).not.toContain('session-code')
    expect(maskBotLiveSessionText(text)).not.toContain('session-indented')
    expect(
      grantBotLiveSessionsFromJournalMessage({
        recipientSessionId: DIRECT_A,
        botId: 'a',
        message: personMessage(text)
      })
    ).toEqual([TARGET_1, TARGET_2])
    expect(botLiveSessionGrantOf(DIRECT_A, 'a', TARGET_1)).not.toBeNull()
    expect(botLiveSessionGrantOf(DIRECT_A, 'a', TARGET_2)).not.toBeNull()
    expect(botLiveSessionGrantOf(DIRECT_A, 'a', 'session-code')).toBeNull()
    expect(botLiveSessionGrantOf(DIRECT_A, 'a', 'session-quote')).toBeNull()
    expect(botLiveSessionGrantOf(DIRECT_A, 'a', 'session-indented')).toBeNull()
    expect(botLiveSessionGrantOf(DIRECT_B, 'b', TARGET_1)).toBeNull()
    expect(botLiveSessionGrantOf(DIRECT_A, 'b', TARGET_1)).toBeNull()

    const context = botLiveSessionAccessContext(DIRECT_A)
    expect(context).toContain(TARGET_1)
    expect(context).toContain(TARGET_2)
    expect(context).toContain('bot live-sessions read')
    expect(context).not.toContain('Fix')
  })

  it('never grants from untyped, agent, host-event or command messages', () => {
    const rejected: AgentJournalMessageItem[] = [
      personMessage(TOKEN_1, { typedBy: undefined }),
      personMessage(TOKEN_1, { from: { kind: 'agent', senders: [], orchestration: null } }),
      personMessage(TOKEN_1, { role: 'assistant' }),
      personMessage(TOKEN_1, { typedBy: { by: 'agent' } }),
      personMessage(TOKEN_1, { command: { name: 'compact' } }),
      personMessage(TOKEN_1, { origin: 'connector' })
    ]
    for (const candidate of rejected) {
      expect(
        grantBotLiveSessionsFromJournalMessage({
          recipientSessionId: DIRECT_A,
          botId: 'a',
          message: candidate
        })
      ).toEqual([])
      expect(botLiveSessionGrantOf(DIRECT_A, 'a', TARGET_1)).toBeNull()
    }
  })

  it('grants a direct owner group post only to the single member turn and revokes on failure', () => {
    const turn = (botId: string, sessionId: string) => ({
      operationId: `op-${botId}`,
      botId,
      botName: botId.toUpperCase(),
      avatar: null,
      agent: 'codex' as const,
      sessionId,
      failure: undefined
    })
    const ownerPost: BotGroupMessage = {
      id: 'post-1',
      groupId: 'group-1',
      sequence: 1,
      author: { kind: 'owner' },
      text: TOKEN_1,
      createdAt: 0,
      turns: [turn('a', GROUP_A), turn('b', GROUP_B)]
    }
    const first = grantBotGroupLiveSessionForTurn({
      message: ownerPost,
      original: ownerPost,
      member: { sessionId: GROUP_A, botId: 'a' }
    })
    expect(botLiveSessionGrantOf(GROUP_A, 'a', TARGET_1)).not.toBeNull()
    expect(botLiveSessionGrantOf(GROUP_B, 'b', TARGET_1)).toBeNull()
    first?.revoke()
    expect(botLiveSessionGrantOf(GROUP_A, 'a', TARGET_1)).toBeNull()

    const second = grantBotGroupLiveSessionForTurn({
      message: ownerPost,
      original: ownerPost,
      member: { sessionId: GROUP_B, botId: 'b' }
    })
    second?.revoke()
    expect(botLiveSessionGrantOf(GROUP_B, 'b', TARGET_1)).toBeNull()

    const handoff: BotGroupMessage = {
      ...ownerPost,
      id: 'handoff-1',
      author: { kind: 'bot', id: 'a', name: 'A' },
      mentioned: true,
      rootRequestId: 'post-1',
      turns: [turn('b', GROUP_B)]
    }
    expect(
      grantBotGroupLiveSessionForTurn({
        message: handoff,
        original: ownerPost,
        member: { sessionId: GROUP_B, botId: 'b' }
      })
    ).toBeNull()
    expect(
      grantBotGroupLiveSessionForTurn({
        message: { ...ownerPost, automationRun: AUTOMATION_RUN },
        original: { ...ownerPost, automationRun: AUTOMATION_RUN },
        member: { sessionId: GROUP_A, botId: 'a' }
      })
    ).toBeNull()
  })
})
