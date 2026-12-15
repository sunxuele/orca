// 按主机共享的存活会话目录：标签开关与可见性变化触发共享失效，一次读取服务该主机所有引用。
import { callBotRpc } from '@/lib/bot-hosts'
import { ownWorkspaceEntries } from '@/lib/workspace/ownership/own-workspace-entries'
import type { BotLiveSessionRow } from '../../../../shared/bots/bot-live-session'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'

export type LiveSessionHostAvailability = 'connected' | 'checking' | 'offline' | 'unknown'
export type LiveSessionDirectoryStatus = 'idle' | 'loading' | 'ready' | 'error'

export type LiveSessionDirectorySnapshot = {
  status: LiveSessionDirectoryStatus
  rows: ReadonlyMap<string, BotLiveSessionRow>
}

type DirectoryEntry = {
  snapshot: LiveSessionDirectorySnapshot
  listeners: Set<() => void>
  inFlight: boolean
  refreshAfterFlight: boolean
  refreshQueued: boolean
  availability: LiveSessionHostAvailability
  lastTabSignature: string
  stopWatchers: (() => void) | null
}

const EMPTY_ROWS: ReadonlyMap<string, BotLiveSessionRow> = new Map()
export const EMPTY_LIVE_SESSION_DIRECTORY: LiveSessionDirectorySnapshot = Object.freeze({
  status: 'idle',
  rows: EMPTY_ROWS
})

const directories = new Map<ExecutionHostId, DirectoryEntry>()

function directoryEntry(hostId: ExecutionHostId): DirectoryEntry {
  let entry = directories.get(hostId)
  if (!entry) {
    entry = {
      snapshot: EMPTY_LIVE_SESSION_DIRECTORY,
      listeners: new Set(),
      inFlight: false,
      refreshAfterFlight: false,
      refreshQueued: false,
      availability: 'checking',
      lastTabSignature: '',
      stopWatchers: null
    }
    directories.set(hostId, entry)
  }
  return entry
}

function publishDirectory(entry: DirectoryEntry): void {
  for (const listener of entry.listeners) {
    listener()
  }
}

/** 仅按本主机结构化会话 tab 的身份变化生成签名；开关 tab 触发共享失效，不逐标签读取。 */
function hostStructuredTabSignature(state: AppState, hostId: ExecutionHostId): string {
  const parts: string[] = []
  for (const [workspaceId, tabs] of ownWorkspaceEntries(state.unifiedTabsByWorktree)) {
    for (const tab of tabs ?? []) {
      if (
        tab.contentType === 'agent-session' &&
        structuredAgentSessionOwnerForTab(state, tab) === hostId
      ) {
        parts.push(`${workspaceId}\u0000${tab.id}\u0000${tab.entityId}`)
      }
    }
  }
  parts.sort()
  return parts.join('\n')
}

function settleDirectory(
  hostId: ExecutionHostId,
  entry: DirectoryEntry,
  snapshot: LiveSessionDirectorySnapshot
): void {
  if (directories.get(hostId) !== entry) {
    return
  }
  entry.inFlight = false
  entry.snapshot = snapshot
  publishDirectory(entry)
  const refreshAgain = entry.refreshAfterFlight
  entry.refreshAfterFlight = false
  if (
    refreshAgain &&
    entry.listeners.size > 0 &&
    entry.availability !== 'offline' &&
    entry.availability !== 'unknown'
  ) {
    queueMicrotask(() => {
      if (
        directories.get(hostId) === entry &&
        entry.listeners.size > 0 &&
        entry.availability !== 'offline' &&
        entry.availability !== 'unknown'
      ) {
        ensureLiveSessionDirectory(hostId, { retry: true })
      }
    })
  }
}

export function ensureLiveSessionDirectory(
  hostId: ExecutionHostId,
  options: { retry?: boolean } = {}
): void {
  if (!structuredAgentSessionTargetForHost(hostId)) {
    return
  }
  const entry = directoryEntry(hostId)
  if (entry.inFlight) {
    if (options.retry) {
      entry.refreshAfterFlight = true
    }
    return
  }
  if (!options.retry && (entry.snapshot.status === 'ready' || entry.snapshot.status === 'error')) {
    return
  }
  entry.inFlight = true
  if (entry.snapshot.status !== 'ready') {
    entry.snapshot = { ...entry.snapshot, status: 'loading' }
    publishDirectory(entry)
  }
  void callBotRpc<{ sessions: BotLiveSessionRow[] }>({ hostId }, 'bots.liveSessions.list', null)
    .then(({ sessions }) =>
      settleDirectory(hostId, entry, {
        status: 'ready',
        rows: new Map(sessions.map((session) => [session.sessionId, session]))
      })
    )
    .catch(() => settleDirectory(hostId, entry, { ...entry.snapshot, status: 'error' }))
}

function invalidateLiveSessionDirectory(hostId: ExecutionHostId): void {
  const entry = directories.get(hostId)
  if (!entry || entry.listeners.size === 0) {
    return
  }
  if (entry.availability === 'offline' || entry.availability === 'unknown') {
    return
  }
  if (entry.refreshQueued) {
    return
  }
  entry.refreshQueued = true
  queueMicrotask(() => {
    entry.refreshQueued = false
    if (directories.get(hostId) !== entry || entry.listeners.size === 0) {
      return
    }
    if (entry.availability === 'offline' || entry.availability === 'unknown') {
      return
    }
    ensureLiveSessionDirectory(hostId, { retry: true })
  })
}

function watchLiveSessionDirectory(hostId: ExecutionHostId, entry: DirectoryEntry): () => void {
  const stops: (() => void)[] = []
  entry.lastTabSignature = hostStructuredTabSignature(useAppStore.getState(), hostId)
  stops.push(
    useAppStore.subscribe((state, previous) => {
      if (state.unifiedTabsByWorktree === previous.unifiedTabsByWorktree) {
        return
      }
      const signature = hostStructuredTabSignature(state, hostId)
      if (signature === entry.lastTabSignature) {
        return
      }
      entry.lastTabSignature = signature
      invalidateLiveSessionDirectory(hostId)
    })
  )
  if (typeof document !== 'undefined') {
    const onVisibility = (): void => {
      if (!document.hidden) {
        invalidateLiveSessionDirectory(hostId)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    stops.push(() => document.removeEventListener('visibilitychange', onVisibility))
  }
  if (typeof window !== 'undefined') {
    const onFocus = (): void => {
      invalidateLiveSessionDirectory(hostId)
    }
    window.addEventListener('focus', onFocus)
    stops.push(() => window.removeEventListener('focus', onFocus))
  }
  return () => {
    for (const stop of stops) {
      stop()
    }
  }
}

export function subscribeLiveSessionDirectory(
  hostId: ExecutionHostId,
  listener: () => void
): () => void {
  const entry = directoryEntry(hostId)
  entry.listeners.add(listener)
  if (entry.listeners.size === 1) {
    entry.stopWatchers = watchLiveSessionDirectory(hostId, entry)
  }
  return () => {
    entry.listeners.delete(listener)
    if (entry.listeners.size === 0) {
      entry.stopWatchers?.()
      entry.stopWatchers = null
      directories.delete(hostId)
    }
  }
}

export function readLiveSessionDirectory(
  hostId: ExecutionHostId | null
): LiveSessionDirectorySnapshot {
  return hostId === null
    ? EMPTY_LIVE_SESSION_DIRECTORY
    : (directories.get(hostId)?.snapshot ?? EMPTY_LIVE_SESSION_DIRECTORY)
}

export function setLiveSessionDirectoryAvailability(
  hostId: ExecutionHostId,
  availability: LiveSessionHostAvailability
): void {
  const entry = directories.get(hostId)
  if (entry) {
    entry.availability = availability
  }
}
