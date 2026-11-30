import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentPickerEntry } from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import {
  AGENT_TEAM_DEFAULT_PARALLEL_STEPS,
  AGENT_TEAM_MAX_PARALLEL_STEPS,
  type RepoAgentTeam
} from '../../../../../shared/repository/repo-agent-team'
import { RepositoryAgentTeamModelFields } from './RepositoryAgentTeamModelFields'

type Member = RepoAgentTeam['coordinator']
type Worker = RepoAgentTeam['workers'][number]

export function AgentTeamMemberFields({
  label,
  member,
  entries,
  worker = false,
  onChange
}: {
  label: string
  member: Member
  entries: readonly AgentPickerEntry[]
  worker?: boolean
  onChange: (member: Member) => void
}): React.JSX.Element {
  const t = useTranslate()
  const entry = entries.find(({ agent }) => agent === member.agent)
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium">{label}</div>
      <Select
        value={entry ? member.agent : ''}
        disabled={entries.length === 0}
        onValueChange={(agent) => {
          if (isTuiAgent(agent) && agent !== member.agent) {
            onChange({ ...member, agent, model: undefined, effort: undefined })
          }
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue
            placeholder={t('project.agentTeam.chooseAgent', 'Choose an available agent')}
          />
        </SelectTrigger>
        <SelectContent>
          {entries.map(({ agent: id, label: name }) => (
            <SelectItem key={id} value={id}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!entry && member.responsibility && (
        <p className="text-xs text-muted-foreground">
          {t('project.agentTeam.savedAgentUnavailable', '{{agent}} is currently unavailable.', {
            agent: getAgentLabel(member.agent)
          })}
        </p>
      )}
      {entry && <RepositoryAgentTeamModelFields {...{ label, member, entry, worker, onChange }} />}
      <Textarea
        value={member.responsibility}
        aria-label={`${label} — ${t('project.agentTeam.responsibility', 'Responsibility')}`}
        placeholder={t('project.agentTeam.responsibility', 'Responsibility')}
        onChange={(event) => onChange({ ...member, responsibility: event.target.value })}
        rows={2}
      />
    </div>
  )
}

export function AgentTeamWorkerEditor({
  label,
  worker,
  entries,
  saving,
  canRemove,
  onChange,
  onRemove
}: {
  label: string
  worker: Worker
  entries: readonly AgentPickerEntry[]
  saving: boolean
  canRemove: boolean
  onChange: (worker: Worker) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const parallelStepsId = `agent-team-worker-parallel-${worker.id}`
  const maxParallelSteps = worker.maxParallelSteps ?? AGENT_TEAM_DEFAULT_PARALLEL_STEPS
  return (
    <div className="space-y-2 rounded-md border p-3">
      <AgentTeamMemberFields
        label={label}
        member={worker}
        entries={entries}
        worker
        onChange={(member) => onChange({ ...worker, ...member })}
      />
      <div className="space-y-1">
        <label htmlFor={parallelStepsId} className="text-xs text-muted-foreground">
          {t('project.agentTeam.maxParallelSteps', 'Maximum parallel steps')}
        </label>
        <Input
          id={parallelStepsId}
          type="number"
          min={AGENT_TEAM_DEFAULT_PARALLEL_STEPS}
          max={AGENT_TEAM_MAX_PARALLEL_STEPS}
          step={1}
          className="w-24"
          value={maxParallelSteps}
          disabled={saving}
          onChange={(event) => {
            const next = event.target.valueAsNumber
            const value = Number.isFinite(next)
              ? Math.min(
                  AGENT_TEAM_MAX_PARALLEL_STEPS,
                  Math.max(AGENT_TEAM_DEFAULT_PARALLEL_STEPS, Math.trunc(next))
                )
              : AGENT_TEAM_DEFAULT_PARALLEL_STEPS
            onChange({ ...worker, maxParallelSteps: value })
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t(
            'project.agentTeam.maxParallelStepsHint',
            'Independent steps this worker may run at once (1–32). Dependencies still wait for acceptance.'
          )}
        </p>
      </div>
      <Button variant="ghost" size="sm" disabled={!canRemove} onClick={onRemove}>
        {t('project.agentTeam.removeWorker', 'Remove worker')}
      </Button>
    </div>
  )
}
