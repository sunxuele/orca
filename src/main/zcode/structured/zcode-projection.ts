import type { SessionUpdate } from '../../acp/generated/acp-protocol.generated'
import type { ZcodeCompactionTracker } from './zcode-compaction'
import {
  ZcodeProtocolError,
  isRecord,
  readZcodeCompactMarker,
  type ZcodeCompactMarker,
  type ZcodeDelta,
  type ZcodeRow,
  type ZcodeSnapshot
} from './zcode-protocol'
import { applyZcodeStatePatch } from './zcode-state-patch'
import { buildToolUpdate, mapToolStatus, validateToolRow } from './zcode-tool-projection'

type ProjectionCallbacks = {
  sessionId: () => string | undefined
  emptyState: () => ZcodeSnapshot
  emitUpdate: (update: SessionUpdate) => void
  diagnose: (message: string) => void
  onTurnHeader: (row: ZcodeRow) => void
  onPendingInteractions: () => void
  compaction: ZcodeCompactionTracker
}

export class ZcodeProjection {
  private readonly rows = new Map<number, ZcodeRow>()
  private currentState: ZcodeSnapshot | null = null
  private lastUsageKey?: string

  constructor(private readonly callbacks: ProjectionCallbacks) {}

  get state(): ZcodeSnapshot | null {
    return this.currentState
  }

  reset(): void {
    this.rows.clear()
    this.currentState = null
    this.lastUsageKey = undefined
    this.callbacks.compaction.reset()
  }

  applySnapshot(snapshot: ZcodeSnapshot): void {
    this.rows.clear()
    for (const row of snapshot.rows.window) {
      this.rows.set(row.rowId, { ...row })
    }
    this.callbacks.compaction.resetFromSnapshot(snapshot)
    this.currentState = snapshot
    this.lastUsageKey = this.usageKeyFromSnapshot(snapshot)
  }

  applyDelta(delta: ZcodeDelta): void {
    switch (delta.op) {
      case 'row.appended':
      case 'row.upserted':
        if (!delta.row) {
          throw new ZcodeProtocolError('row update delta is missing a row')
        }
        this.applyRowLive(delta.row)
        return
      case 'row.removed':
        if (typeof delta.fromRowId !== 'number') {
          throw new ZcodeProtocolError('row.removed delta is missing fromRowId')
        }
        this.rows.delete(delta.fromRowId)
        this.callbacks.compaction.remove(delta.fromRowId)
        return
      case 'row.delta':
        this.applyRowFieldDelta(delta)
        return
      case 'state.updated':
        if (!isRecord(delta.patch)) {
          throw new ZcodeProtocolError('state.updated delta is missing a patch')
        }
        this.applyStatePatch(delta.patch)
    }
  }

  findTurnHeaderState(commandId: string): string | null {
    for (const row of this.rows.values()) {
      if (
        row.kind === 'turnHeader' &&
        row.sourceCommandId === commandId &&
        typeof row.state === 'string'
      ) {
        return row.state
      }
    }
    return null
  }

  findCompactMarker(commandId: string): ZcodeCompactMarker | null {
    return this.callbacks.compaction.markerForCommand(commandId)
  }

  private applyRowLive(row: ZcodeRow): void {
    const previous = this.rows.get(row.rowId)
    this.rows.set(row.rowId, { ...row })
    if (row.kind === 'turnHeader') {
      this.callbacks.onTurnHeader(row)
      return
    }
    if (row.kind === 'assistantText' || row.kind === 'reasoning') {
      if (typeof row.text !== 'string') {
        throw new ZcodeProtocolError(`${row.kind} row text must be a string`)
      }
      this.emitTextRow(row, previous)
      return
    }
    if (row.kind === 'toolCall') {
      const update = buildToolUpdate(row, previous)
      if (update) {
        this.callbacks.emitUpdate(update)
      }
      return
    }
    const read = readZcodeCompactMarker(row)
    if (read) {
      this.callbacks.compaction.handleLive(row, read.sourceCommandId, read.marker)
    }
  }

  private emitTextRow(row: ZcodeRow, previous: ZcodeRow | undefined): void {
    const text = typeof row.text === 'string' ? row.text : ''
    if (!text) {
      return
    }
    const channel = row.kind === 'assistantText' ? 'agent_message_chunk' : 'agent_thought_chunk'
    const messageId = `zcode-${this.callbacks.sessionId() ?? 'session'}-row-${row.rowId}`
    const previousText = typeof previous?.text === 'string' ? previous.text : ''
    if (!previous || previousText.length === 0) {
      this.emitTextChunk(channel, text, messageId)
      return
    }
    if (text === previousText) {
      return
    }
    if (text.startsWith(previousText)) {
      const appended = text.slice(previousText.length)
      if (appended) {
        this.emitTextChunk(channel, appended, messageId)
      }
      return
    }
    this.callbacks.diagnose(
      `ZCode ${row.kind} row ${row.rowId} text was rewritten; ignored to avoid duplicate output`
    )
  }

  private emitTextChunk(
    channel: 'agent_message_chunk' | 'agent_thought_chunk',
    text: string,
    messageId: string
  ): void {
    const update: SessionUpdate = {
      sessionUpdate: channel,
      content: { type: 'text', text },
      messageId
    }
    this.callbacks.emitUpdate(update)
  }

  private applyRowFieldDelta(delta: ZcodeDelta): void {
    if (typeof delta.rowId !== 'number') {
      throw new ZcodeProtocolError('row.delta is missing rowId')
    }
    if (typeof delta.path !== 'string' || typeof delta.append !== 'string') {
      throw new ZcodeProtocolError('row.delta requires a path and string append')
    }
    const row = this.rows.get(delta.rowId)
    if (!row) {
      throw new ZcodeProtocolError(`row.delta references unknown row ${delta.rowId}`)
    }
    if (delta.path === 'text') {
      this.applyTextDelta(row, delta.append)
      return
    }
    if (delta.path === 'inputText') {
      this.applyToolInputDelta(row, delta.append)
      return
    }
    if (delta.path === 'output.text') {
      this.applyToolOutputDelta(row, delta.append)
      return
    }
    if (delta.path === 'summaryText') {
      row.summaryText = (typeof row.summaryText === 'string' ? row.summaryText : '') + delta.append
    }
  }

  private applyTextDelta(row: ZcodeRow, append: string): void {
    if (row.kind !== 'assistantText' && row.kind !== 'reasoning') {
      return
    }
    row.text = (typeof row.text === 'string' ? row.text : '') + append
    if (!append) {
      return
    }
    const channel = row.kind === 'assistantText' ? 'agent_message_chunk' : 'agent_thought_chunk'
    this.emitTextChunk(
      channel,
      append,
      `zcode-${this.callbacks.sessionId() ?? 'session'}-row-${row.rowId}`
    )
  }

  private applyToolInputDelta(row: ZcodeRow, append: string): void {
    if (row.kind !== 'toolCall') {
      return
    }
    validateToolRow(row)
    row.inputText = String(row.inputText ?? '') + append
    if (row.input === undefined) {
      const update: SessionUpdate = {
        sessionUpdate: 'tool_call_update',
        toolCallId: String(row.toolCallId),
        status: mapToolStatus(row.status),
        rawInput: row.inputText
      }
      this.callbacks.emitUpdate(update)
    }
  }

  private applyToolOutputDelta(row: ZcodeRow, append: string): void {
    if (row.kind !== 'toolCall') {
      return
    }
    validateToolRow(row)
    if (!isRecord(row.output) || typeof row.output.text !== 'string') {
      throw new ZcodeProtocolError('row.delta output.text requires toolCall output text')
    }
    const nextOutput = { ...row.output, text: row.output.text + append }
    row.output = nextOutput
    const update: SessionUpdate = {
      sessionUpdate: 'tool_call_update',
      toolCallId: String(row.toolCallId),
      status: mapToolStatus(row.status),
      rawOutput: nextOutput.text
    }
    this.callbacks.emitUpdate(update)
  }

  private applyStatePatch(patch: Record<string, unknown>): void {
    const current = this.currentState ?? this.callbacks.emptyState()
    this.currentState = applyZcodeStatePatch(current, patch)
    if (patch.pendingInteractions !== undefined) {
      this.callbacks.onPendingInteractions()
    }
    if (patch.usage !== undefined) {
      this.maybeEmitUsage(patch.usage)
    }
  }

  private maybeEmitUsage(usage: unknown): void {
    const key = this.usageKey(usage)
    if (!key) {
      this.callbacks.diagnose('ZCode contextWindow usage is not usable; usage_update skipped')
      return
    }
    if (key === this.lastUsageKey) {
      return
    }
    this.lastUsageKey = key
    const [used, size] = key.split('/').map(Number)
    this.callbacks.emitUpdate({ sessionUpdate: 'usage_update', used, size })
  }

  private usageKeyFromSnapshot(snapshot: ZcodeSnapshot): string | undefined {
    return this.usageKey(snapshot.usage)
  }

  private usageKey(usage: unknown): string | undefined {
    if (!isRecord(usage) || !isRecord(usage.contextWindow)) {
      return undefined
    }
    const { usedTokens: used, maxTokens: size } = usage.contextWindow
    if (
      typeof used !== 'number' ||
      typeof size !== 'number' ||
      !Number.isInteger(used) ||
      !Number.isInteger(size) ||
      used < 0 ||
      size <= 0
    ) {
      return undefined
    }
    return `${used}/${size}`
  }
}
