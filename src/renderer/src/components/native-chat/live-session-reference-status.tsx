// 引用状态文案与图形，标签和预览共用，关闭/离线/未知互不混淆。
import {
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleHelp,
  CircleSlash,
  Clock3,
  CloudOff,
  MessageSquare
} from 'lucide-react'
import type { useTranslate } from '@/i18n/use-translate'
import { botLiveSessionStatusKind } from '../bots/BotLiveSessionStatusIcon'
import type { LiveSessionDisplayState } from './live-session-reference-state'

export const LIVE_SESSION_CHIP_CLASS =
  'inline-flex max-w-full items-center gap-1 rounded-sm bg-accent px-1 py-px text-left align-baseline font-medium text-foreground'

export function liveSessionStatusKindOf(state: LiveSessionDisplayState): string {
  if (state.kind !== 'live') {
    return state.kind
  }
  return botLiveSessionStatusKind(state.status ?? '')
}

export function liveSessionStatusText(
  state: LiveSessionDisplayState,
  t: ReturnType<typeof useTranslate>
): string | null {
  switch (liveSessionStatusKindOf(state)) {
    case 'working':
      return t('components.liveSessionReference.statusWorking', 'Working')
    case 'waiting':
      return t('components.liveSessionReference.statusWaiting', 'Waiting')
    case 'blocked':
      return t('components.liveSessionReference.statusBlocked', 'Blocked')
    case 'done':
      return t('components.liveSessionReference.statusDone', 'Done')
    case 'idle':
      return t('components.liveSessionReference.statusIdle', 'Idle')
    case 'closed':
      return t('components.liveSessionReference.statusClosed', 'Closed')
    case 'offline':
      return t('components.liveSessionReference.statusOffline', 'Offline')
    case 'loading':
      return t('components.liveSessionReference.statusLoading', 'Loading…')
    case 'unknown':
      return t('components.liveSessionReference.statusUnknown', 'Status unavailable')
    case 'other':
      return (
        state.status?.trim() ||
        t('components.liveSessionReference.statusUnknown', 'Status unavailable')
      )
    default:
      return null
  }
}

export function LiveSessionStatusGlyph({
  state
}: {
  state: LiveSessionDisplayState
}): React.JSX.Element {
  const className = 'size-3.5 shrink-0'
  switch (liveSessionStatusKindOf(state)) {
    case 'working':
      return <CircleDot aria-hidden className={className} />
    case 'waiting':
      return <Clock3 aria-hidden className={className} />
    case 'blocked':
      return <CircleAlert aria-hidden className={className} />
    case 'done':
      return <CircleCheck aria-hidden className={className} />
    case 'idle':
      return <Circle aria-hidden className={className} />
    case 'closed':
      return <CircleSlash aria-hidden className={className} />
    case 'offline':
      return <CloudOff aria-hidden className={className} />
    case 'loading':
      return <CircleDashed aria-hidden className={className} />
    case 'unknown':
      return <CircleHelp aria-hidden className={className} />
    case 'other':
      return <MessageSquare aria-hidden className={className} />
    default:
      return <Circle aria-hidden className={className} />
  }
}
