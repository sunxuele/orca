import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  createOrcaSessionId,
  formatOrcaSessionAddress
} from '../../../../shared/agent-session/identity/orca-session-address'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  clearBotLiveSessionGrants,
  grantBotGroupLiveSessionForTurn,
  grantBotLiveSessionsFromJournalMessage
} from '../../../bots/bot-live-session-authority'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import { botLiveSessionMentionToken } from '../../../../shared/bots/bot-live-session-mention'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcContext } from '../core'
import { createOrchestrationRpcHarness } from './orchestration/rpc-test-harness'
import { needsOrchestrationCallerResolution } from '../orchestration/callers/orchestration-session-caller'
import { BOT_LIVE_SESSION_ACCESS_METHODS } from './bot-live-session-access'

const reader = vi.hoisted(() => vi.fn())

vi.mock('../../../bots/bot-live-session-reader', () => ({ readBotLiveSession: reader }))
vi.mock('../../../bots/bot-session-tabs', () => ({
  botOfSession: (_bots: unknown, sessionId: string) =>
    sessionId === 'bot-a-chat'
      ? { id: 'a' }
      : sessionId === 'bot-b-chat'
        ? { id: 'b' }
        : sessionId === 'bot-group-member-a'
          ? { id: 'a' }
          : null
}))

const harness = createOrchestrationRpcHarness()
let runtime: OrcaRuntimeService | null = null
const BOTS = [makeTestBot({ id: 'a', name: 'A' }), makeTestBot({ id: 'b', name: 'B' })]

const [readMethod] = BOT_LIVE_SESSION_ACCESS_METHODS

const TARGET = 'session-target-1'
const TOKEN = botLiveSessionMentionToken({ sessionId: TARGET, title: 'Target' })
const GROUP: BotGroup = {
  id: 'group-1',
  name: 'Room',
  hostId: 'local',
  revision: 1,
  folder: '/room',
  folderWorkspaceId: 'folder:room',
  createdAt: 0,
  members: [{ botId: 'a', sessionId: 'bot-group-member-a' }],
  replyMode: { kind: 'all' }
}

function caller(sessionId: string): RpcContext['orchestrationCaller'] {
  const id = createOrcaSessionId(() => sessionId)
  return {
    address: formatOrcaSessionAddress(id),
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: id,
    sessionId: id,
    workspaceId: 'workspace-1'
  }
}

function context(sessionId: string, extra: Partial<RpcContext> = {}): RpcContext {
  if (!runtime) {
    throw new Error('runtime not ready')
  }
  return {
    runtime,
    orchestrationCaller: caller(sessionId),
    ...extra
  }
}

function trustedMessage(
  text: string,
  extra: Partial<AgentJournalMessageItem> = {}
): AgentJournalMessageItem {
  return {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text }],
    typedBy: { by: 'host' },
    ...extra
  }
}

beforeEach(() => {
  const current = harness.setup(false).runtime
  runtime = current
  vi.spyOn(current.bots, 'assertEnabled').mockImplementation(() => {})
  vi.spyOn(current.bots, 'list').mockReturnValue(BOTS)
  runtimeBotGroups(current).store.put(GROUP)
  reader.mockReset()
  reader.mockImplementation(async (_runtime, sessionId, options) => ({
    session: {
      sessionId,
      title: 'Target',
      workspaceId: 'workspace-1',
      workspaceName: 'Orca',
      status: 'working'
    },
    items: [{ role: 'assistant', text: `latest ${options?.limit ?? 'default'}` }],
    ...(options?.before ? { nextBefore: options.before } : {})
  }))
})

afterEach(() => {
  clearBotLiveSessionGrants()
  vi.restoreAllMocks()
  harness.cleanup()
  runtime = null
})

describe('bots.liveSessions.read authorization', () => {
  it('resolves the trusted session caller for the read method before dispatch', () => {
    expect(
      needsOrchestrationCallerResolution(
        {
          id: 'r1',
          authToken: 't',
          method: 'bots.liveSessions.read',
          orchestrationCompatibilityEvidence: { agentSessionId: 'bot-a-chat' }
        },
        undefined
      )
    ).toBe(true)
    expect(
      needsOrchestrationCallerResolution(
        { id: 'r1', authToken: 't', method: 'bots.liveSessions.read' },
        undefined
      )
    ).toBe(false)
  })

  it('reads a referenced session for the granted bot chat, repeatedly and with pagination', async () => {
    grantBotLiveSessionsFromJournalMessage({
      recipientSessionId: 'bot-a-chat',
      botId: 'a',
      message: trustedMessage(TOKEN)
    })
    await expect(
      readMethod!.handler({ sessionId: TARGET, limit: 5 }, context('bot-a-chat'))
    ).resolves.toMatchObject({ items: [{ role: 'assistant', text: 'latest 5' }] })
    await expect(
      readMethod!.handler(
        { sessionId: TARGET, before: 'cursor-1', callerSessionId: 'bot-a-chat' },
        context('bot-a-chat')
      )
    ).resolves.toMatchObject({ nextBefore: 'cursor-1', items: [{ text: 'latest default' }] })
    expect(reader).toHaveBeenCalledTimes(2)
  })

  it('refuses an unreferenced id, another bot, a bad source, a paired host and a caller mismatch', async () => {
    grantBotLiveSessionsFromJournalMessage({
      recipientSessionId: 'bot-a-chat',
      botId: 'a',
      message: trustedMessage(TOKEN)
    })
    await expect(
      readMethod!.handler({ sessionId: 'session-other' }, context('bot-a-chat'))
    ).rejects.toThrow('cannot read that live session')
    await expect(readMethod!.handler({ sessionId: TARGET }, context('bot-b-chat'))).rejects.toThrow(
      'cannot read that live session'
    )
    await expect(
      readMethod!.handler({ sessionId: TARGET }, context('bot-b-chat', { pairedDeviceId: 'phone' }))
    ).rejects.toThrow('cannot read that live session')
    await expect(
      readMethod!.handler(
        { sessionId: TARGET, callerSessionId: 'bot-b-chat' },
        context('bot-a-chat')
      )
    ).rejects.toThrow('cannot read that live session')

    grantBotLiveSessionsFromJournalMessage({
      recipientSessionId: 'bot-b-chat',
      botId: 'b',
      message: trustedMessage(TOKEN, {
        from: { kind: 'agent', senders: [], orchestration: null }
      })
    })
    await expect(readMethod!.handler({ sessionId: TARGET }, context('bot-b-chat'))).rejects.toThrow(
      'cannot read that live session'
    )
    grantBotLiveSessionsFromJournalMessage({
      recipientSessionId: 'bot-b-chat',
      botId: 'b',
      message: trustedMessage(TOKEN, { typedBy: undefined })
    })
    await expect(readMethod!.handler({ sessionId: TARGET }, context('bot-b-chat'))).rejects.toThrow(
      'cannot read that live session'
    )
    expect(reader).not.toHaveBeenCalled()
  })

  it('isolates group recipients: a referenced target is unreadable by an unwoken member', async () => {
    const memberTurn = {
      operationId: 'op-a',
      botId: 'a',
      botName: 'A',
      avatar: null,
      agent: 'codex' as const,
      sessionId: 'bot-group-member-a',
      failure: undefined
    }
    const ownerPost = {
      id: 'post-1',
      groupId: 'group-1',
      sequence: 1,
      author: { kind: 'owner' as const },
      text: TOKEN,
      createdAt: 0,
      turns: [memberTurn]
    }
    grantBotGroupLiveSessionForTurn({
      message: ownerPost,
      original: ownerPost,
      member: { sessionId: 'bot-group-member-a', botId: 'a' }
    })
    await expect(
      readMethod!.handler({ sessionId: TARGET }, context('bot-group-member-a'))
    ).resolves.toMatchObject({ session: { sessionId: TARGET } })
    await expect(
      readMethod!.handler({ sessionId: TARGET }, context('bot-group-member-b'))
    ).rejects.toThrow('cannot read that live session')

    if (!runtime) {
      throw new Error('runtime not ready')
    }
    runtimeBotGroups(runtime).store.put({ ...GROUP, members: [] })
    await expect(
      readMethod!.handler({ sessionId: TARGET }, context('bot-group-member-a'))
    ).rejects.toThrow('cannot read that live session')
  })
})
