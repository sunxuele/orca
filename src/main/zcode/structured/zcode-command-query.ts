import {
  ZCODE_V4_METHODS,
  isRecord,
  parseZcodeCommandAck,
  type ZcodeCommandAck
} from './zcode-protocol'
import { commandError, isAdmitted } from './zcode-command-ack'
import { COMMAND_QUERY_TIMEOUT_MS, errorMessage } from './zcode-request-lifecycle'

export type ZcodeCommandStatus = {
  turnState?: string
  ack?: ZcodeCommandAck
}

type QueryRequest = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>

function parseStatusItem(
  item: Record<string, unknown>,
  diagnose: (message: string) => void
): ZcodeCommandStatus {
  let turnState: string | undefined
  if (isRecord(item.turn) && typeof item.turn.state === 'string') {
    turnState = item.turn.state
  }
  let ack: ZcodeCommandAck | undefined
  if (item.result !== undefined && item.result !== 'unknown') {
    try {
      ack = parseZcodeCommandAck(item.result)
    } catch (error) {
      diagnose(`ZCode command query ACK is malformed: ${errorMessage(error)}`)
    }
  }
  return { ...(turnState ? { turnState } : {}), ...(ack ? { ack } : {}) }
}

/** 用 v4/commands/query 在 resync 快照缺少 turnHeader 时核对进行中的命令。 */
export async function queryZcodeCommandStatus(
  request: QueryRequest,
  sessionId: string,
  commandId: string,
  diagnose: (message: string) => void
): Promise<ZcodeCommandStatus | null> {
  try {
    const response = await request(
      ZCODE_V4_METHODS.commandsQuery,
      { commands: [{ sessionId, commandId }] },
      COMMAND_QUERY_TIMEOUT_MS
    )
    if (!isRecord(response) || !Array.isArray(response.results)) {
      diagnose('ZCode commands/query result is malformed')
      return null
    }
    const item = response.results.find(
      (entry): entry is Record<string, unknown> =>
        isRecord(entry) &&
        isRecord(entry.key) &&
        entry.key.sessionId === sessionId &&
        entry.key.commandId === commandId
    )
    return item ? parseStatusItem(item, diagnose) : null
  } catch (error) {
    diagnose(`ZCode command query failed: ${errorMessage(error)}`)
    return null
  }
}

type ActiveCommandTarget = {
  kind: 'prompt' | 'compact'
  commandId: string
  settled: boolean
}

export async function resolveActiveCommandFromQuery(input: {
  request: QueryRequest
  sessionId: string
  active: ActiveCommandTarget
  isCurrent: () => boolean
  diagnose: (message: string) => void
  settleTurnState: (state: string) => void
  settleError: (error: Error) => void
}): Promise<void> {
  const status = await queryZcodeCommandStatus(
    input.request,
    input.sessionId,
    input.active.commandId,
    input.diagnose
  )
  if (!status || !input.isCurrent() || input.active.settled) {
    return
  }
  if (input.active.kind === 'prompt') {
    if (status.turnState) {
      input.settleTurnState(status.turnState)
      return
    }
    if (status.ack && !isAdmitted(status.ack)) {
      input.settleError(commandError(status.ack, 'sendText'))
    }
    return
  }
  if (status.ack && !isAdmitted(status.ack)) {
    input.settleError(commandError(status.ack, 'compact'))
  }
}
