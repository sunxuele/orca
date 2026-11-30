import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentPickerEntry } from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import { agentPickerModels } from '../../../../../shared/agent-launch/picker/agent-launch-picker-catalog'
import { checkAgentLaunchModelPreferences } from '../../../../../shared/agent-launch/choices/agent-launch-model-preferences'
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'

type Member = RepoAgentTeam['coordinator']
const defaultValue = '__project-team-default__'

export function RepositoryAgentTeamModelFields({
  label,
  member,
  entry,
  worker,
  onChange
}: {
  label: string
  member: Member
  entry: AgentPickerEntry
  worker: boolean
  onChange: (member: Member) => void
}) {
  const t = useTranslate()
  const modelLabel = t('project.agentTeam.model', 'Model')
  const effortLabel = t('project.agentTeam.effort', 'Reasoning effort')
  const defaultLabel = t('project.agentTeam.defaultOption', 'Use default')
  const supports = (model: string, effort?: string) =>
    member.agent === 'dsh' ||
    !worker ||
    !('refusal' in checkAgentLaunchModelPreferences({ agent: member.agent, model, effort }))
  const models = agentPickerModels(entry, entry.agent === 'dsh' ? 'chat' : undefined).filter(
    (model) => (!model.hidden || model.id === member.model) && supports(model.id)
  )
  const selectedModel = models.find((model) => model.id === member.model)
  // An empty value is the provider default, which the Select's own default option carries.
  const effort = member.effort || undefined
  const efforts =
    selectedModel?.efforts.filter(
      ({ value }) => value.length > 0 && supports(selectedModel.id, value)
    ) ?? []
  const modelChoices = models.map(({ id, label: name }) => ({ value: id, label: name }))
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {(modelChoices.length > 0 || member.model) && (
        <MemberOption
          name={`${label} — ${modelLabel}`}
          label={modelLabel}
          fallback={defaultLabel}
          value={member.model}
          choices={modelChoices}
          onChange={(model) => onChange({ ...member, model, effort: undefined })}
        />
      )}
      {(efforts.length > 0 || effort) && (
        <MemberOption
          name={`${label} — ${effortLabel}`}
          label={effortLabel}
          fallback={defaultLabel}
          value={effort}
          choices={efforts}
          onChange={(next) => onChange({ ...member, effort: next })}
        />
      )}
    </div>
  )
}

function MemberOption({
  name,
  label,
  fallback,
  value,
  choices,
  onChange
}: {
  name: string
  label: string
  fallback: string
  value: string | undefined
  choices: readonly { value: string; label: string }[]
  onChange: (value: string | undefined) => void
}) {
  const options = choices.filter((choice) => choice.value.length > 0)
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <Select
        value={value || defaultValue}
        onValueChange={(next) => onChange(next === defaultValue ? undefined : next)}
      >
        <SelectTrigger aria-label={name}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={defaultValue}>{fallback}</SelectItem>
          {value && !options.some((choice) => choice.value === value) && (
            <SelectItem value={value} disabled>
              {value}
            </SelectItem>
          )}
          {options.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
