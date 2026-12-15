import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botLiveSessionMentionToken } from '../../../../../../shared/bots/bot-live-session-mention'
import { botMentionToken } from '../../../../../../shared/bots/bot-mention-context'
import { clearBotLiveSessionGrants } from '../../../../../bots/bot-live-session-authority'
import {
  journalSubmission,
  PERSON_SEND
} from '../../../../../bots/bot-journal-submission.test-fixture'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import type { RpcContext } from '../../../core'
import { BOT_LIVE_SESSION_ACCESS_METHODS } from '../../bot-live-session-access'
import type * as RecipientRouting from './recipient-routing'
import {
  caller,
  journals,
  message,
  submissionsOf,
  setupBotMail,
  withChat,
  sessionsOf,
  RANGER_CHAT,
  RANGER_THREAD
} from './bot-recipient.test-fixture'

const reader = vi.hoisted(() => vi.fn())

vi.mock('../../../../../bots/bot-live-session-reader', () => ({ readBotLiveSession: reader }))
vi.mock(
  '../../../../../bots/bot-session-tabs',
  async () => (await import('./bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/bot-chat-session',
  async () => (await import('./bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/bot-chat-mail-hold',
  async () => (await import('./bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/bot-chat-status-line',
  async () => (await import('./bot-recipient.test-fixture')).botChatStatusLineMock
)
vi.mock('./recipient-routing', async (original) =>
  (await import('./bot-recipient.test-fixture')).recipientRoutingMock(
    await original<typeof RecipientRouting>()
  )
)

const SOURCE = '88888888-8888-4888-8888-888888888888'
const TARGET = '66666666-6666-4666-8666-666666666666'
const OTHER_TARGET = '77777777-7777-4777-8777-777777777777'
const LIVE = botLiveSessionMentionToken({ sessionId: TARGET, title: 'Target' })
const OTHER_LIVE = botLiveSessionMentionToken({ sessionId: OTHER_TARGET, title: 'Other' })
const [readMethod] = BOT_LIVE_SESSION_ACCESS_METHODS

function sourceTurn(text: string, extra: Record<string, unknown> = {}) {
  journals[SOURCE] = [
    message('u-source', {
      typedBy: { by: 'host' },
      blocks: [{ type: 'text', text }],
      ...extra
    })
  ]
  submissionsOf[SOURCE] = [
    journalSubmission({ clientMessageId: 'c-source', providerItemId: 'u-source', ...PERSON_SEND })
  ]
}

describe('a normal chat @bot + @live session grants the delivered bot chat', () => {
  const harness = createOrchestrationRpcHarness()
  let mail: ReturnType<typeof setupBotMail>
  const ranger = () => mail.bots[0]!
  function readAs(sessionId: string, target: string): Promise<unknown> {
    const context: RpcContext = {
      runtime: mail.runtime,
      orchestrationCaller: caller(sessionId)
    }
    return readMethod!.handler({ sessionId: target }, context)
  }

  beforeEach(() => {
    mail = setupBotMail(harness)
    clearBotLiveSessionGrants()
    ranger().chatSessionId = RANGER_THREAD
    sessionsOf.ranger!.push(RANGER_CHAT)
    withChat.mockImplementation((botId, _of, work) =>
      work(botId === 'ranger' ? RANGER_THREAD : mail.bots[1]!.chatSessionId!)
    )
    reader.mockReset()
    reader.mockImplementation(async (_runtime, sessionId) => ({
      session: {
        sessionId,
        title: 'Target',
        workspaceId: 'workspace-1',
        workspaceName: 'Orca',
        status: 'idle'
      },
      items: [{ role: 'assistant', text: 'latest visible' }]
    }))
  })

  afterEach(() => {
    sessionsOf.ranger!.pop()
    clearBotLiveSessionGrants()
    vi.restoreAllMocks()
    harness.cleanup()
  })

  it('lets only the selected home chat read the referenced session, not unreferenced ids', async () => {
    sourceTurn(`${botMentionToken(ranger(), RANGER_THREAD)} compare ${LIVE}`)
    await mail.sent(SOURCE, {
      to: 'bot:Ranger',
      type: 'question',
      subject: 'compare',
      body: 'look at it'
    })
    expect(await readAs(RANGER_THREAD, TARGET)).toMatchObject({
      items: [{ role: 'assistant', text: 'latest visible' }]
    })
    await expect(readAs(RANGER_THREAD, OTHER_TARGET)).rejects.toThrow(
      'cannot read that live session'
    )
    await expect(readAs(RANGER_CHAT, TARGET)).rejects.toThrow('cannot read that live session')
    expect(reader).toHaveBeenCalledTimes(1)
  })

  it('grants only an explicitly selected chat, not the bot home or another chat', async () => {
    sourceTurn(`${botMentionToken(ranger(), RANGER_CHAT)} compare ${LIVE} and ${OTHER_LIVE}`)
    await mail.sent(SOURCE, {
      to: 'bot:Ranger',
      chat: RANGER_CHAT,
      type: 'question',
      subject: 'compare',
      body: 'look at both'
    })
    expect(await readAs(RANGER_CHAT, TARGET)).toMatchObject({ session: { sessionId: TARGET } })
    expect(await readAs(RANGER_CHAT, OTHER_TARGET)).toMatchObject({
      session: { sessionId: OTHER_TARGET }
    })
    await expect(readAs(RANGER_THREAD, TARGET)).rejects.toThrow('cannot read that live session')
  })

  it('does not trust the forwarded mail body or grant a chat the person did not select', async () => {
    sourceTurn(`${botMentionToken(ranger())} no live reference here`)
    await mail.sent(SOURCE, {
      to: 'bot:Ranger',
      type: 'question',
      subject: 'compare',
      body: `forwarded ${LIVE}`
    })
    await expect(readAs(RANGER_THREAD, TARGET)).rejects.toThrow('cannot read that live session')

    clearBotLiveSessionGrants()
    sourceTurn(`${botMentionToken(ranger())} home ${LIVE}`)
    await mail.sent(SOURCE, {
      to: 'bot:Ranger',
      chat: RANGER_CHAT,
      type: 'question',
      subject: 'wrong chat',
      body: 'look at it'
    })
    await expect(readAs(RANGER_CHAT, TARGET)).rejects.toThrow('cannot read that live session')
    expect(reader).not.toHaveBeenCalled()
  })

  it('grants nothing for untyped, agent-stamped or undelivered source selections', async () => {
    sourceTurn(`${botMentionToken(ranger())} ${LIVE}`, { typedBy: undefined })
    await mail.sent(SOURCE, {
      to: 'bot:Ranger',
      type: 'question',
      subject: 'untyped',
      body: 'look'
    })
    await expect(readAs(RANGER_THREAD, TARGET)).rejects.toThrow('cannot read that live session')

    sourceTurn(`${botMentionToken(ranger())} ${LIVE}`, { typedBy: { by: 'agent' } })
    await mail.sent(SOURCE, {
      to: 'bot:Ranger',
      type: 'question',
      subject: 'agent',
      body: 'look'
    })
    await expect(readAs(RANGER_THREAD, TARGET)).rejects.toThrow('cannot read that live session')

    sourceTurn(`${botMentionToken(ranger())} ${LIVE}`)
    await expect(readAs(RANGER_THREAD, TARGET)).rejects.toThrow('cannot read that live session')
    expect(reader).not.toHaveBeenCalled()
  })
})
