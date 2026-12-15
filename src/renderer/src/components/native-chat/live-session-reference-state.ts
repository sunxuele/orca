// 存活会话引用的状态、目录读取与标签显示逻辑；目录实现独立共享，不逐标签拉取。
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { BotLiveSessionRow } from '../../../../shared/bots/bot-live-session'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import type { LiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import { liveSessionReferenceLabel } from '@/lib/agent-session/live-session-preferences'
import {
  ensureLiveSessionDirectory,
  readLiveSessionDirectory,
  setLiveSessionDirectoryAvailability,
  subscribeLiveSessionDirectory,
  type LiveSessionDirectorySnapshot,
  type LiveSessionDirectoryStatus,
  type LiveSessionHostAvailability
} from './live-session-reference-directory'

export type {
  LiveSessionDirectorySnapshot,
  LiveSessionDirectoryStatus,
  LiveSessionHostAvailability
} from './live-session-reference-directory'

export type LiveSessionDisplayState = {
  kind: 'live' | 'closed' | 'offline' | 'loading' | 'unknown'
  /** `working` / `waiting` / `idle` 等原状态字符串；仅 live 时存在。 */
  status?: string
}

/** 本机恒可用；配对主机区分连接中、离线与未知，离线不能当关闭。 */
export function useLiveSessionHostAvailability(
  hostId: ExecutionHostId | null
): LiveSessionHostAvailability {
  const parsed = hostId === null ? null : parseExecutionHostId(hostId)
  const environmentId = parsed?.kind === 'runtime' ? parsed.environmentId : null
  const connection = useRuntimeHostStatusSelector(environmentId, (entry) =>
    environmentId === null ? null : runtimeHostConnectionStateForEntry(entry)
  )
  if (hostId === null || parsed === null) {
    return 'unknown'
  }
  if (parsed.kind === 'local') {
    return 'connected'
  }
  if (parsed.kind !== 'runtime') {
    return 'unknown'
  }
  if (connection === 'connected' || connection === 'workspace-window-closed') {
    return 'connected'
  }
  if (connection === 'disconnected') {
    return 'offline'
  }
  if (
    connection === 'checking' ||
    connection === 'reconnecting' ||
    connection === 'runtime-unavailable'
  ) {
    return 'checking'
  }
  return 'unknown'
}

/** 同一主机的所有引用共享目录读取；挂载、重连或 tab/可见性失效时统一刷新。 */
export function useLiveSessionDirectory(
  hostId: ExecutionHostId | null
): LiveSessionDirectorySnapshot {
  const availability = useLiveSessionHostAvailability(hostId)
  const previous = useRef(availability)
  const subscribe = useCallback(
    (listener: () => void) =>
      hostId === null ? () => {} : subscribeLiveSessionDirectory(hostId, listener),
    [hostId]
  )
  const read = useCallback(() => readLiveSessionDirectory(hostId), [hostId])
  const snapshot = useSyncExternalStore(subscribe, read, read)
  useEffect(() => {
    if (hostId === null) {
      return
    }
    setLiveSessionDirectoryAvailability(hostId, availability)
    const becameConnected = availability === 'connected' && previous.current !== 'connected'
    previous.current = availability
    if (availability !== 'offline' && availability !== 'unknown') {
      ensureLiveSessionDirectory(hostId, { retry: becameConnected })
    }
  }, [availability, hostId])
  return snapshot
}

/** 现有状态 feed 已在跟踪时跟随其状态；未启用时回退到目录行状态，不额外拉流。 */
export function useLiveSessionFeedStatus(
  hostId: ExecutionHostId | null,
  sessionId: string
): string | undefined {
  const target = useMemo(
    () => (hostId === null ? null : structuredAgentSessionTargetForHost(hostId)),
    [hostId]
  )
  const feed = useMemo(
    () => (target ? getStructuredAgentSessionStatusFeed(target) : null),
    [target]
  )
  const subscribe = useCallback(
    (listener: () => void) => (feed ? feed.subscribeSession(sessionId, listener) : () => {}),
    [feed, sessionId]
  )
  const read = useCallback(() => {
    const summary = feed?.getSnapshot().get(sessionId)
    if (!summary) {
      return undefined
    }
    return summary.status === 'working'
      ? 'working'
      : summary.status === 'attention'
        ? 'waiting'
        : summary.status === 'idle'
          ? 'idle'
          : undefined
  }, [feed, sessionId])
  return useSyncExternalStore(subscribe, read, () => undefined)
}

/** 已加载成功且主机在线时目录缺行才判关闭；加载中、失败或离线都保持未知。 */
export function liveSessionDisplayState(input: {
  availability: LiveSessionHostAvailability
  directoryStatus: LiveSessionDirectoryStatus
  row: BotLiveSessionRow | undefined
  feedStatus?: string
}): LiveSessionDisplayState {
  const { availability, directoryStatus, row, feedStatus } = input
  if (availability === 'offline') {
    return { kind: 'offline' }
  }
  if (availability === 'unknown') {
    return { kind: 'unknown' }
  }
  if (row) {
    if (directoryStatus === 'error') {
      return { kind: 'unknown' }
    }
    const status = feedStatus?.trim() || row.status.trim() || undefined
    return { kind: 'live', ...(status ? { status } : {}) }
  }
  if (availability === 'connected' && directoryStatus === 'ready') {
    return { kind: 'closed' }
  }
  if (directoryStatus === 'error' || availability === 'checking') {
    return { kind: 'unknown' }
  }
  return { kind: 'loading' }
}

/** 别名优先，其次目录/预览标题；同名或无名时由公共 helper 追加 #短ID。 */
export function liveSessionReferenceDisplayLabel(input: {
  sessionId: string
  label?: string
  row?: BotLiveSessionRow
  alias?: string
  rows?: ReadonlyMap<string, BotLiveSessionRow>
  preferences?: LiveSessionPreferences
  untitled: string
}): string {
  const title =
    input.alias?.trim() || input.row?.title?.trim() || input.label?.trim() || input.untitled
  const workspace = input.row?.workspaceName?.trim() ?? ''
  let duplicate = false
  if (input.rows) {
    for (const other of input.rows.values()) {
      if (other.sessionId === input.sessionId) {
        continue
      }
      const otherTitle = input.preferences?.[other.sessionId]?.alias?.trim() || other.title.trim()
      if (other.workspaceName.trim() === workspace && otherTitle === title) {
        duplicate = true
        break
      }
    }
  }
  return liveSessionReferenceLabel(workspace, title, input.sessionId, duplicate)
}
