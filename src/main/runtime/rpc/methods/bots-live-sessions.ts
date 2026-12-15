import { BotLiveSessionPreviewParams } from '../../../../shared/rpc-contract/bots-live-session-params'
import {
  listBotLiveSessions,
  readBotLiveSessionPreview
} from '../../../bots/bot-live-session-reader'
import { isAgentRpcCaller, type RpcCallerIdentity } from '../callers/rpc-caller-identity'
import { defineMethod, InvalidArgumentError, notShared } from '../core'

const HUMAN_UI_ONLY = 'Live sessions are only available in the human Orca interface.'

function requireHumanUiCaller(caller: RpcCallerIdentity | undefined): void {
  if (
    caller?.kind !== 'desktop' &&
    !(caller?.kind === 'paired-device' && !isAgentRpcCaller(caller))
  ) {
    throw new InvalidArgumentError(HUMAN_UI_ONLY)
  }
}

export const BOT_LIVE_SESSION_METHODS = [
  defineMethod({
    name: 'bots.liveSessions.list',
    ...notShared('workspace'),
    params: null,
    handler: async (_params, context) => {
      requireHumanUiCaller(context.caller)
      return { sessions: await listBotLiveSessions(context.runtime) }
    }
  }),
  defineMethod({
    name: 'bots.liveSessions.preview',
    ...notShared('workspace'),
    params: BotLiveSessionPreviewParams,
    handler: async (params, context) => {
      requireHumanUiCaller(context.caller)
      return readBotLiveSessionPreview(context.runtime, params.sessionId)
    }
  })
]
