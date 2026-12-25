import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { resolveRemoteTeamModels } from '@/lib/remote-team-models'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  AgentTeamSelection,
  AgentTeamTemplate
} from '../../../../../shared/repository/agent-team-template'
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'

export type ResolvedRemoteTeamLaunch = {
  team: RepoAgentTeam
  selection: AgentTeamSelection
  /** Confirmed content to freeze on the host, overriding a same-id host template. */
  template?: AgentTeamTemplate
}

/**
 * Maps a team onto its owning host's model catalog before a structured create freezes it.
 * Returns null when the user cancels the mapping dialog; throws when the host catalog fails.
 */
export async function resolveRemoteTeamLaunch(args: {
  target: RuntimeClientTarget | null
  worktreeId: string
  team: RepoAgentTeam
  selection: AgentTeamSelection
  template: AgentTeamTemplate | null
}): Promise<ResolvedRemoteTeamLaunch | null> {
  const { target, template, selection } = args
  if (!target || target.kind !== 'environment') {
    return { team: args.team, selection }
  }
  const mapped = await resolveRemoteTeamModels({
    target,
    worktreeId: args.worktreeId,
    team: args.team
  })
  if (mapped === null) {
    return null
  }
  if (template) {
    // Paired hosts need not share the control host's templates; always deliver the confirmed
    // content under the same template id and select it explicitly so the host freezes this copy.
    return {
      team: mapped,
      selection: { mode: 'template', templateId: template.id },
      template: { ...template, team: mapped }
    }
  }
  // Legacy inline project teams have no template id; deliver a one-off template so the host
  // freezes the mapped models instead of resolving its own unmapped copy of the legacy team.
  const delivered: AgentTeamTemplate = {
    id: createNonSecureContextUuid(),
    name: translate('project.agentTeam.title', 'Agent team'),
    team: mapped
  }
  return {
    team: mapped,
    selection: { mode: 'template', templateId: delivered.id },
    template: delivered
  }
}

/** Maps a launch team and reports catalog failures; null means cancelled or aborted. */
export async function resolveRemoteTeamLaunchSafely(args: {
  target: RuntimeClientTarget | null
  worktreeId: string
  team: RepoAgentTeam
  selection: AgentTeamSelection
  template: AgentTeamTemplate | null
  isCancelled?: () => boolean
}): Promise<ResolvedRemoteTeamLaunch | null> {
  if (args.isCancelled?.()) {
    return null
  }
  try {
    const resolved = await resolveRemoteTeamLaunch(args)
    return args.isCancelled?.() ? null : resolved
  } catch (error) {
    if (args.isCancelled?.()) {
      return null
    }
    toast.error(
      error instanceof Error
        ? error.message
        : translate(
            'components.agentSessionContinuation.startFailed',
            'Could not start the new session.'
          )
    )
    return null
  }
}
