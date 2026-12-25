import { translate } from '@/i18n/i18n'
import type { OrchestrationSessionWorkersResult } from '../../../shared/orchestration-session-workers'
import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'
import type {
  TeamSessionRemapParamsInput,
  TeamSessionRemapSelection
} from '../../../shared/rpc-contract/orchestration/team-params'
import { RemoteTeamModelError } from './remote-team-model-types'

/** The frozen team binding a remote team chat needs to rematch its models. */
export type RemoteTeamSessionBinding = {
  team: RepoAgentTeam
  workspaceId: string
  provider: string
  templateId: string | null
}

/** Reads the binding from `orchestration.sessionWorkers`; older hosts and unbound chats have none. */
export function remoteTeamSessionBindingFromWorkers(
  result: OrchestrationSessionWorkersResult
): RemoteTeamSessionBinding | null {
  if (!result.team || !result.workspaceId || !result.provider) {
    return null
  }
  return {
    team: result.team,
    workspaceId: result.workspaceId,
    provider: result.provider,
    templateId: result.templateId ?? null
  }
}

export function teamHasModelBearingMember(team: RepoAgentTeam): boolean {
  return Boolean(team.coordinator.model) || team.workers.some((worker) => Boolean(worker.model))
}

function missingSelection(): RemoteTeamModelError {
  return new RemoteTeamModelError(
    'missing_selection',
    translate(
      'project.agentTeam.remoteModelMissingSelection',
      'Choose a model for every team member before continuing.'
    )
  )
}

function selectionFor(
  original: RepoAgentTeam['coordinator'],
  resolved: RepoAgentTeam['coordinator']
): TeamSessionRemapSelection {
  if (!resolved.model) {
    throw missingSelection()
  }
  return {
    model: resolved.model,
    ...(resolved.effort !== undefined
      ? { effort: resolved.effort }
      : original.effort !== undefined
        ? { clearedEffort: true as const }
        : {})
  }
}

function remapSelections(
  original: RepoAgentTeam,
  resolved: RepoAgentTeam
): Record<string, TeamSessionRemapSelection> {
  const selections: Record<string, TeamSessionRemapSelection> = {}
  if (original.coordinator.model) {
    selections.coordinator = selectionFor(original.coordinator, resolved.coordinator)
  }
  original.workers.forEach((worker, index) => {
    if (!worker.model) {
      return
    }
    const next = resolved.workers[index]
    if (!next || next.id !== worker.id) {
      throw missingSelection()
    }
    selections[`worker:${index}`] = selectionFor(worker, next)
  })
  return selections
}

/** Exact `orchestration.teamSessionRemap` params for a confirmed selection of the frozen roster. */
export function buildRemoteTeamSessionRemapParams(args: {
  sessionId: string
  binding: RemoteTeamSessionBinding
  resolvedTeam: RepoAgentTeam
  requestId: string
}): TeamSessionRemapParamsInput {
  const { sessionId, binding, resolvedTeam, requestId } = args
  return {
    session: sessionId,
    body: {
      operation: 'remap',
      requestId,
      confirmed: true,
      expected: {
        sessionId,
        workspaceId: binding.workspaceId,
        provider: binding.provider,
        team: structuredClone(binding.team),
        templateId: binding.templateId
      },
      selections: remapSelections(binding.team, resolvedTeam)
    }
  }
}
