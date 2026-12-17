import type { SessionUpdate } from '../../acp/generated/acp-protocol.generated'
import {
  readZcodeCompactMarker,
  type ZcodeCompactMarker,
  type ZcodeRow,
  type ZcodeSnapshot
} from './zcode-protocol'

type CompactRowState = {
  status: ZcodeCompactMarker['status']
  signalledStatus?: ZcodeCompactMarker['status']
  sourceCommandId?: string
  origin: ZcodeCompactMarker['origin']
}

type CompactionCallbacks = {
  sessionId: () => string | undefined
  emitUpdate: (update: SessionUpdate) => void
  diagnose: (message: string) => void
  onTerminalMarker: (sourceCommandId: string | undefined, marker: ZcodeCompactMarker) => void
}

function compactionSignal(
  status: ZcodeCompactMarker['status'],
  compactionId: string
): SessionUpdate | null {
  switch (status) {
    case 'running':
      return { sessionUpdate: 'compaction_update', compactionId, status: 'in_progress' }
    case 'success':
      return { sessionUpdate: 'compaction_update', compactionId, status: 'completed' }
    case 'failed':
      return {
        sessionUpdate: 'compaction_update',
        compactionId,
        status: 'failed',
        error: 'ZCode compaction failed'
      }
    case 'cancelled':
      return { sessionUpdate: 'compaction_update', compactionId, status: 'cancelled' }
    case 'noop':
      return null
  }
}

/** 仅实时 delta 的压缩 marker 状态迁移会发出标准 compaction_update。 */
export class ZcodeCompactionTracker {
  private readonly rows = new Map<number, CompactRowState>()

  constructor(private readonly callbacks: CompactionCallbacks) {}

  resetFromSnapshot(snapshot: ZcodeSnapshot): void {
    this.rows.clear()
    for (const row of snapshot.rows.window) {
      if (row.kind !== 'timelineMarker') {
        continue
      }
      const read = readZcodeCompactMarker(row)
      if (!read) {
        continue
      }
      this.rows.set(row.rowId, {
        status: read.marker.status,
        signalledStatus: read.marker.status,
        ...(read.sourceCommandId ? { sourceCommandId: read.sourceCommandId } : {}),
        origin: read.marker.origin
      })
    }
  }

  reset(): void {
    this.rows.clear()
  }

  remove(rowId: number): void {
    this.rows.delete(rowId)
  }

  handleLive(row: ZcodeRow, sourceCommandId: string | undefined, marker: ZcodeCompactMarker): void {
    const previous = this.rows.get(row.rowId)
    const signalled = previous?.signalledStatus
    const next: CompactRowState = {
      status: marker.status,
      signalledStatus: signalled,
      ...(sourceCommandId ? { sourceCommandId } : {}),
      origin: marker.origin
    }
    this.rows.set(row.rowId, next)
    if (marker.status !== signalled) {
      this.emitSignal(row.rowId, marker)
      next.signalledStatus = marker.status
    }
    if (sourceCommandId && marker.status !== 'running') {
      this.callbacks.onTerminalMarker(sourceCommandId, marker)
    }
  }

  markerForCommand(commandId: string): ZcodeCompactMarker | null {
    for (const state of this.rows.values()) {
      if (state.sourceCommandId === commandId) {
        return { type: 'compact', origin: state.origin, status: state.status }
      }
    }
    return null
  }

  private emitSignal(rowId: number, marker: ZcodeCompactMarker): void {
    const compactionId = `zcode-compact-${this.callbacks.sessionId() ?? 'session'}-${rowId}`
    const update = compactionSignal(marker.status, compactionId)
    if (update) {
      this.callbacks.emitUpdate(update)
      return
    }
    this.callbacks.diagnose(
      `ZCode compaction skipped (noop) for row ${rowId}; not reported as completed`
    )
  }
}
