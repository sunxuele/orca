import { useId } from 'react'
import { MessageSquarePlus, Users } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'

export type AgentSessionContinuationTarget = 'agent' | 'team'

export function AgentSessionContinuationTargetField({
  target,
  disabled,
  onChange
}: {
  target: AgentSessionContinuationTarget
  disabled: boolean
  onChange: (target: AgentSessionContinuationTarget) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labelId = useId()
  return (
    <div className="grid min-w-0 gap-1.5">
      <label id={labelId} className="text-[13px] font-medium">
        {t('components.agentSessionContinuation.handOffTarget', 'Hand off to')}
      </label>
      <ToggleGroup
        type="single"
        variant="segmented-card"
        size="sm"
        className="min-w-0 w-full"
        aria-labelledby={labelId}
        value={target}
        disabled={disabled}
        onValueChange={(value) => {
          if (value === 'agent' || value === 'team') {
            onChange(value)
          }
        }}
      >
        <ToggleGroupItem value="agent">
          <MessageSquarePlus className="size-3.5" />
          {t('components.agentSessionContinuation.handOffToAnotherAgent', 'Hand off to agent')}
        </ToggleGroupItem>
        <ToggleGroupItem value="team">
          <Users className="size-3.5" />
          {t('components.agentSessionContinuation.handOffToTeam', 'Hand off to team')}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
