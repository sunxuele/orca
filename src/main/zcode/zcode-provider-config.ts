import {
  isRecord,
  recordValue,
  stringList,
  stringValue,
  uniqueInOrder,
  type JsonRecord
} from './zcode-model-json'

export type ZcodeProviderConfig = JsonRecord

export type ZcodeProviderRule = {
  providerId: string
  templateId?: string | null
  providerName?: string | null
  enabled?: boolean
  config: ZcodeProviderConfig
}

export function parseProviderConfig(value: unknown): ZcodeProviderConfig {
  if (!isRecord(value)) {
    return {}
  }
  const config: ZcodeProviderConfig = { ...value }
  if (value.access !== undefined) {
    config.access = isRecord(value.access) ? { ...value.access } : undefined
  }
  if (value.api !== undefined) {
    config.api = isRecord(value.api) ? { ...value.api } : undefined
  }
  if (Array.isArray(value.builtinModelIds)) {
    config.builtinModelIds = stringList(value.builtinModelIds)
  }
  if (Array.isArray(value.personalModelIds)) {
    config.personalModelIds = stringList(value.personalModelIds)
  }
  if (Array.isArray(value.modelOrder)) {
    config.modelOrder = stringList(value.modelOrder)
  }
  return config
}

export function overlayProviderConfig(
  base: ZcodeProviderConfig,
  overlay: ZcodeProviderConfig
): ZcodeProviderConfig {
  const result: JsonRecord = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    if (value === undefined) {
      continue
    }
    if (key === 'access' || key === 'api') {
      const next = isRecord(value) ? value : undefined
      const current = recordValue(base[key])
      result[key] = next && current && current.type === next.type ? { ...current, ...next } : next
      continue
    }
    result[key] = value
  }
  return result
}

export function parseProviderRules(value: unknown): Map<string, ZcodeProviderRule> {
  const rules = new Map<string, ZcodeProviderRule>()
  if (!Array.isArray(value)) {
    return rules
  }
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue
    }
    const providerId = stringValue(entry.providerId)
    if (!providerId) {
      continue
    }
    rules.set(providerId, {
      providerId,
      templateId:
        typeof entry.templateId === 'string'
          ? entry.templateId
          : entry.templateId === null
            ? null
            : undefined,
      providerName:
        typeof entry.providerName === 'string'
          ? entry.providerName
          : entry.providerName === null
            ? null
            : undefined,
      enabled: typeof entry.enabled === 'boolean' ? entry.enabled : undefined,
      config: parseProviderConfig(entry.config)
    })
  }
  return rules
}

export function parseTemplateRules(value: unknown): Map<string, ZcodeProviderConfig> {
  const templates = new Map<string, ZcodeProviderConfig>()
  if (!Array.isArray(value)) {
    return templates
  }
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue
    }
    const templateId = stringValue(entry.templateId)
    if (templateId) {
      templates.set(templateId, parseProviderConfig(entry.config))
    }
  }
  return templates
}

export function orderedModels(
  builtinModelIds: readonly string[],
  personalModelIds: readonly string[],
  modelOrder: readonly string[]
): string[] {
  const builtin = uniqueInOrder(builtinModelIds)
  const builtinSet = new Set(builtin)
  const personal = uniqueInOrder(personalModelIds).filter((id) => !builtinSet.has(id))
  const available = new Set([...builtin, ...personal])
  const order = uniqueInOrder(modelOrder).filter((id) => available.has(id))
  const ordered = new Set(order)
  return [
    ...builtin.filter((id) => !ordered.has(id)),
    ...order,
    ...personal.filter((id) => !ordered.has(id))
  ]
}

export function resolveProviderOrder(
  providerIds: readonly string[],
  groups: ReadonlyMap<string, string | undefined>,
  builtinIds: ReadonlySet<string>,
  personalOrder: readonly string[]
): string[] {
  const family = providerIds.filter((id) => {
    const group = groups.get(id)
    return group === 'zai-family' || group === 'bigmodel-family'
  })
  const familySet = new Set(family)
  const builtinRest = providerIds.filter((id) => builtinIds.has(id) && !familySet.has(id))
  const personalOnly = providerIds.filter((id) => !builtinIds.has(id) && !familySet.has(id))
  const restIds = new Set([...builtinRest, ...personalOnly])
  const ordered = uniqueInOrder(personalOrder).filter((id) => restIds.has(id))
  const orderedSet = new Set(ordered)
  return [
    ...family,
    ...builtinRest.filter((id) => !orderedSet.has(id)),
    ...ordered,
    ...personalOnly.filter((id) => !orderedSet.has(id))
  ]
}

export function reasoningLevels(config: JsonRecord): string[] {
  const optionSpecs = recordValue(config.optionSpecs)
  const reasoning = recordValue(optionSpecs?.reasoningLevel)
  return stringList(reasoning?.values)
}

export function contextWindow(config: JsonRecord): number | undefined {
  const properties = recordValue(config.properties)
  const value = properties?.contextWindow
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function parseDefaultSelection(value: unknown): {
  providerId: string
  modelId: string
  reasoningLevel?: string
} | null {
  if (!isRecord(value)) {
    return null
  }
  const providerId = stringValue(value.providerId)
  const modelId = stringValue(value.modelId)
  if (!providerId || !modelId) {
    return null
  }
  const options = recordValue(value.options)
  const reasoningLevel = stringValue(options?.reasoningLevel)
  return { providerId, modelId, ...(reasoningLevel ? { reasoningLevel } : {}) }
}
