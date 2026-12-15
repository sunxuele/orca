import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BotLiveSessionPreview,
  BotLiveSessionRow
} from '../../../../shared/bots/bot-live-session'
import type { RpcCallerIdentity } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { BOT_LIVE_SESSION_METHODS } from './bots-live-sessions'

const list = vi.hoisted(() => vi.fn())
const preview = vi.hoisted(() => vi.fn())
vi.mock('../../../bots/bot-live-session-reader', () => ({
  listBotLiveSessions: list,
  readBotLiveSessionPreview: preview
}))

const listMethod = BOT_LIVE_SESSION_METHODS.find(
  (method) => method.name === 'bots.liveSessions.list'
)!
const previewMethod = BOT_LIVE_SESSION_METHODS.find(
  (method) => method.name === 'bots.liveSessions.preview'
)!
const row: BotLiveSessionRow = {
  sessionId: 'session-1',
  title: 'Live chat',
  workspaceId: 'workspace-1',
  workspaceName: 'Workspace',
  status: 'working'
}
const previewResult: BotLiveSessionPreview = {
  session: row,
  lastUser: 'Check this',
  lastAssistant: 'Done'
}

function context(caller?: RpcCallerIdentity): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only caller and runtime after the caller gate.
  return {
    runtime: {},
    ...(caller ? { caller } : {})
  } as unknown as RpcContext
}

describe('bots.liveSessions human caller gate', () => {
  beforeEach(() => {
    list.mockReset()
    preview.mockReset()
    list.mockResolvedValue([row])
    preview.mockResolvedValue(previewResult)
  })

  it('serves the list and preview only to the desktop and non-agent paired devices', async () => {
    await expect(listMethod.handler(undefined, context({ kind: 'desktop' }))).resolves.toEqual({
      sessions: [row]
    })
    await expect(
      listMethod.handler(undefined, context({ kind: 'paired-device', deviceId: 'phone-1' }))
    ).resolves.toEqual({ sessions: [row] })
    await expect(
      previewMethod.handler({ sessionId: 'session-1' }, context({ kind: 'desktop' }))
    ).resolves.toEqual(previewResult)
    await expect(
      previewMethod.handler(
        { sessionId: 'session-1' },
        context({ kind: 'paired-device', deviceId: 'phone-1' })
      )
    ).resolves.toEqual(previewResult)
    expect(list).toHaveBeenCalledTimes(2)
    expect(preview).toHaveBeenCalledTimes(2)

    list.mockClear()
    preview.mockClear()
    for (const caller of [
      undefined,
      { kind: 'local-cli' } as const,
      { kind: 'paired-device', deviceId: 'phone-agent', agent: true } as const
    ]) {
      await expect(listMethod.handler(undefined, context(caller))).rejects.toThrow(
        'only available in the human Orca interface'
      )
      await expect(
        previewMethod.handler({ sessionId: 'session-1' }, context(caller))
      ).rejects.toThrow('only available in the human Orca interface')
    }
    expect(list).not.toHaveBeenCalled()
    expect(preview).not.toHaveBeenCalled()
  })
})
