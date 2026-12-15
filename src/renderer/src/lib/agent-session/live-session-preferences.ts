import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

// Local reference preferences for live sessions: aliases and "frequent" pins, per host and session.
export type LiveSessionPreference = { alias?: string; pinned?: boolean }
export type LiveSessionPreferences = Readonly<Record<string, LiveSessionPreference>>

export const LIVE_SESSION_PREFERENCES_STORAGE_KEY = 'orca.liveSessionPreferences.v1'
const ALIAS_MAX_LENGTH = 200
const SHORT_SESSION_ID_LENGTH = 8

type StoredPreferences = Record<string, Record<string, LiveSessionPreference>>

const EMPTY: LiveSessionPreferences = Object.freeze({})
let stored: StoredPreferences | null = null
let revision = 0
const snapshots = new Map<string, LiveSessionPreferences>()
const listeners = new Set<() => void>()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeAlias(value: string): string {
  return Array.from(value.trim()).slice(0, ALIAS_MAX_LENGTH).join('')
}

function readStored(): StoredPreferences {
  let raw: string | null = null
  try {
    raw = storage()?.getItem(LIVE_SESSION_PREFERENCES_STORAGE_KEY) ?? null
  } catch {
    return {}
  }
  if (!raw) {
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!isRecord(parsed)) {
    return {}
  }
  const result: StoredPreferences = {}
  for (const [hostId, hostValue] of Object.entries(parsed)) {
    if (!isRecord(hostValue)) {
      continue
    }
    const sessions: Record<string, LiveSessionPreference> = {}
    for (const [sessionId, value] of Object.entries(hostValue)) {
      if (!isRecord(value)) {
        continue
      }
      const alias = typeof value.alias === 'string' ? normalizeAlias(value.alias) : ''
      const pinned = value.pinned === true
      if (!alias && !pinned) {
        continue
      }
      sessions[sessionId] = {
        ...(alias ? { alias } : {}),
        ...(pinned ? { pinned: true } : {})
      }
    }
    if (Object.keys(sessions).length > 0) {
      result[hostId] = sessions
    }
  }
  return result
}

function loaded(): StoredPreferences {
  stored ??= readStored()
  return stored
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function commit(next: StoredPreferences, changedHostId: string): void {
  stored = next
  snapshots.delete(changedHostId)
  revision += 1
  try {
    storage()?.setItem(LIVE_SESSION_PREFERENCES_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 存储不可用时仍保留当前窗口的内存偏好。
  }
  notify()
}

function baseForWrite(): StoredPreferences {
  return storage() ? readStored() : (stored ?? {})
}

function replaceEntry(
  current: StoredPreferences,
  hostId: ExecutionHostId,
  sessionId: string,
  entry: LiveSessionPreference | null
): StoredPreferences {
  const host = current[hostId] ?? {}
  const nextHost = { ...host }
  if (entry) {
    nextHost[sessionId] = entry
  } else {
    delete nextHost[sessionId]
  }
  const next = { ...current }
  if (Object.keys(nextHost).length > 0) {
    next[hostId] = nextHost
  } else {
    delete next[hostId]
  }
  return next
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== LIVE_SESSION_PREFERENCES_STORAGE_KEY) {
    return
  }
  stored = null
  snapshots.clear()
  revision += 1
  notify()
}

/** 订阅偏好变化（含其他窗口写入），供侧边栏命名等非 React 观察者刷新。 */
export function subscribeLiveSessionPreferences(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
    stored = null
    snapshots.clear()
    revision += 1
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

/** 仅用于缓存失效比较，每次偏好变化递增。 */
export function liveSessionPreferencesRevision(): number {
  return revision
}

function hostPreferences(hostId: ExecutionHostId | null): LiveSessionPreferences {
  if (hostId === null) {
    return EMPTY
  }
  const cached = snapshots.get(hostId)
  if (cached) {
    return cached
  }
  const sessions = loaded()[hostId]
  const snapshot: LiveSessionPreferences =
    sessions && Object.keys(sessions).length > 0 ? Object.freeze({ ...sessions }) : EMPTY
  snapshots.set(hostId, snapshot)
  return snapshot
}

/** 同步读取某主机的存活对话偏好，快照在偏好变化前保持引用稳定。 */
export function readLiveSessionPreferences(hostId: ExecutionHostId | null): LiveSessionPreferences {
  return hostPreferences(hostId)
}

/** 响应式读取某主机的存活对话偏好；hostId 为 null 时返回稳定的空快照。 */
export function useLiveSessionPreferences(hostId: ExecutionHostId | null): LiveSessionPreferences {
  return useSyncExternalStore(
    subscribeLiveSessionPreferences,
    () => hostPreferences(hostId),
    () => EMPTY
  )
}

/** 设置引用别名；空白别名会清除别名，不影响原会话名或其他主机。 */
export function setLiveSessionAlias(
  hostId: ExecutionHostId,
  sessionId: string,
  alias: string
): void {
  if (!hostId || !sessionId) {
    return
  }
  const normalized = normalizeAlias(alias)
  const current = baseForWrite()
  const existing = current[hostId]?.[sessionId]
  if ((existing?.alias ?? '') === normalized) {
    return
  }
  const entry: LiveSessionPreference | null =
    normalized || existing?.pinned
      ? {
          ...(normalized ? { alias: normalized } : {}),
          ...(existing?.pinned ? { pinned: true } : {})
        }
      : null
  commit(replaceEntry(current, hostId, sessionId, entry), hostId)
}

/** 固定或取消固定到常用对话；与标签页的 Pin Tab 无关。 */
export function setLiveSessionPinned(
  hostId: ExecutionHostId,
  sessionId: string,
  pinned: boolean
): void {
  if (!hostId || !sessionId) {
    return
  }
  const current = baseForWrite()
  const existing = current[hostId]?.[sessionId]
  if ((existing?.pinned === true) === pinned) {
    return
  }
  const entry: LiveSessionPreference | null =
    existing?.alias || pinned
      ? {
          ...(existing?.alias ? { alias: existing.alias } : {}),
          ...(pinned ? { pinned: true } : {})
        }
      : null
  commit(replaceEntry(current, hostId, sessionId, entry), hostId)
}

/** “工作区 / 标题”引用标签；同名或无名时追加 #短ID，标题由调用者优先传别名。 */
export function liveSessionReferenceLabel(
  workspaceName: string,
  title: string,
  sessionId: string,
  duplicate = false
): string {
  const workspace = workspaceName.trim()
  const name = title.trim()
  const shortId = sessionId.trim().slice(0, SHORT_SESSION_ID_LENGTH)
  const base = workspace && name ? `${workspace} / ${name}` : name || workspace
  const suffix = !name || duplicate ? `#${shortId}` : ''
  return [base, suffix].filter(Boolean).join(' ')
}
