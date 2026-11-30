import { Users } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { resolveAgentTeam, savedAgentTeamSelection } from '@/lib/project-agent-team'
import { useAppStore } from '@/store/index'
import type { AgentTeamSelection } from '@/lib/project-agent-team'
import { EMPTY_AGENT_TEAM_TEMPLATES } from '../../../../../shared/repository/agent-team-template'
import { useWorktreeAgentTeamTemplates } from '@/lib/agent-team-host-support'
import type { useTabAgentMenuLaunch } from './AgentMenuItems'

/** Team entry with one-time template overrides; it never edits the worktree's saved default. */
export function ProjectTeamMenuItem({
  worktreeId,
  launch
}: {
  worktreeId: string
  launch: ReturnType<typeof useTabAgentMenuLaunch>
}) {
  const t = useTranslate()
  const supportsTemplates = useWorktreeAgentTeamTemplates(worktreeId)
  const templates =
    useAppStore((state) => state.settings?.agentTeamTemplates) ?? EMPTY_AGENT_TEAM_TEMPLATES
  const defaultTeam = useAppStore(useShallow((state) => resolveAgentTeam(state, worktreeId)))
  const defaultSelection = useAppStore(
    useShallow((state) => savedAgentTeamSelection(state, worktreeId))
  )
  if (!supportsTemplates || (!defaultTeam && templates.length === 0)) {
    return null
  }
  const coordinator = defaultTeam?.coordinator.agent ?? templates[0].team.coordinator.agent
  const run = (selection: AgentTeamSelection) => (event: Event) => {
    if (!launch({ agent: coordinator, kind: 'chat' }, undefined, undefined, selection)) {
      event.preventDefault()
    }
  }
  if (templates.length === 0) {
    return (
      <DropdownMenuItem variant="launch" onSelect={run({ mode: 'inherit' })}>
        <Users size={14} />
        <span className="flex-1">{t('project.agentTeam.title', 'Agent team')}</span>
      </DropdownMenuItem>
    )
  }
  const savedTemplate =
    defaultSelection.mode === 'template'
      ? templates.find(({ id }) => id === defaultSelection.templateId)
      : null
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Users size={14} />
        <span className="flex-1">{t('project.agentTeam.title', 'Agent team')}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-52">
        {defaultTeam && (
          <>
            <DropdownMenuLabel>
              {savedSelectionLabel(
                t,
                savedTemplate,
                defaultSelection,
                defaultTeam.coordinator.agent
              )}
            </DropdownMenuLabel>
            <DropdownMenuItem variant="launch" onSelect={run({ mode: 'inherit' })}>
              <span className="flex-1">
                {t('project.agentTeam.useDefault', 'Use worktree default')}
              </span>
            </DropdownMenuItem>
          </>
        )}
        {templates.map((template) => (
          <DropdownMenuItem
            key={template.id}
            variant="launch"
            onSelect={run({ mode: 'template', templateId: template.id })}
          >
            <span className="flex-1">{template.name}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem variant="launch" onSelect={run({ mode: 'none' })}>
          <span className="flex-1">{t('project.agentTeam.noTeam', 'No team')}</span>
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function savedSelectionLabel(
  t: ReturnType<typeof useTranslate>,
  template: { name: string } | null | undefined,
  selection: AgentTeamSelection,
  coordinator: string
): string {
  if (selection.mode === 'none') {
    return t('project.agentTeam.noTeam', 'No team')
  }
  if (selection.mode === 'template') {
    return template?.name ?? t('project.agentTeam.deletedTemplate', 'Deleted template')
  }
  return t('project.agentTeam.inheritSummary', 'Inherit project / {{agent}}', {
    agent: coordinator
  })
}
