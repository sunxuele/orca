// 会话引用的按需预览浮层：只有悬停或键盘主动高亮才延迟读取，不抢占焦点，也不批量读正文。
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactElement
} from 'react'
import { Button } from '@/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useTranslate } from '@/i18n/use-translate'
import { useLiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import { callBotRpc } from '@/lib/bot-hosts'
import type {
  BotLiveSessionRow,
  BotLiveSessionPreview
} from '../../../../shared/bots/bot-live-session'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  liveSessionDisplayState,
  liveSessionReferenceDisplayLabel,
  useLiveSessionDirectory,
  useLiveSessionFeedStatus,
  useLiveSessionHostAvailability
} from './live-session-reference-state'
import { providerLabelOf, roleLabelOf } from '../bots/live-session-mention-model'
import { activateLiveSessionReference } from './live-session-reference-navigation'
import { LiveSessionStatusGlyph, liveSessionStatusText } from './live-session-reference-status'

const PREVIEW_DELAY_MS = 320

const LiveSessionPreviewScopeContext = createContext(false)

/** 已由外层 LiveSessionPreview 包装的标签不再重复套预览。 */
export function useLiveSessionPreviewScope(): boolean {
  return useContext(LiveSessionPreviewScopeContext)
}

export type LiveSessionPreviewProps = {
  hostId: ExecutionHostId
  sessionId: string
  children: ReactElement
  active?: boolean
}

export function LiveSessionPreview(props: LiveSessionPreviewProps): React.JSX.Element {
  return <SessionPreviewContent key={`${props.hostId}\u0000${props.sessionId}`} {...props} />
}

function SessionPreviewContent({
  hostId,
  sessionId,
  children,
  active = false
}: LiveSessionPreviewProps): React.JSX.Element {
  const t = useTranslate()
  const availability = useLiveSessionHostAvailability(hostId)
  const directory = useLiveSessionDirectory(hostId)
  const preferences = useLiveSessionPreferences(hostId)
  const feedStatus = useLiveSessionFeedStatus(hostId, sessionId)
  const directoryRow = directory.rows.get(sessionId)
  const [open, setOpen] = useState(false)
  const [currentPreview, setPreview] = useState<BotLiveSessionPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const request = useRef(0)
  const inFlight = useRef(false)
  const previousActive = useRef(active)
  const [lastActive, setLastActive] = useState(active)
  if (active !== lastActive) {
    setLastActive(active)
    if (!active && open) {
      setOpen(false)
    }
  }

  const row: BotLiveSessionRow | undefined =
    directory.status === 'ready' ? directoryRow : (currentPreview?.session ?? directoryRow)
  const state = liveSessionDisplayState({
    availability,
    directoryStatus: directory.status,
    row,
    ...(feedStatus ? { feedStatus } : {})
  })
  const canOpen =
    availability !== 'offline' && state.kind !== 'closed' && availability !== 'unknown'
  // 未打开的菜单候选只保留轻量状态，不提前算身份、别名或全量同名遍历。
  const status = open ? liveSessionStatusText(state, t) : null
  const displayLabel = open
    ? liveSessionReferenceDisplayLabel({
        sessionId,
        ...(currentPreview?.session ? { row: currentPreview.session } : row ? { row } : {}),
        ...(preferences[sessionId]?.alias ? { alias: preferences[sessionId].alias } : {}),
        rows: directory.rows,
        preferences,
        untitled: t('components.liveSessionReference.untitled', 'Untitled session')
      })
    : ''

  const clearPendingOpen = useCallback(() => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      timer.current = undefined
    }
  }, [])

  const dismiss = useCallback(() => {
    clearPendingOpen()
    setOpen(false)
  }, [clearPendingOpen])

  const loadPreview = useCallback(() => {
    if (
      inFlight.current ||
      availability === 'offline' ||
      availability === 'unknown' ||
      state.kind === 'closed'
    ) {
      return
    }
    inFlight.current = true
    const asked = ++request.current
    setLoading(true)
    setFailed(false)
    void callBotRpc<BotLiveSessionPreview>({ hostId }, 'bots.liveSessions.preview', { sessionId })
      .then((result) => {
        if (request.current !== asked) {
          return
        }
        inFlight.current = false
        setPreview(result)
        setLoading(false)
      })
      .catch(() => {
        if (request.current !== asked) {
          return
        }
        inFlight.current = false
        setFailed(true)
        setLoading(false)
      })
  }, [availability, hostId, sessionId, state.kind])

  const scheduleOpen = useCallback(() => {
    clearPendingOpen()
    timer.current = setTimeout(() => {
      timer.current = undefined
      setOpen(true)
      loadPreview()
    }, PREVIEW_DELAY_MS)
  }, [clearPendingOpen, loadPreview])

  useEffect(() => {
    const nowActive = active === true
    if (nowActive && !previousActive.current) {
      scheduleOpen()
    }
    if (!nowActive && previousActive.current) {
      clearPendingOpen()
    }
    previousActive.current = nowActive
  }, [active, clearPendingOpen, scheduleOpen])

  useEffect(
    () => () => {
      clearPendingOpen()
      request.current += 1
      inFlight.current = false
    },
    [clearPendingOpen]
  )

  const openSession = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    if (canOpen) {
      activateLiveSessionReference(hostId, sessionId)
      dismiss()
    }
  }

  const identitySource = open ? (currentPreview?.session ?? directoryRow) : undefined
  const roleLabel = identitySource ? roleLabelOf(identitySource.role, t) : undefined
  const teamName = identitySource?.teamName?.trim() || undefined
  const providerLabel = identitySource ? providerLabelOf(identitySource.provider) : undefined
  const roleAndTeam = roleLabel ? (teamName ? `${roleLabel} · ${teamName}` : roleLabel) : teamName
  const projectName = identitySource?.projectName?.trim()
  const identity = identitySource
    ? [
        roleAndTeam,
        providerLabel,
        projectName && projectName !== identitySource.workspaceName.trim() ? projectName : undefined
      ]
        .filter((value): value is string => Boolean(value))
        .join(' · ')
    : null
  const userText = open ? (currentPreview?.lastUser?.trim() ?? '') : ''
  const assistantText = open ? (currentPreview?.lastAssistant?.trim() ?? '') : ''
  const previewReadingBlocked = availability === 'offline' || state.kind === 'closed'

  return (
    <HoverCard
      open={open}
      onOpenChange={(next) => {
        if (!next && open) {
          dismiss()
        }
      }}
      openDelay={0}
      closeDelay={160}
    >
      <HoverCardTrigger asChild>
        <span
          data-live-session-preview-trigger=""
          className="inline max-w-full align-baseline"
          onPointerEnter={(event) => {
            if (!open && event.pointerType !== 'touch' && event.buttons === 0) {
              scheduleOpen()
            }
          }}
          onPointerLeave={clearPendingOpen}
          onPointerDown={dismiss}
          onContextMenu={dismiss}
          onFocus={(event) => {
            const keyboardFocus =
              event.target instanceof Element && event.target.matches(':focus-visible')
            if (!open && keyboardFocus) {
              scheduleOpen()
            }
          }}
          onBlur={clearPendingOpen}
        >
          <LiveSessionPreviewScopeContext.Provider value>
            {children}
          </LiveSessionPreviewScopeContext.Provider>
        </span>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        variant="workspace-details"
        className="max-h-(--radix-hover-card-content-available-height) w-80 max-w-[calc(100vw-1rem)]"
      >
        <div data-live-session-preview={sessionId.slice(0, 8)} className="space-y-2.5">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-1.5">
              <span className="mt-0.5 shrink-0 text-muted-foreground">
                <LiveSessionStatusGlyph state={state} />
              </span>
              <div className="min-w-0">
                <div className="break-words font-medium text-foreground">{displayLabel}</div>
                {identity ? (
                  <div className="mt-0.5 break-words text-2xs text-muted-foreground">
                    {identity}
                  </div>
                ) : null}
              </div>
            </div>
            {status ? (
              <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                {status}
              </span>
            ) : null}
          </div>
          {previewReadingBlocked ? (
            <p className="text-xs text-muted-foreground">{status}</p>
          ) : loading ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t('components.liveSessionReference.previewLoading', 'Loading preview…')}
            </p>
          ) : failed ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t('components.liveSessionReference.previewFailed', "Couldn't load preview")}
            </p>
          ) : currentPreview ? (
            userText || assistantText ? (
              <div className="space-y-2">
                {userText ? (
                  <section className="space-y-0.5">
                    <div className="text-2xs font-medium text-muted-foreground">
                      {t('components.liveSessionReference.previewLastUser', 'Latest prompt')}
                    </div>
                    <p className="line-clamp-3 whitespace-pre-wrap text-xs text-foreground [overflow-wrap:anywhere]">
                      {userText}
                    </p>
                  </section>
                ) : null}
                {assistantText ? (
                  <section className="space-y-0.5">
                    <div className="text-2xs font-medium text-muted-foreground">
                      {t('components.liveSessionReference.previewLastAssistant', 'Latest reply')}
                    </div>
                    <p className="line-clamp-3 whitespace-pre-wrap text-xs text-foreground [overflow-wrap:anywhere]">
                      {assistantText}
                    </p>
                  </section>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t('components.liveSessionReference.previewNoMessages', 'No recent messages')}
              </p>
            )
          ) : null}
          <div className="flex items-center justify-end border-t border-border/60 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              disabled={!canOpen}
              onClick={openSession}
            >
              {t('components.liveSessionReference.openSession', 'Open session')}
            </Button>
          </div>
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}
