import {
  ZcodeProtocolError,
  isRecord,
  parseZcodePendingInteraction,
  parseZcodeSessionControl,
  type ZcodePendingInteraction,
  type ZcodeSnapshot
} from './zcode-protocol'

function parsePendingInteractions(value: unknown): ZcodePendingInteraction[] {
  if (!Array.isArray(value)) {
    throw new ZcodeProtocolError('state.updated pendingInteractions must be an array')
  }
  return value.map((item, index) =>
    parseZcodePendingInteraction(item, `state.updated pendingInteractions[${index}]`)
  )
}

function validateStatePatch(patch: Record<string, unknown>): void {
  if (patch.control !== undefined) {
    if (!isRecord(patch.control) || typeof patch.control.phase !== 'string') {
      throw new ZcodeProtocolError('state.updated control patch is malformed')
    }
  }
  if (patch.pendingInteractions !== undefined) {
    if (!Array.isArray(patch.pendingInteractions)) {
      throw new ZcodeProtocolError('state.updated pendingInteractions must be an array')
    }
    for (const item of patch.pendingInteractions) {
      if (
        !isRecord(item) ||
        typeof item.interactionId !== 'string' ||
        typeof item.kind !== 'string'
      ) {
        throw new ZcodeProtocolError('state.updated pendingInteractions item is malformed')
      }
    }
  }
  if (patch.usage !== undefined && !isRecord(patch.usage)) {
    throw new ZcodeProtocolError('state.updated usage must be an object')
  }
}

function mergeStatePatch(current: ZcodeSnapshot, patch: Record<string, unknown>): ZcodeSnapshot {
  const next: ZcodeSnapshot = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'control') {
      next.control = parseZcodeSessionControl(value)
      continue
    }
    if (key === 'pendingInteractions' && value !== undefined) {
      next.pendingInteractions = parsePendingInteractions(value)
      continue
    }
    next[key] = value
  }
  return next
}

export function applyZcodeStatePatch(
  current: ZcodeSnapshot,
  patch: Record<string, unknown>
): ZcodeSnapshot {
  validateStatePatch(patch)
  return mergeStatePatch(current, patch)
}
