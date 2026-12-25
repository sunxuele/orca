/** Per-host model choices for a remote team, keyed by stable host identity, agent, and original model. */
export const REMOTE_TEAM_MODEL_MEMORY_STORAGE_KEY = 'orca.remoteTeamModelMemory.v1'

export type RemoteTeamModelMemoryEntry = {
  model: string
  effort: string | null
  originalEffort: string | null
  /** Set when the user explicitly chose the agent default over an original effort. */
  clearedEffort?: true
}

export type RemoteTeamModelHostIdentity = {
  environmentId: string
  hostKeyFingerprint?: string | null
  installationId?: string | null
}

type StoredRemoteTeamModelMemory = {
  version: 1
  entries: Record<string, RemoteTeamModelMemoryEntry>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function parseEntry(value: unknown): RemoteTeamModelMemoryEntry | null {
  if (!isRecord(value)) {
    return null
  }
  const { model, effort, originalEffort, clearedEffort } = value
  if (typeof model !== 'string' || !model.trim()) {
    return null
  }
  if (effort !== null && (typeof effort !== 'string' || !effort.trim())) {
    return null
  }
  if (originalEffort !== null && (typeof originalEffort !== 'string' || !originalEffort.trim())) {
    return null
  }
  if (clearedEffort !== undefined && clearedEffort !== true) {
    return null
  }
  return {
    model,
    effort,
    originalEffort,
    ...(clearedEffort === true ? { clearedEffort: true as const } : {})
  }
}

function readStoredMemory(): StoredRemoteTeamModelMemory {
  const store = storage()
  if (!store) {
    return { version: 1, entries: {} }
  }
  try {
    const raw = store.getItem(REMOTE_TEAM_MODEL_MEMORY_STORAGE_KEY)
    if (!raw) {
      return { version: 1, entries: {} }
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.entries)) {
      return { version: 1, entries: {} }
    }
    const entries: Record<string, RemoteTeamModelMemoryEntry> = {}
    for (const [key, value] of Object.entries(parsed.entries)) {
      const entry = parseEntry(value)
      if (entry) {
        entries[key] = entry
      }
    }
    return { version: 1, entries }
  } catch {
    return { version: 1, entries: {} }
  }
}

function writeStoredMemory(memory: StoredRemoteTeamModelMemory): void {
  const store = storage()
  if (!store) {
    return
  }
  try {
    store.setItem(REMOTE_TEAM_MODEL_MEMORY_STORAGE_KEY, JSON.stringify(memory))
  } catch {
    // Storage can be disabled or full; memory is an optimization, not a launch requirement.
  }
}

/** Stable across environment re-pairing when the host key or installation id is known. */
export function remoteTeamModelHostKey(identity: RemoteTeamModelHostIdentity): string {
  const installationId = identity.installationId?.trim()
  if (installationId) {
    return `installation:${installationId}`
  }
  const fingerprint = identity.hostKeyFingerprint?.trim()
  if (fingerprint) {
    return `fingerprint:${fingerprint}`
  }
  return `environment:${identity.environmentId.trim()}`
}

export function remoteTeamModelMemoryKey(
  hostKey: string,
  agent: string,
  originalModel: string
): string {
  return JSON.stringify([hostKey, agent, originalModel])
}

export function readRemoteTeamModelMemory(
  hostKey: string,
  agent: string,
  originalModel: string
): RemoteTeamModelMemoryEntry | null {
  const memory = readStoredMemory()
  return memory.entries[remoteTeamModelMemoryKey(hostKey, agent, originalModel)] ?? null
}

export function writeRemoteTeamModelMemory(
  hostKey: string,
  agent: string,
  originalModel: string,
  selection: { model: string; effort?: string; originalEffort?: string }
): void {
  const memory = readStoredMemory()
  memory.entries[remoteTeamModelMemoryKey(hostKey, agent, originalModel)] = {
    model: selection.model,
    effort: selection.effort ?? null,
    originalEffort: selection.originalEffort ?? null,
    ...(selection.originalEffort !== undefined && selection.effort === undefined
      ? { clearedEffort: true as const }
      : {})
  }
  writeStoredMemory(memory)
}

export function clearRemoteTeamModelMemory(
  hostKey: string,
  agent: string,
  originalModel: string
): void {
  const memory = readStoredMemory()
  const key = remoteTeamModelMemoryKey(hostKey, agent, originalModel)
  if (!(key in memory.entries)) {
    return
  }
  delete memory.entries[key]
  writeStoredMemory(memory)
}
