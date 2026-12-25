import {
  gateWorktreeAgentActivation,
  type WorktreeAgentActivationOutcome
} from './worktree-agent-activation-gate'
import { reseedGatedEmptyWorkspace } from './initial-surface/worktree-initial-terminal-seeding'
import { waitAndReseedEmptyWorkspaceDefaultSurface } from './initial-surface/empty-workspace-default-team-wait'
import {
  emptyWorkspaceDefaultChatAwaitsDetection,
  emptyWorkspaceDefaultTeamAwaitsMapping
} from './initial-surface/empty-workspace-default-agent-chat'
import {
  isEmptyWorkspaceDefaultSurfacePending,
  type GatedEmptyWorkspaceReseedIntent
} from './initial-surface/empty-workspace-default-surface-claims'

const latestReseedIntentByGate = new WeakMap<
  Promise<WorktreeAgentActivationOutcome>,
  GatedEmptyWorkspaceReseedIntent
>()

export function gateAndReseedEmptyWorkspace(
  workspaceKey: string,
  intent: GatedEmptyWorkspaceReseedIntent
): void {
  const gate = gateWorktreeAgentActivation(workspaceKey)
  latestReseedIntentByGate.set(gate, intent)
  void gate.then((outcome) => {
    if (latestReseedIntentByGate.get(gate) !== intent) {
      return
    }
    latestReseedIntentByGate.delete(gate)
    if (outcome !== 'empty') {
      return
    }
    const awaitsDetection =
      intent.seedUserDefaultSurface && emptyWorkspaceDefaultChatAwaitsDetection(workspaceKey)
    const awaitsTeam =
      intent.seedUserDefaultSurface && emptyWorkspaceDefaultTeamAwaitsMapping(workspaceKey)
    const pending = isEmptyWorkspaceDefaultSurfacePending(workspaceKey)
    if (!awaitsDetection && !awaitsTeam && !pending) {
      reseedGatedEmptyWorkspace(workspaceKey, intent)
      return
    }
    // Why: the default agent depends on the host's list, and a paired host's team models need
    // confirmation; seeding before either settles locks in a shell or the unmapped team.
    // A wait already pending takes this later intent instead, so the latest activation wins.
    waitAndReseedEmptyWorkspaceDefaultSurface(workspaceKey, intent, {
      awaitDetection: awaitsDetection || pending,
      reseed: (next) => reseedGatedEmptyWorkspace(workspaceKey, next)
    })
  })
}
