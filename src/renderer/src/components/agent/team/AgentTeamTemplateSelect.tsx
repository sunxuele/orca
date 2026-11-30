import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentTeamTemplate } from '../../../../../shared/repository/agent-team-template'

export const AGENT_TEAM_INHERIT_VALUE = '__inherit__'
export const AGENT_TEAM_NONE_VALUE = '__none__'
export const AGENT_TEAM_LEGACY_VALUE = '__legacy__'

/** Selector over global team templates; it is never rendered when there are no templates. */
export function AgentTeamTemplateSelect({
  templates,
  value,
  onChange,
  inheritLabel,
  noneLabel,
  legacyLabel,
  ariaLabel,
  disabled = false,
  className
}: {
  templates: readonly AgentTeamTemplate[]
  value: string
  onChange: (value: string) => void
  inheritLabel?: string
  noneLabel?: string
  legacyLabel?: string
  ariaLabel?: string
  disabled?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const known =
    value === AGENT_TEAM_INHERIT_VALUE
      ? inheritLabel !== undefined
      : value === AGENT_TEAM_NONE_VALUE
        ? noneLabel !== undefined
        : value === AGENT_TEAM_LEGACY_VALUE
          ? legacyLabel !== undefined
          : templates.some(({ id }) => id === value)
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        aria-label={ariaLabel ?? t('project.agentTeam.template', 'Team template')}
        className={cn('h-8 min-w-0', className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {inheritLabel !== undefined && (
          <SelectItem value={AGENT_TEAM_INHERIT_VALUE}>{inheritLabel}</SelectItem>
        )}
        {legacyLabel !== undefined && (
          <SelectItem value={AGENT_TEAM_LEGACY_VALUE}>{legacyLabel}</SelectItem>
        )}
        {noneLabel !== undefined && (
          <SelectItem value={AGENT_TEAM_NONE_VALUE}>{noneLabel}</SelectItem>
        )}
        {templates.map((template) => (
          <SelectItem key={template.id} value={template.id}>
            {template.name}
          </SelectItem>
        ))}
        {!known && (
          <SelectItem value={value} disabled>
            {t('project.agentTeam.deletedTemplate', 'Deleted template')}
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  )
}
