export type ZcodeRpcError = { code: number; message: string; data?: unknown }

export type ZcodeMessage =
  | { kind: 'response'; id: string | number; result?: unknown; error?: ZcodeRpcError }
  | { kind: 'notification'; method: string; params?: unknown }
  | { kind: 'request'; id: string | number; method: string; params?: unknown }

export type ZcodeWorkspaceRef = {
  workspacePath: string
  workspaceKey: string
  workspaceIdentity?: string
  remoteSessionId?: string
}

export type ZcodeCommandInput = {
  workspacePath: string
  sessionId: string | null
  commandId: string
  clientId: string
  type: string
  payload?: Record<string, unknown>
  baseRevision?: number
  baseLogEpoch?: string
  issuedAt?: number
}

export type ZcodeCommandAckStatus =
  | 'accepted'
  | 'rejected'
  | 'stale'
  | 'duplicate'
  | 'noop'
  | 'failed'

export type ZcodeCommandAck = {
  commandId: string
  status: ZcodeCommandAckStatus
  reasonCode?: string
  message?: string
  revisionAtDecision: number
  result?: Record<string, unknown>
}

export type ZcodeSubscribeAck = {
  subscriptionId: string
  mode: 'snapshot' | 'resume'
  logEpoch: string
}

export type ZcodeActiveWork = {
  kind?: string
  sourceCommandId?: string
  foregroundExecutionId?: string
  [key: string]: unknown
}

export type ZcodeErrorInfo = {
  message?: string
  code?: string
  reasonCode?: string
  [key: string]: unknown
}

export type ZcodeSessionControl = {
  phase: string
  canStop?: boolean
  stopState?: string
  activeWorks?: ZcodeActiveWork[]
  lastError?: ZcodeErrorInfo | null
  [key: string]: unknown
}

export type ZcodePendingInteraction = {
  interactionId: string
  kind: string
  payload?: Record<string, unknown>
  [key: string]: unknown
}

export type ZcodeRow = {
  rowId: number
  kind: string
  turnId?: string
  sourceCommandId?: string
  [key: string]: unknown
}

export type ZcodeSnapshot = {
  protocolVersion: number
  sessionId: string
  logEpoch: string
  seq: number
  revision: number
  control: ZcodeSessionControl
  rows: { window: ZcodeRow[]; [key: string]: unknown }
  pendingInteractions?: ZcodePendingInteraction[]
  [key: string]: unknown
}

export type ZcodeDelta = {
  op: string
  row?: ZcodeRow
  fromRowId?: number
  rowId?: number
  path?: string
  append?: string
  patch?: Record<string, unknown>
  [key: string]: unknown
}

export type ZcodeLogicalFrame = {
  topic: string
  subscriptionId: string
  fromSeq: number
  toSeq: number
  sentAt: number | string
  payload: { kind: 'snapshot'; snapshot: ZcodeSnapshot } | { kind: 'deltas'; deltas: ZcodeDelta[] }
}
