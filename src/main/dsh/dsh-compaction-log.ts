/** DSH v4 日志压缩事件规约（无 I/O）。 */
import { isDshSubagentHeader } from './dsh-session-transcript'

const FORMAT_VERSION = 4

export type DshCompactionState = {
  sawHeader: boolean
  seeded: boolean
  inherited: boolean
  latestId: string | null
  open: { id: string; command?: string; turn: number | null; summarized: boolean } | null
  invalid: boolean
}

type CompactionOwner = { id: string; command?: string; turn: number | null }
type SummaryOwner = { id: string; command?: string }
type CompactionEvent = Record<string, unknown> & {
  type: string
  data: Record<string, unknown>
}

export function createDshCompactionState(): DshCompactionState {
  return {
    sawHeader: false,
    seeded: false,
    inherited: false,
    latestId: null,
    open: null,
    invalid: false
  }
}

export function cloneDshCompactionState(state: DshCompactionState): DshCompactionState {
  return { ...state, open: state.open ? { ...state.open } : null }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCount(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0)
  )
}

function parseHeader(header: Record<string, unknown>, id: string, cwd: string): boolean | null {
  if (header.type !== 'session' || header.version !== FORMAT_VERSION || header.id !== id) {
    return null
  }
  if (header.cwd !== cwd || !isCount(header.createdAt) || typeof header.isSeeded !== 'boolean') {
    return null
  }
  if (!isCount(header.delegationDepth) || isDshSubagentHeader(header)) {
    return null
  }
  if (header.origin !== undefined && header.origin !== 'subagent') {
    return null
  }
  return header.isSeeded
}

function isEventRow(row: Record<string, unknown>): row is CompactionEvent {
  return (
    typeof row.type === 'string' &&
    row.type !== 'session' &&
    isCount(row.seq) &&
    typeof row.time === 'number' &&
    Number.isSafeInteger(row.time) &&
    isRecord(row.data)
  )
}

function parseIdentity(data: unknown): SummaryOwner | null {
  if (!isRecord(data) || typeof data.compactionId !== 'string' || !data.compactionId) {
    return null
  }
  const command = data.sourceCommandId
  if (command !== undefined && (typeof command !== 'string' || !command)) {
    return null
  }
  return { id: data.compactionId, command }
}

function parseOwnerData(data: unknown, allowError: boolean): CompactionOwner | null {
  const base = parseIdentity(data)
  if (!base || !isRecord(data)) {
    return null
  }
  if (data.error !== undefined && (!allowError || typeof data.error !== 'string')) {
    return null
  }
  const turn = data.turn
  if (turn !== null && !isCount(turn)) {
    return null
  }
  return { ...base, turn }
}

function consumeEndSeed(state: DshCompactionState, event: CompactionEvent): void {
  state.open = null
  const inherited = event.data.inherited
  if (inherited !== undefined && inherited !== true) {
    state.invalid = true
    return
  }
  if (inherited !== true) {
    return
  }
  if (!state.seeded) {
    state.invalid = true
    return
  }
  // 继承前缀止于最后一条 inherited 标记。
  state.inherited = false
  state.latestId = null
}

function consumeStart(state: DshCompactionState, data: unknown): void {
  if (state.open) {
    state.open = null
    return
  }
  const owner = parseOwnerData(data, false)
  if (owner) {
    state.open = { ...owner, summarized: false }
  }
}

function consumeSummary(state: DshCompactionState, data: unknown): void {
  const open = state.open
  const owner = open ? parseIdentity(data) : null
  if (
    !open ||
    !owner ||
    open.summarized ||
    owner.id !== open.id ||
    owner.command !== open.command
  ) {
    state.open = null
    return
  }
  open.summarized = true
}

function consumeEnd(state: DshCompactionState, data: unknown): void {
  const open = state.open
  state.open = null
  const owner = open ? parseOwnerData(data, true) : null
  if (
    !open ||
    !owner ||
    owner.id !== open.id ||
    owner.command !== open.command ||
    owner.turn !== open.turn
  ) {
    return
  }
  if (isRecord(data) && data.error !== undefined) {
    return
  }
  if (open.summarized) {
    state.latestId = open.id
  }
}

function consumeEvent(state: DshCompactionState, event: CompactionEvent): void {
  if (event.type === 'session/end-seed') {
    consumeEndSeed(state, event)
    return
  }
  if (state.inherited) {
    return
  }
  if (event.type === 'compaction/start') {
    consumeStart(state, event.data)
    return
  }
  if (event.type === 'compaction/summary') {
    consumeSummary(state, event.data)
    return
  }
  if (event.type === 'compaction/end') {
    consumeEnd(state, event.data)
  }
}

export function applyDshCompactionLine(
  state: DshCompactionState,
  line: string,
  id: string,
  cwd: string
): void {
  if (state.invalid) {
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    state.invalid = true
    return
  }
  if (!isRecord(parsed)) {
    state.invalid = true
    return
  }
  if (!state.sawHeader) {
    const seeded = parseHeader(parsed, id, cwd)
    if (seeded === null) {
      state.invalid = true
      return
    }
    state.sawHeader = true
    state.seeded = seeded
    state.inherited = seeded
    return
  }
  if (!isEventRow(parsed)) {
    state.invalid = true
    return
  }
  consumeEvent(state, parsed)
}
