import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import { botLiveSessionMentionToken } from '../../shared/bots/bot-live-session-mention'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createOrchestrationRpcHarness } from '../runtime/rpc/methods/orchestration/rpc-test-harness'
import { makeTestBot } from './bot.test-fixture'
import { botLiveSessionGrantOf, clearBotLiveSessionGrants } from './bot-live-session-authority'
import { deliverTurn } from './bot-group-delivery'
import { BotGroupRuntime } from './bot-group-runtime'

const sendAgentTurn = vi.hoisted(() => vi.fn())
const host = vi.hoisted(() => ({
  deps: {
    store: {
      requireWritableRecord: () => ({ lease: { runtimeFence: 1 } })
    }
  },
  journalReads: async () => ({ operationSent: async () => false })
}))

vi.mock('../runtime/orchestration/turn-delivery/send-agent-turn', () => ({ sendAgentTurn }))
vi.mock('./bot-chat-session', () => ({ requireStructuredHost: async () => host }))

const TARGET = 'session-target-1'
const TOKEN = botLiveSessionMentionToken({ sessionId: TARGET, title: 'Target' })
const GROUP_A = 'bot-group-member-a'
const GROUP_B = 'bot-group-member-b'
const harness = createOrchestrationRpcHarness()
let runtime: OrcaRuntimeService | null = null

function turn(operationId: string, botId: string, sessionId: string) {
  return {
    operationId,
    botId,
    botName: botId.toUpperCase(),
    avatar: null,
    agent: 'codex' as const,
    sessionId,
    failure: undefined
  }
}

function setup(current: OrcaRuntimeService) {
  const groups = new BotGroupRuntime(current)
  const store = groups.store
  const group: BotGroup = {
    id: 'group-1',
    name: 'Room',
    hostId: 'local',
    revision: 1,
    folder: '/room',
    folderWorkspaceId: 'folder:room',
    createdAt: 0,
    members: [
      { botId: 'a', sessionId: GROUP_A },
      { botId: 'b', sessionId: GROUP_B }
    ],
    replyMode: { kind: 'all' }
  }
  store.put(group)
  const turnA = turn('op-a', 'a', GROUP_A)
  const turnB = turn('op-b', 'b', GROUP_B)
  const post = store.append(
    {
      id: 'post-1',
      groupId: group.id,
      author: { kind: 'owner' },
      text: TOKEN,
      createdAt: 0,
      turns: [turnA, turnB]
    },
    new Map([
      [turnA.operationId, '[]'],
      [turnB.operationId, '[]']
    ])
  )
  return { post, turnA, turnB, groups }
}

beforeEach(() => {
  runtime = harness.setup(false).runtime
  clearBotLiveSessionGrants()
  sendAgentTurn.mockReset()
  vi.spyOn(runtime.bots, 'list').mockReturnValue([
    makeTestBot({ id: 'a', name: 'A' }),
    makeTestBot({ id: 'b', name: 'B' })
  ])
  vi.spyOn(runtime.bots, 'enabled').mockReturnValue(true)
})

afterEach(() => {
  clearBotLiveSessionGrants()
  vi.restoreAllMocks()
  harness.cleanup()
  runtime = null
})

describe('group live-session grants follow each delivered member turn', () => {
  it('grants only the member whose turn was admitted, and revokes a refused member', async () => {
    if (!runtime) {
      throw new Error('runtime not ready')
    }
    const { post, turnA, turnB, groups } = setup(runtime)
    sendAgentTurn.mockResolvedValueOnce({
      kind: 'sent',
      clientMessageId: 'c1',
      commandFingerprint: 'f1',
      submission: undefined
    })
    await deliverTurn(groups, post, turnA)
    expect(sendAgentTurn).toHaveBeenCalledTimes(1)
    expect(botLiveSessionGrantOf(GROUP_A, 'a', TARGET)).not.toBeNull()
    expect(botLiveSessionGrantOf(GROUP_B, 'b', TARGET)).toBeNull()

    sendAgentTurn.mockResolvedValueOnce({
      kind: 'refused',
      refusal: { code: 'agent_session_not_ready', message: 'not ready' }
    })
    await expect(deliverTurn(groups, post, turnB)).resolves.toBeUndefined()
    expect(botLiveSessionGrantOf(GROUP_B, 'b', TARGET)).toBeNull()
    expect(botLiveSessionGrantOf(GROUP_A, 'a', TARGET)).not.toBeNull()
  })
})
