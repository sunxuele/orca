import {
  ZcodeProtocolError,
  type ZcodeLogicalFrame,
  type ZcodeSnapshot,
  type ZcodeSubscribeAck
} from './zcode-protocol'

export type ZcodeSubscriptionState = {
  id: string
  logEpoch: string
  mode: 'snapshot' | 'resume'
}

export function applySubscribeAck(
  ack: ZcodeSubscribeAck,
  current: ZcodeSubscriptionState | null
): ZcodeSubscriptionState {
  if (ack.mode !== 'snapshot') {
    throw new ZcodeProtocolError(
      `ZCode subscribe without a base must return a snapshot, got ${ack.mode}`
    )
  }
  if (!current) {
    return { id: ack.subscriptionId, logEpoch: ack.logEpoch, mode: ack.mode }
  }
  if (current.id !== ack.subscriptionId) {
    throw new ZcodeProtocolError('ZCode snapshot subscriptionId does not match subscribe ACK')
  }
  if (current.logEpoch !== ack.logEpoch) {
    throw new ZcodeProtocolError('ZCode snapshot logEpoch does not match subscribe ACK')
  }
  return current
}

export function validateSnapshotFrame(input: {
  frame: ZcodeLogicalFrame
  snapshot: ZcodeSnapshot
  sessionId: string | undefined
  subscription: ZcodeSubscriptionState | null
  resyncPending: boolean
  resyncSnapshot: { seen: boolean; epoch?: string }
}): void {
  if (!input.sessionId || input.snapshot.sessionId !== input.sessionId) {
    throw new ZcodeProtocolError('ZCode snapshot sessionId does not match the active session')
  }
  if (input.frame.toSeq !== input.snapshot.seq) {
    throw new ZcodeProtocolError('ZCode snapshot frame toSeq does not match snapshot seq')
  }
  if (!input.subscription) {
    return
  }
  if (input.subscription.logEpoch === input.snapshot.logEpoch) {
    if (input.resyncPending) {
      input.resyncSnapshot.seen = true
    }
    return
  }
  if (!input.resyncPending) {
    throw new ZcodeProtocolError('ZCode snapshot logEpoch does not match the subscription')
  }
  input.resyncSnapshot.seen = true
  input.resyncSnapshot.epoch = input.snapshot.logEpoch
}

export function validateResyncAck(
  ack: ZcodeSubscribeAck,
  subscriptionId: string,
  subscription: ZcodeSubscriptionState | null,
  resyncSnapshot: { seen: boolean; epoch?: string }
): void {
  if (ack.subscriptionId !== subscriptionId) {
    throw new ZcodeProtocolError('ZCode resync changed subscriptionId')
  }
  if (resyncSnapshot.seen && subscription) {
    const snapshotEpoch = resyncSnapshot.epoch ?? subscription.logEpoch
    if (snapshotEpoch !== ack.logEpoch) {
      throw new ZcodeProtocolError('ZCode resync snapshot logEpoch does not match ACK')
    }
  }
}
