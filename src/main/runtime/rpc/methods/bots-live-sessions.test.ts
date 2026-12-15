import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotLiveSessionRow } from '../../../../shared/bots/bot-live-session'
import type { RpcCallerIdentity } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { BOT_LIVE_SESSION_METHODS } from './bots-live-sessions'

const list = vi.hoisted(() => vi.fn())
vi.mock('../../../bots/bot-live-session-reader', () => ({ listBotLiveSessions: list }))

const method = BOT_LIVE_SESSION_METHODS[0]
const row: BotLiveSessionRow = {
  sessionId: 'session-1',
  title: 'Live chat',
  workspaceId: 'workspace-1',
  workspaceName: 'Workspace',
  status: 'working'
}

function context(caller?: RpcCallerIdentity): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only caller and runtime after the caller gate.
  return {
    runtime: {},
    ...(caller ? { caller } : {})
  } as unknown as RpcContext
}

describe('bots.liveSessions.list caller gate', () => {
  beforeEach(() => {
    list.mockReset()
    list.mockResolvedValue([row])
  })

  it('lists for the desktop and non-agent paired devices, refusing everything else', async () => {
    await expect(method.handler(undefined, context({ kind: 'desktop' }))).resolves.toEqual({
      sessions: [row]
    })
    await expect(
      method.handler(undefined, context({ kind: 'paired-device', deviceId: 'phone-1' }))
    ).resolves.toEqual({ sessions: [row] })
    expect(list).toHaveBeenCalledTimes(2)

    list.mockClear()
    for (const caller of [
      undefined,
      { kind: 'local-cli' } as const,
      { kind: 'paired-device', deviceId: 'phone-agent', agent: true } as const
    ]) {
      await expect(method.handler(undefined, context(caller))).rejects.toThrow(
        'only available in the human Orca interface'
      )
    }
    expect(list).not.toHaveBeenCalled()
  })
})
