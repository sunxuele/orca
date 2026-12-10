const EFFORT_LABELS: Readonly<Record<string, string>> = {
  off: 'Off',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  'x-high': 'XHigh',
  max: 'Max'
}

function readableModelPart(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.trim() || null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const record = value as Record<string, unknown>
  for (const key of ['label', 'name', 'model', 'id']) {
    const candidate = record[key]
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }
  return null
}

/** DSH composes some model ids as JSON arrays; show the last readable segment, not the wire value. */
export function teamTaskModelLabel(model: string | null | undefined): string | null {
  const trimmed = model?.trim()
  if (!trimmed) {
    return null
  }
  if (!trimmed.startsWith('[')) {
    return trimmed
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) {
      return trimmed
    }
    for (let index = parsed.length - 1; index >= 0; index -= 1) {
      const label = readableModelPart(parsed[index])
      if (label) {
        return label
      }
    }
  } catch {
    return trimmed
  }
  return trimmed
}

/** Effort ids are wire values (`xhigh`); cards show the same words the pickers use. */
export function teamTaskEffortLabel(effort: string | null | undefined): string | null {
  const trimmed = effort?.trim()
  if (!trimmed) {
    return null
  }
  return EFFORT_LABELS[trimmed.toLowerCase()] ?? trimmed
}

export function teamTaskModelEffortLabel(
  model: string | null | undefined,
  effort: string | null | undefined
): string | null {
  const parts = [teamTaskModelLabel(model), teamTaskEffortLabel(effort)].filter(
    (part): part is string => part !== null
  )
  return parts.length ? parts.join(' · ') : null
}
