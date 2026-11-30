import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  resolveAgentTeamForProject,
  worktreeAgentTeamSetting,
  type AgentTeamSelection,
  type WorktreeAgentTeamSetting
} from '@/lib/project-agent-team'
import {
  AGENT_TEAM_INHERIT_VALUE,
  AGENT_TEAM_NONE_VALUE
} from '@/components/agent/team/AgentTeamTemplateSelect'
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
  coordinatorSelection: ReturnType<typeof observation.selectionFor> | null
  value: string
  onChange: (value: string) => void
  setting: WorktreeAgentTeamSetting | undefined
} {
  const templates =
    useAppStore((state) => state.settings?.agentTeamTemplates) ?? EMPTY_AGENT_TEAM_TEMPLATES
  const [selection, setSelection] = useState<AgentTeamSelection>({ mode: 'inherit' })
  const effectiveSelection: AgentTeamSelection =
    !inheritAvailable && selection.mode === 'inherit' ? { mode: 'none' } : selection
  const team = useAppStore(
    useShallow((state) => resolveAgentTeamForProject(state, repo, effectiveSelection))
  )
  const coordinatorSelection = team
    ? observation.selectionFor(team.coordinator.agent, 'chat')
    : null
  return {
    templates,
    selection: effectiveSelection,
    team,
    coordinatorSelection,
    value:
      effectiveSelection.mode === 'inherit'
        ? AGENT_TEAM_INHERIT_VALUE
        : effectiveSelection.mode === 'none'
          ? AGENT_TEAM_NONE_VALUE
          : effectiveSelection.templateId,
    onChange: (next) =>
      setSelection(
        next === AGENT_TEAM_INHERIT_VALUE
          ? { mode: 'inherit' }
          : next === AGENT_TEAM_NONE_VALUE
            ? { mode: 'none' }
            : { mode: 'template', templateId: next }
      ),
    setting: worktreeAgentTeamSetting(effectiveSelection)
  }
}

type AppSettings = NonNullable<ReturnType<typeof useAppStore.getState>['settings']>
