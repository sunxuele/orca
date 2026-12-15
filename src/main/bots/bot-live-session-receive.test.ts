import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { botLiveSessionMentionToken } from '../../shared/bots/bot-live-session-mention'
import { botLiveSessionGrantOf, clearBotLiveSessionGrants } from './bot-live-session-authority'
import { createBotTurnContext } from './bot-turn-context'
import { localBotHomeFilesystem } from './bot-home'
import { makeTestBot } from './bot.test-fixture'
import { withBotLiveSessionTurnContext } from './bot-live-session-receive'

const host = vi.hoisted(() => ({
  deps: {
    store: {
      getConversation: (sessionId: string) =>
        sessionId === 'bot-home-chat' ? { location: { workspaceId: 'folder:bot-home' } } : null
    }
  }
}))

vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host
}))

const SESSION = 'bot-home-chat'
const TARGET = 'session-target-1'
const TOKEN = botLiveSessionMentionToken({ sessionId: TARGET, title: 'Target' })
const BOT_A = makeTestBot({ id: 'a', name: 'A' })

const message = (
  text: string,
  extra: Partial<AgentJournalMessageItem> = {}
): AgentJournalMessageItem => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text }],
  typedBy: { by: 'host' },
  ...extra
})

function wrapped() {
  return withBotLiveSessionTurnContext(
    createBotTurnContext(localBotHomeFilesystem),
    (workspaceId) => (workspaceId === 'folder:bot-home' ? BOT_A : null)
  )
}

afterEach(() => clearBotLiveSessionGrants())

describe('bot receive context', () => {
  it('grants a trusted person message in its own chat and tells the turn what may be read', async () => {
    const context = wrapped()
    const plan = await context.plan!(SESSION, message(`look at ${TOKEN}`))
    expect(plan?.text).toContain(TARGET)
    expect(plan?.text).toContain('bot live-sessions read')
    expect(botLiveSessionGrantOf(SESSION, 'a', TARGET)).not.toBeNull()
  })

  it('does not grant untyped or agent mail, and still carries existing grants on agent turns', async () => {
    const context = wrapped()
    expect(await context.plan!(SESSION, message(TOKEN, { typedBy: undefined }))).toBeNull()
    expect(botLiveSessionGrantOf(SESSION, 'a', TARGET)).toBeNull()

    const agentMail = message(TOKEN, {
      from: { kind: 'agent', senders: [], orchestration: null },
      typedBy: undefined
    })
    expect(await context.launchUpdate!(SESSION, agentMail)).toBeNull()
    expect(botLiveSessionGrantOf(SESSION, 'a', TARGET)).toBeNull()

    await context.plan!(SESSION, message(TOKEN))
    const update = await context.launchUpdate!(SESSION, agentMail)
    expect(update?.text).toContain(TARGET)
  })
})
