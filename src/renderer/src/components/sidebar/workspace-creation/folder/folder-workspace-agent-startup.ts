import {
  resolveAgentStartupPlanInputs,
  type AgentStartupSettings
} from '../../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import type { LinkedWorkItemSummary } from '@/lib/workspace/creation/new-workspace'
import { resolveRepoExecutionHostPlatform } from '@/runtime/hosts/platform/execution-host-facts'
import type { ExecutionHostPlatformFact } from '@/runtime/hosts/platform/execution-host-platform-fact'
import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { resolveQuickCreateLinkedWorkItemPrompt } from '@/lib/work-items/linked-work-item-context'
import {
  buildAgentDraftLaunchPlan,
  buildAgentStartupPlan,
  type AgentStartupPlan
} from '../../../../../../shared/agent-launch/startup/tui-agent-startup'
import type { ProjectGroup } from '../../../../../../shared/project/groups/project-group-types'
import type { SessionOptionValue } from '../../../../../../shared/native-chat/input/native-chat-session-options'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentStartupShell } from '../../../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import type { RepoAgentTeam } from '../../../../../../shared/repository/repo-agent-team'
import { projectAgentTeamPrompt } from '../../../../../../shared/orchestration/agent-team-prompt'

/** OS of the host that owns a folder group; its agents are quoted for that host's shell. */
export function getFolderWorkspaceAgentLaunchFact(
  state: Pick<AppState, 'sshConnectionStates' | 'sshStateByEnvironment'>,
  statuses: RuntimeStatuses,
  projectGroup: Pick<ProjectGroup, 'connectionId' | 'executionHostId' | 'parentPath'>
): ExecutionHostPlatformFact {
  return resolveRepoExecutionHostPlatform(
    state,
    statuses,
    {
      connectionId: projectGroup.connectionId,
      executionHostId: projectGroup.executionHostId,
      path: projectGroup.parentPath?.trim() ?? ''
    },
    () => undefined
  )
}

export function resolveFolderWorkspaceLaunchDraft(
  linkedWorkItem: LinkedWorkItemSummary,
  note: string
): string | null {
  const { prompt, draftPrompt } = resolveQuickCreateLinkedWorkItemPrompt(linkedWorkItem, note)
  return (draftPrompt ?? prompt.trim()) || null
}

/** A team launch submits its roster prompt; ordinary folder creation keeps the linked-item draft. */
export function resolveFolderWorkspaceLaunchPrompt(args: {
  agentTeam?: RepoAgentTeam
  projectGroupId: string
  linkedWorkItem: LinkedWorkItemSummary | null
  note: string
  quickAgent: TuiAgent | null
}): { prompt: string; draftPrompt: string | null } {
  if (!args.agentTeam) {
    return {
      prompt: args.note,
      draftPrompt:
        args.quickAgent && args.linkedWorkItem
          ? resolveFolderWorkspaceLaunchDraft(args.linkedWorkItem, args.note)
          : null
    }
  }
  const workItem = resolveQuickCreateLinkedWorkItemPrompt(args.linkedWorkItem, args.note)
  return {
    prompt: projectAgentTeamPrompt(
      args.agentTeam,
      args.projectGroupId,
      workItem.draftPrompt ?? args.note
    ),
    draftPrompt: null
  }
}

export function buildFolderWorkspaceSubmitStartupPlan(args: {
  agent: TuiAgent | null
  launchPrompt: string
  linkedWorkItem: LinkedWorkItemSummary | null
  settings?: AgentStartupSettings
  agentCmdOverrides: Record<string, string> | undefined
  agentArgs?: string | null
  sessionOptions?: Readonly<Record<string, SessionOptionValue>>
  agentEnv?: Record<string, string>
  platform: NodeJS.Platform | null
  shell?: AgentStartupShell
  isRemote: boolean
}): AgentStartupPlan | null {
  const { agent, platform, linkedWorkItem } = args
  if (!agent || !platform) {
    return null
  }
  return linkedWorkItem
    ? buildFolderWorkspaceLinkedStartupPlan({
        agent,
        settings: args.settings,
        linkedWorkItem,
        note: args.launchPrompt,
        agentCmdOverrides: args.agentCmdOverrides,
        agentArgs: args.agentArgs,
        sessionOptions: args.sessionOptions,
        agentEnv: args.agentEnv,
        platform,
        shell: args.shell,
        isRemote: args.isRemote
      })
    : buildAgentStartupPlan({
        ...resolveAgentStartupPlanInputs({
          agent,
          settings: args.settings ?? { agentCmdOverrides: args.agentCmdOverrides },
          agentArgs: args.settings ? args.agentArgs : (args.agentArgs ?? null),
          sessionOptions: args.sessionOptions,
          platform,
          shell: args.shell,
          isRemote: args.isRemote
        }),
        ...(args.agentEnv ? { agentEnv: args.agentEnv } : {}),
        prompt: args.launchPrompt,
        allowEmptyPromptLaunch: true
      })
}

export function buildFolderWorkspaceLinkedStartupPlan(args: {
  agent: TuiAgent
  settings?: AgentStartupSettings
  linkedWorkItem: LinkedWorkItemSummary
  note: string
  agentCmdOverrides: Record<string, string> | undefined
  agentArgs?: string | null
  sessionOptions?: Readonly<Record<string, SessionOptionValue>>
  sessionOptionsOverrideAgentArgs?: boolean
  agentEnv?: Record<string, string>
  platform: NodeJS.Platform
  shell?: AgentStartupShell
  isRemote: boolean
}): AgentStartupPlan | null {
  const inputs = resolveAgentStartupPlanInputs({
    agent: args.agent,
    settings: args.settings ?? { agentCmdOverrides: args.agentCmdOverrides },
    agentArgs: args.settings ? args.agentArgs : (args.agentArgs ?? null),
    sessionOptions: args.sessionOptions,
    platform: args.platform,
    shell: args.shell,
    isRemote: args.isRemote
  })
  if (args.agentEnv) {
    inputs.agentEnv = args.agentEnv
  }
  const linkedDraftPrompt = resolveFolderWorkspaceLaunchDraft(args.linkedWorkItem, args.note)
  const draftLaunchPlan = linkedDraftPrompt
    ? buildAgentDraftLaunchPlan({
        ...inputs,
        draft: linkedDraftPrompt
      })
    : null
  if (draftLaunchPlan) {
    return {
      agent: draftLaunchPlan.agent,
      launchCommand: draftLaunchPlan.launchCommand,
      expectedProcess: draftLaunchPlan.expectedProcess,
      followupPrompt: null,
      launchConfig: draftLaunchPlan.launchConfig,
      ...(draftLaunchPlan.sessionOptions ? { sessionOptions: draftLaunchPlan.sessionOptions } : {}),
      ...(draftLaunchPlan.startupCommandDelivery
        ? { startupCommandDelivery: draftLaunchPlan.startupCommandDelivery }
        : {}),
      ...(draftLaunchPlan.env ? { env: draftLaunchPlan.env } : {})
    }
  }

  const startupPlan = buildAgentStartupPlan({
    ...inputs,
    prompt: '',
    allowEmptyPromptLaunch: true
  })
  if (startupPlan && linkedDraftPrompt) {
    startupPlan.draftPrompt = linkedDraftPrompt
  }
  return startupPlan
}
