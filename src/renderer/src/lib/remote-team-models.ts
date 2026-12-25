import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { translate } from '@/i18n/i18n'
import { readModelMenuCatalog } from '@/runtime/native-chat/model-catalogs/model-menu-catalog-read'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { useAppStore } from '@/store'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  isRuntimeHostContactRevoked,
  lastVerifiedRuntimeStatus,
  type RuntimeEnvironmentStatus
} from '../../../shared/remote-runtime/host-status/runtime-host-status'
import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'
import { buildRemoteTeamModelPlan } from './remote-team-model-matching'
import {
  applyRemoteTeamModelSelections,
  initialRemoteTeamModelSelections
} from './remote-team-model-choice'
import {
  RemoteTeamModelError,
  remoteTeamModelRowKey,
  type RemoteTeamModelPlanMember,
  type RemoteTeamModelRole
} from './remote-team-model-types'
import {
  clearRemoteTeamModelMemory,
  readRemoteTeamModelMemory,
  remoteTeamModelHostKey,
  type RemoteTeamModelMemoryEntry
} from './remote-team-model-memory'
import {
  rememberConfirmedTeamModels,
  rememberTeamModelMapping,
  type ConfirmedTeamModelMemory
} from './remote-team-model-confirmation-memory'
import { openRemoteTeamModelDialog } from './remote-team-model-dialog-store'

type TeamMember = RepoAgentTeam['coordinator']

type RemoteTeamModelHostState = {
  runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  runtimeStatusByEnvironmentId: ReadonlyMap<string, RuntimeEnvironmentStatus>
}

type ModelBearingMember = {
  role: RemoteTeamModelRole
  member: TeamMember
}

/** Stable host key plus the name shown in the confirmation dialog. */
export function resolveRemoteTeamModelHostContext(
  environmentId: string,
  state: RemoteTeamModelHostState
): { hostKey: string; hostName: string } {
  const trimmed = environmentId.trim()
  const environment =
    state.runtimeEnvironments.find((entry) => entry.id === environmentId) ??
    state.runtimeEnvironments.find((entry) => entry.id === trimmed)
  const status =
    state.runtimeStatusByEnvironmentId.get(environmentId) ??
    state.runtimeStatusByEnvironmentId.get(trimmed)
  const installationId = isRuntimeHostContactRevoked(status)
    ? null
    : (lastVerifiedRuntimeStatus(status)?.hostDescriptor?.installationId ?? null)
  return {
    hostKey: remoteTeamModelHostKey({
      environmentId: trimmed,
      hostKeyFingerprint: environment?.hostKeyFingerprint,
      installationId
    }),
    hostName: environment?.name.trim() || trimmed
  }
}

function modelBearingMembers(team: RepoAgentTeam): ModelBearingMember[] {
  const members: ModelBearingMember[] = []
  if (team.coordinator.model) {
    members.push({ role: { kind: 'coordinator' }, member: team.coordinator })
  }
  team.workers.forEach((worker, index) => {
    if (worker.model) {
      members.push({ role: { kind: 'worker', index, id: worker.id }, member: worker })
    }
  })
  return members
}

function catalogUnavailable(agentLabel: string, hostName: string, cause?: unknown) {
  return new RemoteTeamModelError(
    'catalog_unavailable',
    translate(
      'project.agentTeam.remoteModelCatalogUnavailable',
      'Could not load models for {{agent}} from {{host}}.',
      { agent: agentLabel, host: hostName }
    ),
    cause === undefined ? undefined : { cause }
  )
}

async function readAgentCatalog(args: {
  target: Extract<RuntimeClientTarget, { kind: 'environment' }>
  worktreeId: string
  agent: TuiAgent
  hostName: string
}): Promise<AgentSessionModelOption[]> {
  const selector = toRuntimeWorktreeSelector(args.worktreeId)
  const scope = {
    target: args.target,
    agent: args.agent,
    ...(selector ? { worktree: selector } : {})
  }
  const agentLabel = getAgentLabel(args.agent)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let result: AgentSessionModelCatalogResult | undefined
    try {
      result = await readModelMenuCatalog(scope, true, new AbortController().signal)
    } catch (error) {
      throw catalogUnavailable(agentLabel, args.hostName, error)
    }
    if (result === undefined) {
      // The host's model-menu context changed while reading; read once more against the new one.
      continue
    }
    if (result.origin === 'unknown') {
      throw catalogUnavailable(agentLabel, args.hostName)
    }
    if (result.models.length === 0) {
      throw new RemoteTeamModelError(
        'no_available_models',
        translate(
          'project.agentTeam.remoteModelNoAvailableModels',
          '{{agent}} has no available models on {{host}}.',
          { agent: agentLabel, host: args.hostName }
        )
      )
    }
    return result.models
  }
  throw catalogUnavailable(agentLabel, args.hostName)
}

async function readTeamModelCatalogs(args: {
  target: Extract<RuntimeClientTarget, { kind: 'environment' }>
  worktreeId: string
  agents: readonly TuiAgent[]
  hostName: string
}): Promise<Map<TuiAgent, readonly AgentSessionModelOption[]>> {
  const entries = await Promise.all(
    args.agents.map(async (agent) => {
      const models = await readAgentCatalog({
        target: args.target,
        worktreeId: args.worktreeId,
        agent,
        hostName: args.hostName
      })
      return [agent, models] as const
    })
  )
  return new Map(entries)
}

/** Records a manual rematch's confirmed models only after the host accepted the remap. */
export function rememberRemoteTeamModelSelections(args: {
  target: Extract<RuntimeClientTarget, { kind: 'environment' }>
  team: RepoAgentTeam
  resolvedTeam: RepoAgentTeam
}): void {
  const { hostKey } = resolveRemoteTeamModelHostContext(
    args.target.environmentId,
    useAppStore.getState()
  )
  const mappings: ConfirmedTeamModelMemory[] = []
  const collect = (original: TeamMember, resolved: TeamMember | undefined): void => {
    if (!original.model || !resolved?.model) {
      return
    }
    mappings.push({
      agent: original.agent,
      originalModel: original.model,
      ...(original.effort !== undefined ? { originalEffort: original.effort } : {}),
      model: resolved.model,
      ...(resolved.effort !== undefined ? { effort: resolved.effort } : {})
    })
  }
  collect(args.team.coordinator, args.resolvedTeam.coordinator)
  args.team.workers.forEach((worker, index) => {
    const resolved = args.resolvedTeam.workers[index]
    if (resolved?.id === worker.id) {
      collect(worker, resolved)
    }
  })
  rememberTeamModelMapping(hostKey, mappings)
}

/**
 * Resolves a team launch's models on a paired host. Local targets return the team unchanged;
 * `null` means the user cancelled the confirmation dialog. Any catalog failure throws before launch.
 * Force (manual rematch) confirms the full roster and leaves host memory to be written after the
 * host applies it via `rememberRemoteTeamModelSelections`.
 */
export async function resolveRemoteTeamModels(args: {
  target: RuntimeClientTarget
  worktreeId: string
  team: RepoAgentTeam
  force?: boolean
}): Promise<RepoAgentTeam | null> {
  const { target, worktreeId, team } = args
  if (target.kind !== 'environment') {
    return team
  }
  const members = modelBearingMembers(team)
  if (members.length === 0) {
    return team
  }
  const { hostKey, hostName } = resolveRemoteTeamModelHostContext(
    target.environmentId,
    useAppStore.getState()
  )
  const agents = [...new Set(members.map(({ member }) => member.agent))]
  const catalogs = await readTeamModelCatalogs({
    target,
    worktreeId,
    agents,
    hostName
  })
  const remembered = new Map<string, RemoteTeamModelMemoryEntry | null>()
  for (const { role, member } of members) {
    if (member.model) {
      remembered.set(
        remoteTeamModelRowKey(role),
        readRemoteTeamModelMemory(hostKey, member.agent, member.model)
      )
    }
  }
  const planMembers: RemoteTeamModelPlanMember[] = members.map(({ role, member }) => ({
    role,
    member,
    agentLabel: getAgentLabel(member.agent)
  }))
  const plan = buildRemoteTeamModelPlan({
    hostName,
    members: planMembers,
    catalogs,
    remembered,
    ...(args.force === true ? { force: true as const } : {})
  })
  const rememberAtConfirmation = args.force !== true
  if (rememberAtConfirmation) {
    for (const rowKey of plan.invalidMemoryRowKeys) {
      const source = members.find(({ role }) => remoteTeamModelRowKey(role) === rowKey)
      if (source?.member.model) {
        clearRemoteTeamModelMemory(hostKey, source.member.agent, source.member.model)
      }
    }
  }
  if (!plan.needsConfirmation) {
    return applyRemoteTeamModelSelections(team, plan, initialRemoteTeamModelSelections(plan))
  }
  const selections = await openRemoteTeamModelDialog(plan)
  if (selections === null) {
    return null
  }
  const resolvedTeam = applyRemoteTeamModelSelections(team, plan, selections)
  if (rememberAtConfirmation) {
    rememberConfirmedTeamModels(hostKey, plan, selections)
  }
  return resolvedTeam
}
