import { useTranslate } from '@/i18n/use-translate'
import { AgentTeamTemplateSelect } from '@/components/agent/team/AgentTeamTemplateSelect'
import type { AgentTeamTemplate } from '../../../../../shared/repository/agent-team-template'

/** Worktree footer selector; hidden by the caller when global templates are empty. */
export function NewWorkspaceAgentTeamSelect({
  templates,
  value,
  inheritAvailable = true,
  disabled,
  onChange
}: {
  templates: readonly AgentTeamTemplate[]
  value: string
  /** Off for a folder workspace, whose project group has no team default to inherit. */
  inheritAvailable?: boolean
  disabled: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <AgentTeamTemplateSelect
      templates={templates}
      value={value}
      onChange={onChange}
      inheritLabel={
        inheritAvailable ? t('project.agentTeam.inheritProject', 'Inherit project') : undefined
      }
      noneLabel={t('project.agentTeam.noTeam', 'No team')}
      ariaLabel={t('project.agentTeam.worktreeDefault', 'Worktree agent team')}
      disabled={disabled}
      className="max-w-40"
    />
  )
}
