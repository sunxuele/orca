import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { AGENT_TEAM_INHERIT_VALUE } from '@/components/agent/team/AgentTeamTemplateSelect'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useWorktreeAgentTeamTemplates } from '@/lib/agent-team-host-support'
import { useTranslate } from '@/i18n/use-translate'
import {
  resolveAgentTeam,
  resolveAgentTeamLaunch,
  savedAgentTeamSelection,
  type AgentTeamSelection
} from '@/lib/project-agent-team'
import { useAppStore } from '@/store'
import type { AgentSessionContinuationRequest } from '../../../../shared/agent-session/conversation-context/agent-session-continuation'
import { EMPTY_AGENT_TEAM_TEMPLATES } from '../../../../shared/repository/agent-team-template'
import type { AgentSessionContinuationTarget } from './AgentSessionContinuationTargetField'

/** One dialog's target and team choice; selections stay local so workspace defaults never change. */
export function useAgentSessionContinuationTeam({
  open,
  request
}: {
  open: boolean
  request: AgentSessionContinuationRequest | null
}): {
  target: AgentSessionContinuationTarget
  teamSelection: AgentTeamSelection
  templates: NonNullable<AppSettings['agentTeamTemplates']>
  teamValue: string
  team: ReturnType<typeof resolveAgentTeam>
  inheritLabel: string
  teamsSupported: boolean
  selectTarget: (target: AgentSessionContinuationTarget) => void
  selectTeamValue: (value: string) => void
} {
  const [targetPick, setTargetPick] = useState<{
    request: AgentSessionContinuationRequest | null
    target: AgentSessionContinuationTarget
  } | null>(null)
  const [teamPick, setTeamPick] = useState<{
    request: AgentSessionContinuationRequest | null
    selection: AgentTeamSelection
  } | null>(null)
  if (!open) {
    if (targetPick) {
      setTargetPick(null)
    }
    if (teamPick) {
      setTeamPick(null)
    }
  }
  const target =
    targetPick?.request === request ? targetPick.target : (request?.handoffTarget ?? 'agent')
  const templates =
    useAppStore((state) => state.settings?.agentTeamTemplates) ?? EMPTY_AGENT_TEAM_TEMPLATES
  const defaultTeamSelection = useAppStore(
    useShallow((state) =>
      request ? savedAgentTeamSelection(state, request.worktreeId) : { mode: 'inherit' as const }
    )
  )
  const initialTeamSelection: AgentTeamSelection =
    defaultTeamSelection.mode === 'none' ? { mode: 'inherit' } : defaultTeamSelection
  const manualTeamPick = teamPick?.request === request ? teamPick.selection : null
  const teamSelection: AgentTeamSelection = manualTeamPick ?? initialTeamSelection
  const defaultTeamLaunch = useAppStore(
    useShallow((state) =>
      request ? resolveAgentTeamLaunch(state, request.worktreeId, { mode: 'inherit' }) : null
    )
  )
  const defaultTeam = defaultTeamLaunch?.team ?? null
  const team = useAppStore(
    useShallow((state) =>
      request ? resolveAgentTeam(state, request.worktreeId, teamSelection) : null
    )
  )
  const teamsSupported = useWorktreeAgentTeamTemplates(request?.worktreeId ?? '')
  // 下拉默认展示实际生效模板；继承仍保留为实际 teamSelection，仅手动选择时显式覆盖。
  const teamValue =
    teamSelection.mode === 'template'
      ? teamSelection.templateId
      : manualTeamPick === null && defaultTeamLaunch?.template
        ? defaultTeamLaunch.template.id
        : AGENT_TEAM_INHERIT_VALUE
  const t = useTranslate()
  const inheritLabel = defaultTeam
    ? t('components.agentSessionContinuation.teamDefaultSummary', 'Workspace default / {{agent}}', {
        agent: getAgentLabel(defaultTeam.coordinator.agent)
      })
    : t('components.agentSessionContinuation.teamDefault', 'Workspace default')
  return {
    target,
    teamSelection,
    templates,
    teamValue,
    team,
    inheritLabel,
    teamsSupported,
    selectTarget: (next) => setTargetPick({ request, target: next }),
    selectTeamValue: (value) =>
      setTeamPick({
        request,
        selection:
          value === AGENT_TEAM_INHERIT_VALUE
            ? { mode: 'inherit' }
            : { mode: 'template', templateId: value }
      })
  }
}

type AppSettings = NonNullable<ReturnType<typeof useAppStore.getState>['settings']>
