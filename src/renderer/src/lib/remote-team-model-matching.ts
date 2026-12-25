import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionOptionChoice } from '../../../shared/agent-session/agent-session-wire'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  parseDshModelId,
  remoteTeamModelProvider,
  remoteTeamModelRowKey,
  type RemoteTeamModelCatalogOption,
  type RemoteTeamModelPlan,
  type RemoteTeamModelPlanMember,
  type RemoteTeamModelPlanRow
} from './remote-team-model-types'
import type { RemoteTeamModelMemoryEntry } from './remote-team-model-memory'

function modelNamesOfId(id: string): string[] {
  const tuple = parseDshModelId(id)
  if (tuple) {
    return [tuple.model]
  }
  const slash = id.indexOf('/')
  return slash > 0 && slash < id.length - 1 ? [id, id.slice(slash + 1)] : [id]
}

function stripProviderSuffix(label: string): string {
  return label.replace(/\s+\([^()]+\)\s*$/, '').trim()
}

function normalizedNames(values: readonly (string | undefined)[]): Set<string> {
  return new Set(
    values
      .filter((value): value is string => value !== undefined && value.trim().length > 0)
      .map((value) => value.trim().toLowerCase())
  )
}

function optionMatchesOriginalName(
  option: RemoteTeamModelCatalogOption,
  originalModel: string
): boolean {
  const originalNames = normalizedNames(modelNamesOfId(originalModel))
  const optionNames = normalizedNames([
    ...modelNamesOfId(option.id),
    option.label,
    stripProviderSuffix(option.label)
  ])
  for (const name of optionNames) {
    if (originalNames.has(name)) {
      return true
    }
  }
  return false
}

function effortChoicesOf(option: AgentSessionModelOption): AgentSessionOptionChoice[] {
  const seen = new Set<string>()
  const choices: AgentSessionOptionChoice[] = []
  for (const choice of [...option.efforts, ...(option.chatEfforts ?? [])]) {
    if (!choice.value.trim() || seen.has(choice.value)) {
      continue
    }
    seen.add(choice.value)
    choices.push({
      value: choice.value,
      label: choice.label || choice.value,
      ...(choice.description ? { description: choice.description } : {})
    })
  }
  return choices
}

function catalogOptionOf(option: AgentSessionModelOption): RemoteTeamModelCatalogOption {
  const provider = remoteTeamModelProvider(option.id)
  return {
    id: option.id,
    label: option.label || option.id,
    ...(option.description ? { description: option.description } : {}),
    ...(provider ? { provider } : {}),
    effortChoices: effortChoicesOf(option)
  }
}

export function optionSupportsEffort(
  option: RemoteTeamModelCatalogOption,
  effort: string | undefined
): boolean {
  return effort === undefined || option.effortChoices.some((choice) => choice.value === effort)
}

function rememberedSelectionValid(
  option: RemoteTeamModelCatalogOption | undefined,
  entry: RemoteTeamModelMemoryEntry,
  originalEffort: string | undefined
): option is RemoteTeamModelCatalogOption {
  if (!option || entry.originalEffort !== (originalEffort ?? null)) {
    return false
  }
  if (originalEffort === undefined) {
    return entry.effort === null
  }
  if (entry.effort === null) {
    return entry.clearedEffort === true
  }
  return optionSupportsEffort(option, entry.effort)
}

/** Builds either an automatic resolution or the choices shown by the confirmation dialog. */
export function buildRemoteTeamModelPlan(args: {
  hostName: string
  members: readonly RemoteTeamModelPlanMember[]
  catalogs: ReadonlyMap<TuiAgent, readonly AgentSessionModelOption[]>
  remembered: ReadonlyMap<string, RemoteTeamModelMemoryEntry | null>
  force?: boolean
}): RemoteTeamModelPlan {
  const rows: RemoteTeamModelPlanRow[] = []
  const invalidMemoryRowKeys: string[] = []

  for (const { role, member, agentLabel } of args.members) {
    if (!member.model) {
      continue
    }
    const key = remoteTeamModelRowKey(role)
    const originalModel = member.model
    const originalEffort = member.effort
    const options = (args.catalogs.get(member.agent) ?? []).map(catalogOptionOf)
    const entry = args.force === true ? null : (args.remembered.get(key) ?? null)
    const originalProvider = remoteTeamModelProvider(originalModel)
    const exact = options.find((option) => option.id === originalModel)

    let match: RemoteTeamModelPlan['rows'][number]['match']
    let initialModel: string | undefined
    let initialEffort: string | undefined
    let initialEffortChosen: boolean

    let rememberedModel: RemoteTeamModelCatalogOption | undefined
    if (entry) {
      const rememberedOption = options.find((option) => option.id === entry.model)
      if (rememberedSelectionValid(rememberedOption, entry, originalEffort)) {
        rememberedModel = rememberedOption
      } else {
        invalidMemoryRowKeys.push(key)
      }
    }
    // The original model available on the host always outranks a saved fallback.
    if (exact === undefined && entry && rememberedModel) {
      match = 'remembered'
      initialModel = rememberedModel.id
      initialEffort = originalEffort === undefined ? undefined : (entry.effort ?? undefined)
      initialEffortChosen = true
    } else {
      const sameName = exact
        ? []
        : options.filter((option) => optionMatchesOriginalName(option, originalModel))
      const candidate = exact ?? (sameName.length === 1 ? sameName[0] : undefined)
      if (exact) {
        match = 'exact'
      } else if (sameName.length === 1) {
        match = 'same-name'
      } else if (sameName.length > 1) {
        match = 'ambiguous'
      } else {
        match = 'none'
      }
      initialModel = candidate?.id
      if (originalEffort === undefined) {
        initialEffort = undefined
        initialEffortChosen = true
      } else if (candidate && optionSupportsEffort(candidate, originalEffort)) {
        initialEffort = originalEffort
        initialEffortChosen = true
      } else {
        initialEffort = undefined
        initialEffortChosen = false
      }
    }

    rows.push({
      key,
      role,
      agent: member.agent,
      agentLabel,
      responsibility: member.responsibility,
      originalModel,
      ...(originalEffort !== undefined ? { originalEffort } : {}),
      ...(originalProvider ? { originalProvider } : {}),
      match,
      ...(initialModel !== undefined ? { initialModel } : {}),
      ...(initialEffort !== undefined ? { initialEffort } : {}),
      initialEffortChosen,
      options
    })
  }

  return {
    hostName: args.hostName,
    rows,
    needsConfirmation:
      args.force === true ||
      rows.some(
        (row) => row.match !== 'remembered' && !(row.match === 'exact' && row.initialEffortChosen)
      ),
    invalidMemoryRowKeys
  }
}
