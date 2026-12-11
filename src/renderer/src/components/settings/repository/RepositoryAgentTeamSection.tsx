import { useState } from 'react'
import { Plus } from 'lucide-react'
import {
  AGENT_TEAM_TEMPLATES_SETTINGS_ANCHOR_ID,
  EMPTY_AGENT_TEAM_TEMPLATES
} from '../../../../../shared/repository/agent-team-template'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useHostAgentTeamTemplates } from '@/lib/agent-team-host-support'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { Button } from '@/components/ui/button'
import {
  AGENT_TEAM_LEGACY_VALUE,
  AGENT_TEAM_NONE_VALUE,
  AgentTeamTemplateSelect
} from '@/components/agent/team/AgentTeamTemplateSelect'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { searchKeywordTranslator } from '../search/settings-search-keywords'
import type { SettingsSearchEntry } from '../search/settings-search'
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

/** Shared with the Settings index so the project row is findable by the same words. */
export function getRepositoryAgentTeamSearchEntry(t: Translate = translate): SettingsSearchEntry {
  const translateSearchKeyword = searchKeywordTranslator(t)
  return {
    title: t('project.agentTeam.defaultTitle', 'Default agent team'),
    description: t(
      'project.agentTeam.defaultDescription',
      'New worktrees inherit this template. Each conversation can use another template or no team.'
    ),
    keywords: [
      ...translateSearchKeyword('project.agentTeam.keywordAgentTeam', 'agent team', {
        aliases: ['团队', 'Agent 团队']
      }),
      ...translateSearchKeyword('project.agentTeam.keywordTeamTemplate', 'team template', {
        aliases: ['团队模板', '模板']
      }),
      ...translateSearchKeyword('project.agentTeam.keywordTeam', 'team', { aliases: ['团队'] })
    ]
  }
}

function openTeamTemplateSettings(): void {
  const store = useAppStore.getState()
  store.openSettingsPage()
  store.openSettingsTarget({
    pane: 'orchestration',
    repoId: null,
    sectionId: AGENT_TEAM_TEMPLATES_SETTINGS_ANCHOR_ID
  })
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
  const entry = getRepositoryAgentTeamSearchEntry(t)
  const teamsSupported = useHostAgentTeamTemplates(getRepoExecutionHostId(repo))
  const templates =
    useAppStore((state) => state.settings?.agentTeamTemplates) ?? EMPTY_AGENT_TEAM_TEMPLATES
  const legacy = repo.agentTeam
  const saved = repo.defaultAgentTeamTemplateId
  const showsLegacy = saved === undefined && Boolean(legacy)
  const value = saved ?? (showsLegacy ? AGENT_TEAM_LEGACY_VALUE : AGENT_TEAM_NONE_VALUE)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  const save = (next: string): void => {
    setSaveFailed(false)
    setSaving(true)
    void Promise.resolve(
      updateRepo(repo.id, {
        defaultAgentTeamTemplateId:
          next === AGENT_TEAM_LEGACY_VALUE || next === AGENT_TEAM_NONE_VALUE ? null : next
      })
    )
      .then((persisted) => setSaveFailed(persisted === false))
      .catch(() => setSaveFailed(true))
      .finally(() => setSaving(false))
  }

  const search = {
    title: entry.title,
    description: entry.description,
    keywords: [repo.displayName, ...(entry.keywords ?? [])],
    forceVisible
  }
  const heading = <div className="text-sm font-semibold">{entry.title}</div>

  // The host must prove it accepts templates; say why the control is missing instead of hiding the row.
  if (!teamsSupported) {
    return (
      <SearchableSetting {...search} className="space-y-3 py-3">
        <div className="min-w-0 space-y-1">
          {heading}
          <p className="text-xs text-muted-foreground">
            {t(
              'project.agentTeam.unsupportedDescription',
              "This project's host does not support agent team templates yet. Update the host to set a default team."
            )}
          </p>
        </div>
      </SearchableSetting>
    )
  }

  // No templates means no template editing exists yet; a legacy team still works without a selector.
  if (templates.length === 0) {
    return (
      <SearchableSetting {...search} className="space-y-3 py-3">
        <div className="min-w-0 space-y-1">
          {heading}
          <p className="text-xs text-muted-foreground">
            {legacy
              ? t(
                  'project.agentTeam.legacyDescription',
                  'This project uses its saved agent team. Create a team template in global Orchestration settings to edit it.'
                )
              : t(
                  'project.agentTeam.emptyDescription',
                  'No team templates yet. Create one in global Orchestration settings to set a default team for this project.'
                )}
          </p>
          {legacy ? (
            <p className="text-xs text-muted-foreground">
              {t('project.agentTeam.legacyCoordinator', 'Coordinator: {{agent}}', {
                agent: legacy.coordinator.agent
              })}
            </p>
          ) : null}
        </div>
        <Button variant="outline" size="sm" onClick={openTeamTemplateSettings}>
          <Plus />
          {t('project.agentTeam.createTemplateCta', 'Create team template')}
        </Button>
      </SearchableSetting>
    )
  }

  return (
    <SearchableSetting {...search} className="space-y-3 py-3">
      <div className="min-w-0 space-y-1">
        {heading}
        <p className="text-xs text-muted-foreground">{entry.description}</p>
      </div>
      <AgentTeamTemplateSelect
        templates={templates}
        value={value}
        onChange={save}
        disabled={saving}
        noneLabel={t('project.agentTeam.noTeam', 'No team')}
        legacyLabel={
          showsLegacy ? t('project.agentTeam.legacyTeam', 'Existing project team') : undefined
        }
        ariaLabel={entry.title}
        className="max-w-xs"
      />
      {showsLegacy ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'project.agentTeam.legacyHint',
            'The existing project team stays available until you pick another template or No team.'
          )}
        </p>
      ) : null}
      {saveFailed ? (
        <p role="alert" className="text-xs text-destructive">
          {t('project.agentTeam.saveFailed', 'Could not save the default agent team. Try again.')}
        </p>
      ) : null}
    </SearchableSetting>
  )
}
