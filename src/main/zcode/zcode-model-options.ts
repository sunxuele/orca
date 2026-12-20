import type { SessionConfigOption } from '../acp/generated/acp-protocol.generated'
import { isRecord } from './structured/zcode-protocol-core'
import {
  zcodeModelOptionId,
  type ZcodeModelCatalog,
  type ZcodeModelCatalogEntry
} from './zcode-model-catalog'

export type ZcodeSessionModelConfig = {
  providerId: string
  modelId: string
  thought?: string
  thoughtLevels: string[]
}

/** ZCode snapshot（顶层 config）与 state.updated 补丁里的模型配置。 */
export function readZcodeSessionModelConfig(state: unknown): ZcodeSessionModelConfig | null {
  if (!isRecord(state)) {
    return null
  }
  const control = isRecord(state.control) ? state.control : undefined
  const config = isRecord(state.config)
    ? state.config
    : isRecord(control?.config)
      ? control.config
      : undefined
  if (!config) {
    return null
  }
  const selection = isRecord(config.modelSelection) ? config.modelSelection : undefined
  const options = isRecord(selection?.options) ? selection.options : undefined
  const providerId =
    (typeof selection?.providerId === 'string' && selection.providerId.trim()) ||
    (typeof config.provider === 'string' && config.provider.trim()) ||
    undefined
  const modelId =
    (typeof selection?.modelId === 'string' && selection.modelId.trim()) ||
    (typeof config.model === 'string' && config.model.trim()) ||
    undefined
  if (!providerId || !modelId) {
    return null
  }
  const reasoningLevel =
    typeof options?.reasoningLevel === 'string' && options.reasoningLevel.trim()
      ? options.reasoningLevel.trim()
      : undefined
  const thought =
    (typeof config.thought === 'string' && config.thought.trim()
      ? config.thought.trim()
      : undefined) ?? reasoningLevel
  const thoughtLevels = Array.isArray(config.thoughtLevels)
    ? config.thoughtLevels.filter(
        (level): level is string => typeof level === 'string' && level.trim().length > 0
      )
    : []
  return {
    providerId,
    modelId,
    ...(thought ? { thought } : {}),
    thoughtLevels
  }
}

/** 新会话在首帧到达前没有模型配置，用目录默认值；与 ZCode 的 registry fallback 一致。 */
export function effectiveZcodeModelConfig(
  catalog: ZcodeModelCatalog,
  state: unknown
): ZcodeSessionModelConfig | null {
  const observed = readZcodeSessionModelConfig(state)
  if (observed) {
    return observed
  }
  const fallback = catalog.defaultModel
  if (!fallback) {
    return null
  }
  const entry = catalog.models.find(
    (model) => model.providerId === fallback.providerId && model.modelId === fallback.modelId
  )
  const thought = fallback.thought ?? entry?.defaultReasoningLevel
  return {
    providerId: fallback.providerId,
    modelId: fallback.modelId,
    ...(thought ? { thought } : {}),
    thoughtLevels: entry?.reasoningLevels ?? []
  }
}

function modelLabel(
  catalog: ZcodeModelCatalog,
  entry: Pick<ZcodeModelCatalogEntry, 'providerId' | 'modelId' | 'providerName'>
): string {
  const duplicate =
    catalog.models.filter((model) => model.modelId === entry.modelId).length > 1 &&
    entry.providerName !== undefined
  return duplicate ? `${entry.modelId} (${entry.providerName})` : entry.modelId
}

function modelChoice(
  catalog: ZcodeModelCatalog,
  entry: Pick<ZcodeModelCatalogEntry, 'providerId' | 'modelId' | 'providerName'>
): { value: string; name: string; description?: string } {
  return {
    value: zcodeModelOptionId(entry.providerId, entry.modelId),
    name: modelLabel(catalog, entry),
    ...(entry.providerName && entry.providerName !== entry.modelId
      ? { description: entry.providerName }
      : {})
  }
}

function thoughtFor(
  thoughtLevels: readonly string[],
  requested: string | undefined,
  current: string | undefined,
  entry: ZcodeModelCatalogEntry | undefined
): string | undefined {
  if (requested && (thoughtLevels.length === 0 || thoughtLevels.includes(requested))) {
    return requested
  }
  if (thoughtLevels.length > 0) {
    if (current && thoughtLevels.includes(current)) {
      return current
    }
    return entry?.defaultReasoningLevel && thoughtLevels.includes(entry.defaultReasoningLevel)
      ? entry.defaultReasoningLevel
      : thoughtLevels.at(-1)
  }
  return requested ?? current
}

/** 会话的模型与推理档位配置项；Orca 通过它们展示模型列表并下发切换。 */
export function buildZcodeConfigOptions(input: {
  catalog: ZcodeModelCatalog
  state: unknown
  override?: {
    providerId: string
    modelId: string
    thought?: string
    thoughtLevels?: readonly string[]
  }
}): SessionConfigOption[] {
  const { catalog, override } = input
  const observed = effectiveZcodeModelConfig(catalog, input.state)
  const providerId = override?.providerId ?? observed?.providerId
  const modelId = override?.modelId ?? observed?.modelId
  if (!providerId || !modelId) {
    return []
  }
  const entry = catalog.models.find(
    (model) => model.providerId === providerId && model.modelId === modelId
  )
  const thoughtLevels =
    override?.thoughtLevels !== undefined
      ? [...override.thoughtLevels]
      : observed?.thoughtLevels.length
        ? observed.thoughtLevels
        : (entry?.reasoningLevels ?? [])
  const thought = thoughtFor(thoughtLevels, override?.thought, observed?.thought, entry)
  const modelOptions = catalog.models.map((model) => modelChoice(catalog, model))
  const currentValue = zcodeModelOptionId(providerId, modelId)
  if (!modelOptions.some((choice) => choice.value === currentValue)) {
    modelOptions.push(
      modelChoice(catalog, {
        providerId,
        modelId,
        ...(entry?.providerName ? { providerName: entry.providerName } : {})
      })
    )
  }
  const configOptions: SessionConfigOption[] = [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue,
      options: modelOptions
    }
  ]
  if (thoughtLevels.length > 0) {
    configOptions.push({
      id: 'effort',
      name: 'Reasoning effort',
      category: 'thought_level',
      type: 'select',
      currentValue: thought && thoughtLevels.includes(thought) ? thought : thoughtLevels.at(-1)!,
      options: thoughtLevels.map((level) => ({ value: level, name: level }))
    })
  }
  return configOptions
}

/** 解析 Orca/ZCode 的 `provider/model` 模型 id；未知纯 model id 归到当前 provider。 */
export function resolveZcodeModelSelection(
  value: string,
  catalog: ZcodeModelCatalog,
  current?: { providerId: string; modelId: string }
): { providerId: string; modelId: string } | null {
  const exact = catalog.models.find(
    (model) => zcodeModelOptionId(model.providerId, model.modelId) === value
  )
  if (exact) {
    return { providerId: exact.providerId, modelId: exact.modelId }
  }
  const providerIds = [...new Set(catalog.models.map((model) => model.providerId))].sort(
    (left, right) => right.length - left.length
  )
  for (const providerId of providerIds) {
    const prefix = `${providerId}/`
    if (value.startsWith(prefix) && value.length > prefix.length) {
      return { providerId, modelId: value.slice(prefix.length) }
    }
  }
  const slash = value.indexOf('/')
  if (slash > 0 && slash < value.length - 1) {
    return { providerId: value.slice(0, slash), modelId: value.slice(slash + 1) }
  }
  const matches = catalog.models.filter((model) => model.modelId === value)
  const match =
    matches.find(
      (model) =>
        current && model.providerId === current.providerId && model.modelId === current.modelId
    ) ?? (matches.length === 1 ? matches[0] : undefined)
  if (match) {
    return { providerId: match.providerId, modelId: match.modelId }
  }
  return current ? { providerId: current.providerId, modelId: value } : null
}

export function zcodeThoughtForModel(input: {
  catalog: ZcodeModelCatalog
  providerId: string
  modelId: string
  requested?: string
  current?: string
  thoughtLevels?: readonly string[]
}): string | undefined {
  const entry = input.catalog.models.find(
    (model) => model.providerId === input.providerId && model.modelId === input.modelId
  )
  const levels = input.thoughtLevels?.length ? input.thoughtLevels : (entry?.reasoningLevels ?? [])
  return thoughtFor(levels, input.requested, input.current, entry)
}
