import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useTranslate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  resolveAgentTeamForProject,
  worktreeAgentTeamSetting,
  type AgentTeamSelection,
  type WorktreeAgentTeamSetting
} from '@/lib/project-agent-team'
import type { useAgentMenuObservation } from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { EMPTY_AGENT_TEAM_TEMPLATES } from '../../../../../shared/repository/agent-team-template'

/** New-worktree team choice; inherit stays unpersisted so later project edits reach the workspace. */
export function useNewWorkspaceAgentTeam(
  repo: Repo | null,
  observation: ReturnType<typeof useAgentMenuObservation>,
  /** A project group has no project team to inherit, so its new folder workspace starts with no team. */
  inheritAvailable = true
): {
  templates: NonNullable<AppSettings['agentTeamTemplates']>
  selection: AgentTeamSelection
  team: ReturnType<typeof resolveAgentTeamForProject>
  inheritLabel: string
  hasInheritedTeam: boolean
  coordinatorSelection: ReturnType<typeof observation.selectionFor> | null
  onChange: (selection: AgentTeamSelection) => void
  setting: WorktreeAgentTeamSetting | undefined
} {
  const t = useTranslate()
  const templates =
    useAppStore((state) => state.settings?.agentTeamTemplates) ?? EMPTY_AGENT_TEAM_TEMPLATES
  const [selection, setSelection] = useState<AgentTeamSelection>({ mode: 'inherit' })
  const effectiveSelection: AgentTeamSelection =
    !inheritAvailable && selection.mode === 'inherit' ? { mode: 'none' } : selection
  const team = useAppStore(
    useShallow((state) => resolveAgentTeamForProject(state, repo, effectiveSelection))
  )
  const inheritedTeam = useAppStore(
    useShallow((state) => resolveAgentTeamForProject(state, repo, { mode: 'inherit' }))
  )
  const coordinatorSelection = team
    ? observation.selectionFor(team.coordinator.agent, 'chat')
    : null
  return {
    templates,
    selection: effectiveSelection,
    team,
    inheritLabel: inheritedTeam
      ? t('project.agentTeam.inheritSummary', 'Inherit project / {{agent}}', {
          agent: getAgentLabel(inheritedTeam.coordinator.agent)
        })
      : t('project.agentTeam.inheritProject', 'Inherit project'),
    hasInheritedTeam: inheritedTeam !== null,
    coordinatorSelection,
    onChange: setSelection,
    setting: worktreeAgentTeamSetting(effectiveSelection)
  }
}

type AppSettings = NonNullable<ReturnType<typeof useAppStore.getState>['settings']>
