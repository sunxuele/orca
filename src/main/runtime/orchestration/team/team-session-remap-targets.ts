import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-model-catalog-wire'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import { optionCatalogAgent } from '../../../../shared/agent-session/options/option-catalog-agent'
import { structuredModelEfforts } from '../../../../shared/agent-session/options/model-catalog/structured-agent-session-discovered-model'
import { installedAgentRefusal } from '../../../../shared/agent-launch/catalog/tui-agent-selection'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { TeamSessionRemapSelection } from '../../../../shared/rpc-contract/orchestration/team-params'
import { getPreflightWslTarget } from '../../../ipc/preflight/preflight-runtime-target'
import {
  readInstalledAgentsOnHost,
  readOnWorkspaceAgentHost
} from '../../rpc/methods/preflight/installed-agents'
import type { RpcContext } from '../../rpc/core'
import { OrchestrationError } from '../orchestration-error'

export type RemapTarget = {
  rowKey: string
  agent: TuiAgent
  member: RepoAgentTeam['coordinator']
  selection: TeamSessionRemapSelection
}

const NO_EFFECTS = { effectsApplied: false } as const

export function refuse(
  message: string,
  code = 'invalid_argument',
  data?: Record<string, unknown>
): never {
  throw new OrchestrationError(code, message, { ...NO_EFFECTS, ...data })
}

function validateEffortShape(target: RemapTarget): void {
  const { member, selection, rowKey } = target
  if (selection.effort !== undefined) {
    return
  }
  if (member.effort !== undefined) {
    if (selection.clearedEffort !== true) {
      refuse(
        `Member ${rowKey} originally used reasoning effort "${member.effort}". Choose an effort or explicitly clear it.`
      )
    }
    return
  }
  if (selection.clearedEffort === true) {
    refuse(`Member ${rowKey} has no original reasoning effort to clear.`)
  }
}

function applyMemberSelection<T extends RepoAgentTeam['coordinator']>(
  member: T,
  target: RemapTarget | undefined
): T {
  if (!member.model || !target) {
    return member
  }
  const { selection } = target
  if (member.model === selection.model && member.effort === selection.effort) {
    return member
  }
  const next = { ...member, model: selection.model }
  if (selection.effort !== undefined) {
    next.effort = selection.effort
  } else if (member.effort !== undefined) {
    delete next.effort
  }
  return next
}

/** Roles and selections are matched by stable row keys; non-model members are never touched. */
export function applyTeamRemapSelections(
  team: RepoAgentTeam,
  selections: Readonly<Record<string, TeamSessionRemapSelection>>
): { team: RepoAgentTeam; targets: RemapTarget[] } {
  const targets: RemapTarget[] = []
  const modelKeys = new Set<string>()
  if (team.coordinator.model) {
    modelKeys.add('coordinator')
    const selection = selections.coordinator
    if (!selection) {
      refuse('Choose a model for the coordinator before remapping.')
    }
    targets.push({
      rowKey: 'coordinator',
      agent: team.coordinator.agent,
      member: team.coordinator,
      selection
    })
  }
  team.workers.forEach((worker, index) => {
    if (!worker.model) {
      return
    }
    const rowKey = `worker:${index}`
    modelKeys.add(rowKey)
    const selection = selections[rowKey]
    if (!selection) {
      refuse(`Choose a model for worker ${index} before remapping.`)
    }
    targets.push({
      rowKey,
      agent: worker.agent,
      member: worker,
      selection
    })
  })
  for (const rowKey of Object.keys(selections)) {
    if (!modelKeys.has(rowKey)) {
      refuse(`This team has no model-bound member "${rowKey}".`)
    }
  }
  for (const target of targets) {
    validateEffortShape(target)
  }
  const targetByKey = new Map(targets.map((target) => [target.rowKey, target] as const))
  const coordinator = applyMemberSelection(team.coordinator, targetByKey.get('coordinator'))
  const workers = team.workers.map((worker, index) =>
    applyMemberSelection(worker, targetByKey.get(`worker:${index}`))
  )
  if (
    coordinator === team.coordinator &&
    workers.every((worker, index) => worker === team.workers[index])
  ) {
    return { team, targets }
  }
  return { team: { coordinator, workers }, targets }
}

function isCatalogResult(value: object): value is AgentSessionModelCatalogResult {
  if (!('origin' in value)) {
    return false
  }
  if (value.origin === 'unknown') {
    return true
  }
  return (
    (value.origin === 'probe' || value.origin === 'live-session') &&
    'models' in value &&
    Array.isArray(value.models)
  )
}

function parseCatalogResult(value: unknown): AgentSessionModelCatalogResult {
  if (typeof value !== 'object' || value === null) {
    refuse(
      'Orca could not read the model catalog for this execution host.',
      'capability_unsupported'
    )
  }
  if (!isCatalogResult(value)) {
    refuse(
      'Orca received an invalid model catalog from the execution host.',
      'capability_unsupported'
    )
  }
  return value
}

async function readCatalogOnExecutionHost(
  ctx: RpcContext,
  record: AgentSessionRecord,
  agent: TuiAgent
): Promise<AgentSessionModelCatalogResult> {
  const catalogAgent = optionCatalogAgent(agent)
  const result = await readOnWorkspaceAgentHost(
    ctx.runtime,
    {
      worktreeId: record.location.workspaceId,
      worktreeHostId: record.location.executionHostId
    },
    { method: 'preflight.agentModels', agent: catalogAgent },
    async (host, path) => {
      if (host.kind !== 'local' || getPreflightWslTarget(host.context)) {
        refuse(
          `This session runs on ${record.location.executionHostId}. Remap it from the Orca runtime on its execution host.`,
          'capability_unsupported'
        )
      }
      // A catalog read with an unresolved folder can return the host account's models.
      const workspacePath = await ctx.runtime.resolveStructuredAgentCatalogWorkspacePath(
        `id:${record.location.workspaceId}`
      )
      if (!workspacePath || workspacePath !== path) {
        refuse(
          'Orca could not verify the workspace folder for this model catalog.',
          'resource_server_mismatch'
        )
      }
      const { agents, settings } = await readInstalledAgentsOnHost(ctx.runtime, host, catalogAgent)
      const refusal = installedAgentRefusal(catalogAgent, agents, settings.disabledTuiAgents)
      if (refusal) {
        refuse(refusal.message, refusal.code, refusal.data)
      }
      const catalog = await ctx.runtime.structuredAgentModelCatalog()
      if (!catalog) {
        return { origin: 'unknown' }
      }
      try {
        return await catalog.read({
          agent: catalogAgent,
          workspacePath,
          waitForListing: true,
          progress: false
        })
      } catch {
        refuse(
          `Could not load models for ${agent} on this execution host.`,
          'capability_unsupported'
        )
      }
    }
  )
  return parseCatalogResult(result)
}

function requireCatalogModels(
  result: AgentSessionModelCatalogResult,
  agent: TuiAgent
): readonly AgentSessionModelOption[] {
  if (result.origin === 'unknown') {
    refuse(
      `Orca could not list models for ${agent} on this execution host.`,
      'capability_unsupported'
    )
  }
  if (result.listingInProgress || result.waitExpired) {
    refuse(
      `The model list for ${agent} on this execution host is still loading. Retry in a moment.`,
      'capability_unsupported'
    )
  }
  if (result.unavailable) {
    refuse(
      `Agent ${optionCatalogAgent(agent)} is unavailable on this execution host (${result.unavailable.reason}).`,
      'agent_unconfigured',
      { ...result.unavailable }
    )
  }
  if (result.models.length === 0) {
    refuse(
      `Agent ${agent} has no available models on this execution host.`,
      'capability_unsupported'
    )
  }
  return result.models
}

export async function validateRemapTargets(
  ctx: RpcContext,
  record: AgentSessionRecord,
  targets: readonly RemapTarget[]
): Promise<void> {
  const catalogs = new Map<TuiAgent, readonly AgentSessionModelOption[]>()
  for (const target of targets) {
    const catalogAgent = optionCatalogAgent(target.agent)
    let models = catalogs.get(catalogAgent)
    if (!models) {
      models = requireCatalogModels(
        await readCatalogOnExecutionHost(ctx, record, target.agent),
        target.agent
      )
      catalogs.set(catalogAgent, models)
    }
    const option = models.find(({ id }) => id === target.selection.model)
    if (!option) {
      refuse(
        `Model "${target.selection.model}" is not available for ${target.agent} on this workspace's execution host.`
      )
    }
    if (
      option.effortsKnown === false &&
      (target.selection.effort !== undefined || target.selection.clearedEffort === true)
    ) {
      refuse(
        `The host could not determine reasoning efforts for "${target.selection.model}". Remap cannot assert an effort for this model.`
      )
    }
    if (
      target.selection.effort !== undefined &&
      !structuredModelEfforts(option).some(({ value }) => value === target.selection.effort)
    ) {
      refuse(
        `Reasoning effort "${target.selection.effort}" is not supported by "${target.selection.model}" for ${target.agent}.`
      )
    }
  }
}
