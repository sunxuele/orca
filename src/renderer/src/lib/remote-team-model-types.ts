import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionOptionChoice } from '../../../shared/agent-session/agent-session-wire'

type TeamMember = {
  agent: TuiAgent
  responsibility: string
  model?: string
  effort?: string
}

export type RemoteTeamModelRole =
  | { kind: 'coordinator' }
  | { kind: 'worker'; index: number; id: string }

export type RemoteTeamModelCatalogOption = {
  id: string
  label: string
  description?: string
  provider?: string
  effortChoices: readonly AgentSessionOptionChoice[]
}

export type RemoteTeamModelMatchKind = 'remembered' | 'exact' | 'same-name' | 'ambiguous' | 'none'

export type RemoteTeamModelPlanRow = {
  key: string
  role: RemoteTeamModelRole
  agent: TuiAgent
  agentLabel: string
  responsibility: string
  originalModel: string
  originalEffort?: string
  originalProvider?: string
  match: RemoteTeamModelMatchKind
  initialModel?: string
  initialEffort?: string
  initialEffortChosen: boolean
  options: readonly RemoteTeamModelCatalogOption[]
}

export type RemoteTeamModelPlan = {
  hostName: string
  rows: readonly RemoteTeamModelPlanRow[]
  needsConfirmation: boolean
  invalidMemoryRowKeys: readonly string[]
}

export type RemoteTeamModelPlanMember = {
  role: RemoteTeamModelRole
  member: TeamMember
  agentLabel: string
}

export type RemoteTeamModelDraftChoice = {
  modelId?: string
  effort?: string
  effortChosen: boolean
}

export type RemoteTeamModelSelection = {
  model: string
  effort?: string
  /** Required to drop an original effort by explicitly choosing the model default. */
  clearedEffort?: true
}

export type RemoteTeamModelErrorCode =
  | 'catalog_unavailable'
  | 'no_available_models'
  | 'missing_selection'

export class RemoteTeamModelError extends Error {
  readonly code: RemoteTeamModelErrorCode

  constructor(code: RemoteTeamModelErrorCode, message: string, options?: { cause?: unknown }) {
    super(message)
    this.name = 'RemoteTeamModelError'
    this.code = code
    if (options?.cause !== undefined) {
      this.cause = options.cause
    }
  }
}

export function remoteTeamModelRowKey(role: RemoteTeamModelRole): string {
  return role.kind === 'coordinator' ? 'coordinator' : `worker:${role.index}`
}

export function parseDshModelId(id: string): { provider: string; model: string } | null {
  if (!id.startsWith('[')) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(id)
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      parsed[0].trim().length > 0 &&
      parsed[1].trim().length > 0
    ) {
      return { provider: parsed[0], model: parsed[1] }
    }
  } catch {
    return null
  }
  return null
}

/** Provider name for cross-provider warnings; undefined when the id carries no provider. */
export function remoteTeamModelProvider(id: string): string | undefined {
  const tuple = parseDshModelId(id)
  if (tuple) {
    return tuple.provider
  }
  const slash = id.indexOf('/')
  return slash > 0 && slash < id.length - 1 ? id.slice(0, slash) : undefined
}
