import { Circle, CircleAlert, CircleCheck, CircleDot, Clock3, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/class-names'

export type BotLiveSessionStatusKind = 'working' | 'waiting' | 'blocked' | 'done' | 'idle' | 'other'

export function botLiveSessionStatusKind(status: string): BotLiveSessionStatusKind {
  switch (status.trim().toLowerCase()) {
    case 'working':
    case 'running':
    case 'active':
    case 'streaming':
      return 'working'
    case 'waiting':
    case 'pending':
      return 'waiting'
    case 'blocked':
    case 'permission':
    case 'needs_you':
    case 'needs-you':
      return 'blocked'
    case 'done':
    case 'completed':
    case 'complete':
      return 'done'
    case 'idle':
    case 'ready':
    case 'sleeping':
    case 'stopped':
      return 'idle'
    default:
      return 'other'
  }
}

export function BotLiveSessionStatusIcon({
  status,
  className
}: {
  status: string
  className?: string
}): React.JSX.Element {
  const classes = cn('size-4 shrink-0 text-muted-foreground', className)
  switch (botLiveSessionStatusKind(status)) {
    case 'working':
      return <CircleDot aria-hidden className={classes} />
    case 'waiting':
      return <Clock3 aria-hidden className={classes} />
    case 'blocked':
      return <CircleAlert aria-hidden className={classes} />
    case 'done':
      return <CircleCheck aria-hidden className={classes} />
    case 'idle':
      return <Circle aria-hidden className={classes} />
    case 'other':
      return <MessageSquare aria-hidden className={classes} />
  }
}
