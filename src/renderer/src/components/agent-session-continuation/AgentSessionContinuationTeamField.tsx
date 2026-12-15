import { useId } from 'react'
import { AgentTeamTemplateSelect } from '@/components/agent/team/AgentTeamTemplateSelect'
import { useTranslate } from '@/i18n/use-translate'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { AgentTeamTemplate } from '../../../../shared/repository/agent-team-template'

export function AgentSessionContinuationTeamField({
  fieldRef,
  templates,
  value,
  inheritLabel,
  teamsSupported,
  team,
  disabled,
  onChange
}: {
  fieldRef?: React.Ref<HTMLDivElement>
  templates: readonly AgentTeamTemplate[]
  value: string
  inheritLabel: string
  teamsSupported: boolean
  team: RepoAgentTeam | null
  disabled: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labelId = useId()
  return (
    <div
      className="grid min-w-0 gap-1.5 outline-none"
      ref={fieldRef}
      tabIndex={-1}
      role="group"
      aria-labelledby={labelId}
    >
      <label id={labelId} className="text-[13px] font-medium">
        {t('components.agentSessionContinuation.team', 'Team')}
      </label>
      <AgentTeamTemplateSelect
        templates={templates}
        value={value}
        onChange={onChange}
        inheritLabel={inheritLabel}
        ariaLabel={t('components.agentSessionContinuation.team', 'Team')}
        disabled={disabled}
        className="w-full"
      />
      {!teamsSupported ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'project.agentTeam.unsupportedDescription',
            "This project's host does not support agent team templates yet. Update the host to set a default team."
          )}
        </p>
      ) : !team ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'components.agentSessionContinuation.noTeamAvailable',
            'No agent team is available for this workspace. Choose a team template or hand off to an agent.'
          )}
        </p>
      ) : null}
    </div>
  )
}
