import {
  ZCODE_SNAPSHOT_PROTOCOL_VERSION,
  fail,
  isRecord,
  requireFiniteNumber,
  requireNonNegativeInteger,
  requireString
} from './zcode-protocol-core'
import type {
  ZcodeActiveWork,
  ZcodeDelta,
  ZcodeErrorInfo,
  ZcodeLogicalFrame,
  ZcodePendingInteraction,
  ZcodeRow,
  ZcodeSessionControl,
  ZcodeSnapshot
} from './zcode-protocol-types'

const SNAPSHOT_PARSED_KEYS = new Set([
  'protocolVersion',
  'sessionId',
  'logEpoch',
  'seq',
  'revision',
  'control',
  'rows',
  'pendingInteractions'
])
const CONTROL_PARSED_KEYS = new Set(['phase', 'activeWorks', 'lastError'])
const ROW_PARSED_KEYS = new Set(['rowId', 'kind'])
const INTERACTION_PARSED_KEYS = new Set(['interactionId', 'kind'])
const ACTIVE_WORK_STRING_KEYS = new Set(['kind', 'sourceCommandId', 'foregroundExecutionId'])
const ERROR_STRING_KEYS = new Set(['message', 'code', 'reasonCode'])

function copyUnlisted(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  listed: ReadonlySet<string>
): void {
  for (const [key, entry] of Object.entries(source)) {
    if (!listed.has(key)) {
      target[key] = entry
    }
  }
}

function copyTypedFields(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  stringKeys: ReadonlySet<string>
): void {
  for (const [key, entry] of Object.entries(source)) {
    if (!stringKeys.has(key) || typeof entry === 'string') {
      target[key] = entry
    }
  }
}

function requireStringOrEmpty(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    fail(`${path} must be a string`)
  }
  return value
}

function parseRow(value: unknown, path: string): ZcodeRow {
  if (!isRecord(value)) {
    fail(`${path} must be an object`)
  }
  const row: ZcodeRow = {
    rowId: requireNonNegativeInteger(value.rowId, `${path}.rowId`),
    kind: requireString(value.kind, `${path}.kind`)
  }
  copyUnlisted(row, value, ROW_PARSED_KEYS)
  return row
}

function parsePendingInteraction(value: unknown, path: string): ZcodePendingInteraction {
  if (!isRecord(value)) {
    fail(`${path} must be an object`)
  }
  if (value.payload !== undefined && !isRecord(value.payload)) {
    fail(`${path}.payload must be an object`)
  }
  const interaction: ZcodePendingInteraction = {
    interactionId: requireString(value.interactionId, `${path}.interactionId`),
    kind: requireString(value.kind, `${path}.kind`)
  }
  copyUnlisted(interaction, value, INTERACTION_PARSED_KEYS)
  return interaction
}

export function parseZcodePendingInteraction(
  value: unknown,
  path = 'pendingInteraction'
): ZcodePendingInteraction {
  return parsePendingInteraction(value, path)
}

function parseActiveWorks(value: unknown): ZcodeActiveWork[] {
  if (!Array.isArray(value)) {
    fail('snapshot.control.activeWorks must be an array')
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      fail(`snapshot.control.activeWorks[${index}] must be an object`)
    }
    const work: ZcodeActiveWork = {}
    copyTypedFields(work, entry, ACTIVE_WORK_STRING_KEYS)
    return work
  })
}

function parseLastError(value: unknown): ZcodeErrorInfo | null | undefined {
  if (value === undefined || value === null) {
    return value
  }
  if (!isRecord(value)) {
    fail('snapshot.control.lastError must be an object or null')
  }
  const info: ZcodeErrorInfo = {}
  copyTypedFields(info, value, ERROR_STRING_KEYS)
  return info
}

export function parseZcodeSessionControl(value: unknown): ZcodeSessionControl {
  if (!isRecord(value)) {
    fail('snapshot.control must be an object')
  }
  const phase = requireString(value.phase, 'snapshot.control.phase')
  const activeWorks =
    value.activeWorks === undefined ? undefined : parseActiveWorks(value.activeWorks)
  const lastError = parseLastError(value.lastError)
  const control: ZcodeSessionControl = { phase }
  copyUnlisted(control, value, CONTROL_PARSED_KEYS)
  if (activeWorks !== undefined) {
    control.activeWorks = activeWorks
  }
  if (lastError !== undefined) {
    control.lastError = lastError
  }
  return control
}

function parseSnapshot(value: unknown): ZcodeSnapshot {
  if (!isRecord(value)) {
    fail('ZCode snapshot must be an object')
  }
  const protocolVersion = requireFiniteNumber(value.protocolVersion, 'snapshot.protocolVersion')
  if (protocolVersion !== ZCODE_SNAPSHOT_PROTOCOL_VERSION) {
    fail(`Unsupported ZCode snapshot protocolVersion: ${protocolVersion}`)
  }
  const control = parseZcodeSessionControl(value.control)
  const rowsValue = value.rows
  if (!isRecord(rowsValue) || !Array.isArray(rowsValue.window)) {
    fail('snapshot.rows.window must be an array')
  }
  const window = rowsValue.window.map((row, index) =>
    parseRow(row, `snapshot.rows.window[${index}]`)
  )
  const rawPendingInteractions = value.pendingInteractions ?? []
  if (!Array.isArray(rawPendingInteractions)) {
    fail('snapshot.pendingInteractions must be an array')
  }
  const pendingInteractions = rawPendingInteractions.map((item, index) =>
    parsePendingInteraction(item, `snapshot.pendingInteractions[${index}]`)
  )
  if (value.usage !== undefined && !isRecord(value.usage)) {
    fail('snapshot.usage must be an object')
  }
  const rows: ZcodeSnapshot['rows'] = { window }
  copyUnlisted(rows, rowsValue, new Set(['window']))
  const snapshot: ZcodeSnapshot = {
    protocolVersion,
    sessionId: requireString(value.sessionId, 'snapshot.sessionId'),
    logEpoch: requireString(value.logEpoch, 'snapshot.logEpoch'),
    seq: requireNonNegativeInteger(value.seq, 'snapshot.seq'),
    revision: requireFiniteNumber(value.revision, 'snapshot.revision'),
    control,
    rows,
    pendingInteractions
  }
  copyUnlisted(snapshot, value, SNAPSHOT_PARSED_KEYS)
  return snapshot
}

function parseDelta(value: unknown, path: string): ZcodeDelta {
  if (!isRecord(value)) {
    fail(`${path} must be an object`)
  }
  const op = requireString(value.op, `${path}.op`)
  switch (op) {
    case 'row.appended':
    case 'row.upserted':
      return { ...value, op, row: parseRow(value.row, `${path}.row`) }
    case 'row.removed':
      return {
        ...value,
        op,
        fromRowId: requireNonNegativeInteger(value.fromRowId, `${path}.fromRowId`)
      }
    case 'row.delta':
      return {
        ...value,
        op,
        rowId: requireNonNegativeInteger(value.rowId, `${path}.rowId`),
        path: requireString(value.path, `${path}.path`),
        append: requireStringOrEmpty(value.append, `${path}.append`)
      }
    case 'state.updated':
      if (!isRecord(value.patch)) {
        fail(`${path}.patch must be an object`)
      }
      return { ...value, op, patch: value.patch }
    default:
      // 新操作按 additive 规则忽略，不能因插件字段阻断会话。
      return { ...value, op }
  }
}

export function parseZcodeLogicalFrame(value: unknown): ZcodeLogicalFrame {
  if (!isRecord(value)) {
    fail('ZCode logical frame must be an object')
  }
  const topic = requireString(value.topic, 'frame.topic')
  const subscriptionId = requireString(value.subscriptionId, 'frame.subscriptionId')
  const fromSeq = requireNonNegativeInteger(value.fromSeq, 'frame.fromSeq')
  const toSeq = requireNonNegativeInteger(value.toSeq, 'frame.toSeq')
  if (toSeq < fromSeq) {
    fail('frame.toSeq must not be smaller than frame.fromSeq')
  }
  if (typeof value.sentAt !== 'number' && typeof value.sentAt !== 'string') {
    fail('frame.sentAt must be a number or string')
  }
  if (!isRecord(value.payload)) {
    fail('frame.payload must be an object')
  }
  const base = { topic, subscriptionId, fromSeq, toSeq, sentAt: value.sentAt }
  if (value.payload.kind === 'snapshot') {
    if (fromSeq !== 0) {
      fail('snapshot frame must have fromSeq 0')
    }
    return {
      ...base,
      payload: { kind: 'snapshot', snapshot: parseSnapshot(value.payload.snapshot) }
    }
  }
  if (value.payload.kind === 'deltas') {
    if (!Array.isArray(value.payload.deltas)) {
      fail('delta frame payload.deltas must be an array')
    }
    return {
      ...base,
      payload: {
        kind: 'deltas',
        deltas: value.payload.deltas.map((delta, index) =>
          parseDelta(delta, `frame.payload.deltas[${index}]`)
        )
      }
    }
  }
  fail('frame.payload.kind must be snapshot or deltas')
}
