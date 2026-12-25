import { pickTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-selection'
import { newAgentLaunchesMayOpenChats } from '@/runtime/native-chat/local-sessions/local-structured-chats'
import { acquireAgentLaunchChoices } from '../../../agent-session/launch/inventory/host-chat-program-acquisition'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  getContextualAgentDetectionTargetKeyForWorktree,
  parseAgentDetectionTargetKey
} from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import type { AgentDetectionTarget } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import {
  ensureDetectedAgentsForTarget,
  readDetectedAgentsForTarget
} from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { workspaceKindForWorktreeId } from '../../../../../../shared/agent-launch/contracts/workspace-launch-kind'
import { worktreeLaunchWorkspace } from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import {
  chosenAgentChatUnlearned,
  agentChoiceOpensAsChat
} from '@/lib/agent-session/launch/inventory/host-chat-program'
import { planAgentSessionLaunch } from '@/lib/agent-session/launch/routing/agent-session-launch-plan'

import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { agentTeamLaunchArgs } from '@/lib/agent-session/launch/agent-team-launch-args'
import {
  resolveRemoteTeamLaunchSafely,
  type ResolvedRemoteTeamLaunch
} from '@/lib/agent-session/launch/remote-team-launch'
import {
  resolveAgentTeam,
  resolveAgentTeamLaunch,
  savedAgentTeamSelection
} from '@/lib/project-agent-team'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import type { AgentLaunchPreferences } from '@/runtime/agent-launch-settings/host-agent-launch-preferences-resource'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'

type DefaultChatHost = { target: AgentDetectionTarget; preferences: AgentLaunchPreferences }

/** Share the host between wait/open; undefined means the workspace opens a shell regardless of agent inventory. */
function defaultChatHost(state: AppState, worktreeId: string): DefaultChatHost | undefined {
  // Why the owner's copy: a paired host keeps its own default agent.
  const preferences = readAgentLaunchPreferencesForWorktree(state, worktreeId)
  const chosen = preferences.defaultTuiAgent
  // Why: only a saved agent asks for a chat here; Auto must not turn catalog order into a launch (#36594).
  if (!chosen || chosen === 'blank' || !newAgentLaunchesMayOpenChats(state.settings)) {
    return undefined
  }
  // Why: an unresolved owner is an unknown host, not the local machine.
  const target = parseAgentDetectionTargetKey(
    getContextualAgentDetectionTargetKeyForWorktree(state, worktreeId)
  )
  return target && { target, preferences }
}

export function emptyWorkspaceDefaultChatAwaitsDetection(worktreeId: string): boolean {
  const state = useAppStore.getState()
  const host = defaultChatHost(state, worktreeId)
  const detected = host && readDetectedAgentsForTarget(state, host.target)
  const workspace = worktreeLaunchWorkspace(worktreeId)
  return (
    detected === null ||
    (!!detected &&
      chosenAgentChatUnlearned(state, host?.preferences.defaultTuiAgent, detected, workspace))
  )
}

export async function loadEmptyWorkspaceDefaultChatDetection(worktreeId: string): Promise<void> {
  const state = useAppStore.getState()
  const host = defaultChatHost(state, worktreeId)
  if (!host) {
    return
  }
  await acquireAgentLaunchChoices(
    worktreeLaunchWorkspace(worktreeId),
    () => ensureDetectedAgentsForTarget(state, host.target),
    undefined,
    true
  ).catch(() => undefined)
}

function planHostDefaultChat(state: AppState, worktreeId: string, initialCwd?: string) {
  const host = defaultChatHost(state, worktreeId)
  if (!host) {
    return null
  }
  const detected = readDetectedAgentsForTarget(state, host.target)
  const agent = pickTuiAgent(
    host.preferences.defaultTuiAgent,
    detected ?? [],
    host.preferences.disabledTuiAgents,
    (chosen) => agentChoiceOpensAsChat(state, chosen, worktreeLaunchWorkspace(worktreeId), detected)
  )
  if (!agent) {
    return null
  }
  // No user gesture: opening this empty workspace is the one action this chat serves.
  const plan = planAgentSessionLaunch(state, {
    requestId: createNonSecureContextUuid(),
    agent,
    workspace: { kind: workspaceKindForWorktreeId(worktreeId), worktreeId },
    tuiCustomization: { cwd: initialCwd }
  })
  // Why: an agent that can only open as a TUI here would replace the shell with a process nobody asked for.
  return plan.route === 'terminal-tui' ? null : plan
}

/** Whether the workspace's saved default team resolves on a paired host and must be mapped first. */
export function emptyWorkspaceDefaultTeamAwaitsMapping(worktreeId: string): boolean {
  const state = useAppStore.getState()
  const selection = savedAgentTeamSelection(state, worktreeId)
  const resolved = resolveAgentTeamLaunch(state, worktreeId, selection)
  if (!resolved) {
    return false
  }
  const hostId = getResolvedExecutionHostIdForWorktree(state, worktreeId)
  const target = hostId ? structuredAgentSessionTargetForHost(hostId) : null
  return target?.kind === 'environment'
}

/** Map a saved default team for its paired host; undefined when this is not a paired-remote team. */
export async function mapEmptyWorkspaceDefaultTeam(args: {
  worktreeId: string
  isCancelled?: () => boolean
}): Promise<ResolvedRemoteTeamLaunch | null | undefined> {
  if (args.isCancelled?.()) {
    return null
  }
  const state = useAppStore.getState()
  const selection = savedAgentTeamSelection(state, args.worktreeId)
  const resolved = resolveAgentTeamLaunch(state, args.worktreeId, selection)
  if (!resolved) {
    return undefined
  }
  const hostId = getResolvedExecutionHostIdForWorktree(state, args.worktreeId)
  const target = hostId ? structuredAgentSessionTargetForHost(hostId) : null
  if (target?.kind !== 'environment') {
    return undefined
  }
  return resolveRemoteTeamLaunchSafely({
    target,
    worktreeId: args.worktreeId,
    team: resolved.team,
    selection,
    template: resolved.template,
    ...(args.isCancelled ? { isCancelled: args.isCancelled } : {})
  })
}

/** Open the configured default chat for an empty workspace; null or host decline seeds a shell, never an unrequested agent TUI. */
export function openDefaultAgentChatInEmptyWorkspace(
  worktreeId: string,
  seedShell: () => boolean,
  initialCwd?: string,
  preparedTeam?: ResolvedRemoteTeamLaunch | null
): { primaryTabId: string | null } | null {
  // Mapping was required and the user cancelled (or left): never fall back to the unmapped team.
  if (preparedTeam === null) {
    return null
  }
  const state = useAppStore.getState()
  const agentTeam = preparedTeam
    ? preparedTeam.selection
    : savedAgentTeamSelection(state, worktreeId)
  const team = preparedTeam ? preparedTeam.team : resolveAgentTeam(state, worktreeId, agentTeam)
  const launchArgs = {
    worktreeId,
    initialCwd,
    launchSource: 'unknown' as const,
    pendingActivationSpawn: true,
    onStructuredHostDeclined: () => ({ opened: seedShell() })
  }
  if (team) {
    const hostId = preparedTeam
      ? (getResolvedExecutionHostIdForWorktree(state, worktreeId) ?? undefined)
      : undefined
    const result = launchAgentInNewTabWithOutcome({
      ...launchArgs,
      ...agentTeamLaunchArgs({
        team,
        worktreeId,
        ...(hostId ? { executionHostId: hostId } : {})
      }),
      requestId: createNonSecureContextUuid(),
      agent: team.coordinator.agent,
      agentTeam,
      ...(preparedTeam?.template ? { agentTeamTemplate: preparedTeam.template } : {})
    })
    if (result && !('refused' in result)) {
      return {
        primaryTabId: result.surface.kind === 'host-published' ? null : result.surface.tabId
      }
    }
  }

  const agentSessionLaunchPlan = planHostDefaultChat(state, worktreeId, initialCwd)
  if (!agentSessionLaunchPlan) {
    return null
  }
  const result = launchAgentInNewTabWithOutcome({
    ...launchArgs,
    agent: agentSessionLaunchPlan.agent,
    agentSessionLaunchPlan
  })
  if (!result || 'refused' in result) {
    return null
  }
  return { primaryTabId: result.surface.kind === 'host-published' ? null : result.surface.tabId }
}
