import { AcpAgentError } from '../../acp/transport/acp-errors'
import type { ZcodeCommandAck } from './zcode-protocol'

export function formatAckError(ack: ZcodeCommandAck, action: string): string {
  const message = typeof ack.message === 'string' ? ack.message.trim() : ''
  if (message) {
    return message
  }
  return ack.reasonCode
    ? `ZCode ${action} was ${ack.status} (${ack.reasonCode})`
    : `ZCode ${action} was ${ack.status}`
}

export function commandError(ack: ZcodeCommandAck, action: string): AcpAgentError {
  return new AcpAgentError(-32000, formatAckError(ack, action), {
    commandId: ack.commandId,
    status: ack.status,
    reasonCode: ack.reasonCode,
    result: ack.result
  })
}

export function isAdmitted(ack: ZcodeCommandAck): boolean {
  return ack.status === 'accepted' || ack.status === 'duplicate'
}
