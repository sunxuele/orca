// 已发送/草稿中的存活会话引用：动态别名与状态、同主机激活；预览见独立辅助组件。
import type { MouseEvent as ReactMouseEvent } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useLiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { activateLiveSessionReference } from './live-session-reference-navigation'
import { useLiveSessionReferenceHost } from './live-session-reference-host'
import { LiveSessionPreview, useLiveSessionPreviewScope } from './live-session-reference-preview'
import {
  liveSessionDisplayState,
  liveSessionReferenceDisplayLabel,
  useLiveSessionDirectory,
  useLiveSessionFeedStatus,
  useLiveSessionHostAvailability
} from './live-session-reference-state'
import {
  LIVE_SESSION_CHIP_CLASS,
  LiveSessionStatusGlyph,
  liveSessionStatusText
} from './live-session-reference-status'

export { LiveSessionReferenceHostContext } from './live-session-reference-host'
export { LiveSessionPreview, type LiveSessionPreviewProps } from './live-session-reference-preview'

export type LiveSessionReferenceProps = {
  sessionId: string
  label: string
  hostId?: ExecutionHostId | null
}

/** 已发送引用标签；关闭/离线显示区别，主机未知只展示文字、不擅自跳本机。 */
export function LiveSessionReference({
  sessionId,
  label,
  hostId
}: LiveSessionReferenceProps): React.JSX.Element {
  const t = useTranslate()
  const previewed = useLiveSessionPreviewScope()
  const resolvedHostId = useLiveSessionReferenceHost(hostId)
  const availability = useLiveSessionHostAvailability(resolvedHostId)
  const directory = useLiveSessionDirectory(resolvedHostId)
  const preferences = useLiveSessionPreferences(resolvedHostId)
  const feedStatus = useLiveSessionFeedStatus(resolvedHostId, sessionId)
  const row = directory.rows.get(sessionId)
  const state = liveSessionDisplayState({
    availability,
    directoryStatus: directory.status,
    row,
    ...(feedStatus ? { feedStatus } : {})
  })
  const displayLabel = liveSessionReferenceDisplayLabel({
    sessionId,
    label,
    ...(row ? { row } : {}),
    ...(preferences[sessionId]?.alias ? { alias: preferences[sessionId].alias } : {}),
    rows: directory.rows,
    preferences,
    untitled: t('components.liveSessionReference.untitled', 'Untitled session')
  })
  const status = liveSessionStatusText(state, t)
  const canOpen =
    resolvedHostId !== null &&
    availability !== 'offline' &&
    state.kind !== 'closed' &&
    availability !== 'unknown'

  const open = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    if (canOpen && resolvedHostId !== null) {
      activateLiveSessionReference(resolvedHostId, sessionId)
    }
  }

  const content = (
    <>
      <LiveSessionStatusGlyph state={state} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{displayLabel}</span>
      {status ? (
        <span className="shrink-0 text-2xs font-normal text-chat-foreground-faint">{status}</span>
      ) : null}
    </>
  )
  const title = status ? `${displayLabel} · ${status}` : displayLabel
  if (resolvedHostId === null) {
    return (
      <span
        data-live-session-reference={sessionId}
        data-live-session-state={state.kind}
        title={title}
        className={LIVE_SESSION_CHIP_CLASS}
      >
        {content}
      </span>
    )
  }
  const tag = (
    <button
      type="button"
      data-live-session-reference={sessionId}
      data-live-session-state={state.kind}
      {...(state.status ? { 'data-live-session-status': state.status } : {})}
      title={title}
      aria-label={title}
      disabled={!canOpen}
      onClick={open}
      className={cn(
        LIVE_SESSION_CHIP_CLASS,
        canOpen &&
          'cursor-pointer hover:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !canOpen && 'cursor-default'
      )}
    >
      {content}
    </button>
  )
  return previewed ? (
    tag
  ) : (
    <LiveSessionPreview hostId={resolvedHostId} sessionId={sessionId}>
      {tag}
    </LiveSessionPreview>
  )
}
