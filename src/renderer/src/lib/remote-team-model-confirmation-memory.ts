import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { RemoteTeamModelPlan, RemoteTeamModelSelection } from './remote-team-model-types'
import {
  clearRemoteTeamModelMemory,
  remoteTeamModelMemoryKey,
  writeRemoteTeamModelMemory
} from './remote-team-model-memory'

export type ConfirmedTeamModelMemory = {
  agent: TuiAgent
  originalModel: string
  originalEffort?: string
  model: string
  effort?: string
}

type PendingTeamMemory = {
  mapping: ConfirmedTeamModelMemory
  signature: string
  conflict: boolean
}

/** Shared keys only remember a choice every matching member agreed on; conflicts clear the key. */
export function rememberTeamModelMapping(
  hostKey: string,
  mappings: readonly ConfirmedTeamModelMemory[]
): void {
  const pending = new Map<string, PendingTeamMemory>()
  for (const mapping of mappings) {
    const memoryKey = remoteTeamModelMemoryKey(hostKey, mapping.agent, mapping.originalModel)
    const signature = JSON.stringify([
      mapping.model,
      mapping.effort ?? null,
      mapping.originalEffort ?? null
    ])
    const existing = pending.get(memoryKey)
    if (!existing) {
      pending.set(memoryKey, { mapping, signature, conflict: false })
    } else if (existing.signature !== signature) {
      existing.conflict = true
    }
  }
  for (const { mapping, conflict } of pending.values()) {
    if (conflict) {
      clearRemoteTeamModelMemory(hostKey, mapping.agent, mapping.originalModel)
      continue
    }
    writeRemoteTeamModelMemory(hostKey, mapping.agent, mapping.originalModel, {
      model: mapping.model,
      ...(mapping.effort !== undefined ? { effort: mapping.effort } : {}),
      ...(mapping.originalEffort !== undefined ? { originalEffort: mapping.originalEffort } : {})
    })
  }
}

/** Records the dialog's confirmed selections for a launch or other immediate apply. */
export function rememberConfirmedTeamModels(
  hostKey: string,
  plan: RemoteTeamModelPlan,
  selections: Readonly<Record<string, RemoteTeamModelSelection>>
): void {
  const mappings: ConfirmedTeamModelMemory[] = []
  for (const row of plan.rows) {
    const selection = selections[row.key]
    if (!selection) {
      continue
    }
    mappings.push({
      agent: row.agent,
      originalModel: row.originalModel,
      ...(row.originalEffort !== undefined ? { originalEffort: row.originalEffort } : {}),
      model: selection.model,
      ...(selection.effort !== undefined ? { effort: selection.effort } : {})
    })
  }
  rememberTeamModelMapping(hostKey, mappings)
}
