import { fail, isRecord } from './zcode-protocol-core'
import type { ZcodeRow } from './zcode-protocol-types'

export type ZcodeCompactMarker = {
  type: 'compact'
  origin: 'manual' | 'auto'
  status: 'running' | 'success' | 'failed' | 'noop' | 'cancelled'
  tokensBefore?: number
  tokensAfter?: number
  summaryRef?: string
}

export function readZcodeCompactMarker(row: ZcodeRow): {
  marker: ZcodeCompactMarker
  sourceCommandId?: string
} | null {
  if (row.kind !== 'timelineMarker') {
    return null
  }
  const raw = row.marker
  if (!isRecord(raw) || raw.type !== 'compact') {
    return null
  }
  if (raw.origin !== 'manual' && raw.origin !== 'auto') {
    fail('compact marker origin must be manual or auto')
  }
  if (
    raw.status !== 'running' &&
    raw.status !== 'success' &&
    raw.status !== 'failed' &&
    raw.status !== 'noop' &&
    raw.status !== 'cancelled'
  ) {
    fail('compact marker status is invalid')
  }
  if (raw.tokensBefore !== undefined && typeof raw.tokensBefore !== 'number') {
    fail('compact marker tokensBefore must be a number')
  }
  if (raw.tokensAfter !== undefined && typeof raw.tokensAfter !== 'number') {
    fail('compact marker tokensAfter must be a number')
  }
  if (raw.summaryRef !== undefined && typeof raw.summaryRef !== 'string') {
    fail('compact marker summaryRef must be a string')
  }
  return {
    marker: {
      type: 'compact',
      origin: raw.origin,
      status: raw.status,
      ...(raw.tokensBefore === undefined ? {} : { tokensBefore: raw.tokensBefore }),
      ...(raw.tokensAfter === undefined ? {} : { tokensAfter: raw.tokensAfter }),
      ...(raw.summaryRef === undefined ? {} : { summaryRef: raw.summaryRef })
    },
    ...(typeof row.sourceCommandId === 'string' ? { sourceCommandId: row.sourceCommandId } : {})
  }
}
