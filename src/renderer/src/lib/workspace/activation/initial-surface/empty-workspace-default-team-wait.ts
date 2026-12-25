import { useAppStore } from '@/store/index'
import type { ResolvedRemoteTeamLaunch } from '@/lib/agent-session/launch/remote-team-launch'
import type { InitialTerminalOptions } from '@/lib/workspace/activation/worktree-activation-store-contract'
import {
  emptyWorkspaceDefaultTeamAwaitsMapping,
  loadEmptyWorkspaceDefaultChatDetection,
  mapEmptyWorkspaceDefaultTeam,
  openDefaultAgentChatInEmptyWorkspace
} from './empty-workspace-default-agent-chat'
import {
  claimEmptyWorkspaceDefaultSurface,
  peekEmptyWorkspaceDefaultSurfaceIntent,
  releaseEmptyWorkspaceDefaultSurface,
  type GatedEmptyWorkspaceReseedIntent
} from './empty-workspace-default-surface-claims'

/** Wait for the default chat's detection and paired-team mapping, then reseed with the latest intent. */
export function waitAndReseedEmptyWorkspaceDefaultSurface(
  workspaceKey: string,
  intent: GatedEmptyWorkspaceReseedIntent,
  options: {
    awaitDetection: boolean
    reseed: (intent: GatedEmptyWorkspaceReseedIntent) => void
  }
): void {
  if (!claimEmptyWorkspaceDefaultSurface(workspaceKey, intent)) {
    return
  }
  const settle = (applicable: boolean, prepared?: ResolvedRemoteTeamLaunch | null): void => {
    const latestIntent = releaseEmptyWorkspaceDefaultSurface(workspaceKey)
    if (!latestIntent) {
      return
    }
    options.reseed(
      applicable && latestIntent.seedUserDefaultSurface
        ? { ...latestIntent, defaultChatTeam: prepared ?? null }
        : latestIntent
    )
  }
  const run = async (): Promise<{
    applicable: boolean
    prepared?: ResolvedRemoteTeamLaunch | null
  }> => {
    if (options.awaitDetection) {
      await loadEmptyWorkspaceDefaultChatDetection(workspaceKey)
    }
    const latest = peekEmptyWorkspaceDefaultSurfaceIntent(workspaceKey)
    if (!latest?.seedUserDefaultSurface || !emptyWorkspaceDefaultTeamAwaitsMapping(workspaceKey)) {
      return { applicable: false }
    }
    const state = useAppStore.getState()
    const initialHost = state.activeWorkspaceExecutionHostId ?? null
    let left = state.activeWorktreeId !== workspaceKey
    if (left) {
      return { applicable: true, prepared: null }
    }
    const unsubscribe = useAppStore.subscribe((next) => {
      if (
        next.activeWorktreeId !== workspaceKey ||
        (next.activeWorkspaceExecutionHostId ?? null) !== initialHost
      ) {
        left = true
      }
    })
    try {
      const prepared = await mapEmptyWorkspaceDefaultTeam({
        worktreeId: workspaceKey,
        isCancelled: () => {
          const current = useAppStore.getState()
          return (
            left ||
            current.activeWorktreeId !== workspaceKey ||
            (current.activeWorkspaceExecutionHostId ?? null) !== initialHost
          )
        }
      })
      if (left) {
        return { applicable: true, prepared: null }
      }
      if (prepared === undefined) {
        return { applicable: false }
      }
      return { applicable: true, prepared }
    } finally {
      unsubscribe()
    }
  }
  void run().then(
    (result) => settle(result.applicable, result.prepared),
    () => settle(true, null)
  )
}

/** Open an empty workspace's default chat, deferring a paired-remote team until it is mapped. */
export function openEmptyWorkspaceDefaultSurface(args: {
  workspaceKey: string
  opts: InitialTerminalOptions
  seedShell: () => boolean
  resume: NonNullable<GatedEmptyWorkspaceReseedIntent['resumeWithDefaultTeam']>
  reseed: (intent: GatedEmptyWorkspaceReseedIntent) => void
}): { primaryTabId: string | null } | null | undefined {
  const { opts, workspaceKey } = args
  // A cancelled, failed, or switched-away mapping aborts instead of opening a shell.
  if (opts.defaultChatTeam === null) {
    return null
  }
  if (opts.defaultChatTeam === undefined && emptyWorkspaceDefaultTeamAwaitsMapping(workspaceKey)) {
    waitAndReseedEmptyWorkspaceDefaultSurface(
      workspaceKey,
      {
        callerProvidesSurface: opts.callerProvidesSurface === true,
        seedUserDefaultSurface: true,
        ...(opts.initialCwd ? { initialCwd: opts.initialCwd } : {}),
        ...(opts.executionHostId ? { executionHostId: opts.executionHostId } : {}),
        resumeWithDefaultTeam: args.resume
      },
      { awaitDetection: false, reseed: args.reseed }
    )
    return null
  }
  return (
    openDefaultAgentChatInEmptyWorkspace(
      workspaceKey,
      args.seedShell,
      opts.initialCwd,
      opts.defaultChatTeam
    ) ?? undefined
  )
}
