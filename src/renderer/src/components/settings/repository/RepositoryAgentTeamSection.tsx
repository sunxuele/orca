import { EMPTY_AGENT_TEAM_TEMPLATES } from '../../../../../shared/repository/agent-team-template'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useHostAgentTeamTemplates } from '@/lib/agent-team-host-support'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  AGENT_TEAM_LEGACY_VALUE,
  AGENT_TEAM_NONE_VALUE,
  AgentTeamTemplateSelect
} from '@/components/agent/team/AgentTeamTemplateSelect'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { RepositoryAgentTrustSection } from './RepositoryAgentTrustSection'
import type { RepositoryPaneRepoUpdate } from './repository-pane-repo-update'

export function RepositoryAgentSections(props: {
  repo: Repo
  updateRepo: (repoId: string, updates: RepositoryPaneRepoUpdate) => void | Promise<boolean>
  forceVisible: boolean
}) {
  return (
    <>
      <RepositoryAgentTrustSection {...props} />
      <RepositoryAgentTeamDefaultSection {...props} />
    </>
  )
}

/** Project-level default only; template editing lives in global orchestration settings. */
export function RepositoryAgentTeamDefaultSection({
  repo,
  updateRepo,
  forceVisible
}: {
  repo: Repo
  updateRepo: (
    repoId: string,
    updates: Pick<Repo, 'defaultAgentTeamTemplateId'>
  ) => void | Promise<boolean>
  forceVisible: boolean
}) {
  const t = useTranslate()
  const teamsSupported = useHostAgentTeamTemplates(getRepoExecutionHostId(repo))
  const templates =
    useAppStore((state) => state.settings?.agentTeamTemplates) ?? EMPTY_AGENT_TEAM_TEMPLATES
  const legacy = repo.agentTeam
  const saved = repo.defaultAgentTeamTemplateId
  const showsLegacy = saved === undefined && Boolean(legacy)
  const value = saved ?? (showsLegacy ? AGENT_TEAM_LEGACY_VALUE : AGENT_TEAM_NONE_VALUE)
  // No templates means no template editing exists yet; a legacy team still works without a selector.
  if (!teamsSupported) {
    return null
  }
  if (templates.length === 0) {
    return legacy ? (
      <SearchableSetting
        title={t('project.agentTeam.title', 'Agent team')}
        description={t(
          'project.agentTeam.legacyDescription',
          'This project uses its saved agent team. Create a team template in global Orchestration settings to edit it.'
        )}
        forceVisible={forceVisible}
      >
        <p className="text-sm">
          {t('project.agentTeam.legacyCoordinator', 'Coordinator: {{agent}}', {
            agent: legacy.coordinator.agent
          })}
        </p>
      </SearchableSetting>
    ) : null
  }
  const save = (next: string): void => {
    void updateRepo(repo.id, {
      defaultAgentTeamTemplateId:
        next === AGENT_TEAM_LEGACY_VALUE || next === AGENT_TEAM_NONE_VALUE ? null : next
    })
  }
  return (
    <SearchableSetting
      title={t('project.agentTeam.defaultTitle', 'Default agent team')}
      description={t(
        'project.agentTeam.defaultDescription',
        'New worktrees inherit this template. Each conversation can use another template or no team.'
      )}
      forceVisible={forceVisible}
    >
      <AgentTeamTemplateSelect
        templates={templates}
        value={value}
        onChange={save}
        noneLabel={t('project.agentTeam.noTeam', 'No team')}
        legacyLabel={
          showsLegacy ? t('project.agentTeam.legacyTeam', 'Existing project team') : undefined
        }
        ariaLabel={t('project.agentTeam.defaultTitle', 'Default agent team')}
        className="max-w-xs"
      />
      {showsLegacy && (
        <p className="text-xs text-muted-foreground">
          {t(
            'project.agentTeam.legacyHint',
            'The existing project team stays available until you pick another template or No team.'
          )}
        </p>
      )}
    </SearchableSetting>
  )
}
