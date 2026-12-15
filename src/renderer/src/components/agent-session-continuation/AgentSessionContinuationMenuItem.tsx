import { MessageSquarePlus, Users } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'

type AgentSessionContinuationMenuItemProps = {
  disabled?: boolean
  handoffTarget?: 'agent' | 'team'
  onSelect: () => void
}

type AgentSessionContinuationMenuItemsProps = {
  disabled?: boolean
  onSelect: (handoffTarget?: 'agent' | 'team') => void
}

export function AgentSessionContinuationMenuItems({
  onSelect,
  disabled = false
}: AgentSessionContinuationMenuItemsProps): React.JSX.Element {
  return (
    <>
      <AgentSessionContinuationMenuItem disabled={disabled} onSelect={() => onSelect()} />
      <AgentSessionContinuationMenuItem
        disabled={disabled}
        handoffTarget="team"
        onSelect={() => onSelect('team')}
      />
    </>
  )
}

export function AgentSessionContinuationMenuItem({
  onSelect,
  disabled = false,
  handoffTarget = 'agent'
}: AgentSessionContinuationMenuItemProps): React.JSX.Element {
  const t = useTranslate()
  const isTeam = handoffTarget === 'team'
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect}>
      {isTeam ? <Users /> : <MessageSquarePlus />}
      {isTeam
        ? t('components.agentSessionContinuation.handOffToTeam', 'Hand off to team')
        : t('components.agentSessionContinuation.handOffToAnotherAgent', 'Hand off to agent')}
    </DropdownMenuItem>
  )
}
