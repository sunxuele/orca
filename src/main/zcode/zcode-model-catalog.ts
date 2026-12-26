import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  resolveZcodeV2Paths,
  zcodeBuiltinProviderConfigCandidates
} from './zcode-model-config-files'
import {
  isZhipuAccountProviderEnabled,
  resolveZcodeAccountSession,
  type ZcodeAccountSession
} from './zcode-account-session'
import { readZcodeJsonFile, recordValue, stringList, uniqueInOrder } from './zcode-model-json'
import { parseModelRules, resolveModelConfig, type ZcodeModelRule } from './zcode-model-rules'
import {
  contextWindow,
  orderedModels,
  overlayProviderConfig,
  parseDefaultSelection,
  parseProviderRules,
  parseTemplateRules,
  reasoningLevels,
  resolveProviderOrder,
  type ZcodeProviderConfig,
  type ZcodeProviderRule
} from './zcode-provider-config'

export { zcodeModelConfigFiles } from './zcode-model-config-files'

const MODEL_ID_SEPARATOR = '/'

export type ZcodeModelCatalogEntry = {
  providerId: string
  modelId: string
  providerName?: string
  reasoningLevels: string[]
  defaultReasoningLevel?: string
  contextWindow?: number
  isDefault: boolean
}

export type ZcodeModelCatalog = {
  models: ZcodeModelCatalogEntry[]
  defaultModel?: { providerId: string; modelId: string; thought?: string }
}

type ResolvedProvider = {
  providerId: string
  providerName?: string
  group?: string
  visibility?: string
  enabled: boolean
  models: ZcodeModelCatalogEntry[]
}

async function readBuiltinProviderConfig(input: {
  env: Readonly<Record<string, string | undefined>>
  homePath: string
  command?: string
}): Promise<unknown> {
  for (const path of zcodeBuiltinProviderConfigCandidates(input)) {
    const value = await readZcodeJsonFile(path)
    if (value !== undefined) {
      return value
    }
  }
  return undefined
}

function resolveProvider(input: {
  providerId: string
  builtinRule?: ZcodeProviderRule
  personalRule?: ZcodeProviderRule
  templates: ReadonlyMap<string, ZcodeProviderConfig>
  rules: readonly ZcodeModelRule[]
  accountSession: ZcodeAccountSession
  hasBuiltinModelRules: boolean
}): ResolvedProvider {
  const { providerId, builtinRule, personalRule, templates, rules, accountSession } = input
  const templateId = personalRule?.templateId ?? builtinRule?.templateId ?? undefined
  const template = templateId ? templates.get(templateId) : undefined
  let config: ZcodeProviderConfig = template ? { ...template } : {}
  if (builtinRule) {
    config = overlayProviderConfig(config, builtinRule.config)
  }
  if (personalRule) {
    config = overlayProviderConfig(config, personalRule.config)
  }
  const providerName = personalRule?.providerName ?? builtinRule?.providerName ?? providerId
  const access = recordValue(config.access)
  const accessType = typeof access?.type === 'string' ? access.type : undefined
  const ruleEnabled = personalRule?.enabled ?? builtinRule?.enabled ?? true
  const enabled =
    accessType === 'zhipu-account'
      ? isZhipuAccountProviderEnabled({
          providerId,
          access: access ?? {},
          session: accountSession
        })
      : ruleEnabled !== false
  const api = recordValue(config.api)
  const models: ZcodeModelCatalogEntry[] = []
  for (const modelId of orderedModels(
    stringList(config.builtinModelIds),
    stringList(config.personalModelIds),
    stringList(config.modelOrder)
  )) {
    const modelConfig = resolveModelConfig({
      providerId,
      ...(templateId ? { templateId } : {}),
      modelId,
      ...(api ? { api } : {}),
      rules
    })
    const modelEnabled = input.hasBuiltinModelRules
      ? modelConfig.enabled === true
      : modelConfig.enabled !== false
    if (!modelEnabled) {
      continue
    }
    const levels = reasoningLevels(modelConfig)
    const defaultLevel = levels.at(-1)
    const window = contextWindow(modelConfig)
    models.push({
      providerId,
      modelId,
      ...(providerName ? { providerName } : {}),
      reasoningLevels: levels,
      ...(defaultLevel ? { defaultReasoningLevel: defaultLevel } : {}),
      ...(window !== undefined ? { contextWindow: window } : {}),
      isDefault: false
    })
  }
  return {
    providerId,
    ...(providerName ? { providerName } : {}),
    ...(typeof config.group === 'string' ? { group: config.group } : {}),
    ...(typeof config.visibility === 'string' ? { visibility: config.visibility } : {}),
    enabled,
    models
  }
}

function selectDefaultModel(
  visibleProviders: readonly ResolvedProvider[],
  defaultSelection: ReturnType<typeof parseDefaultSelection>
): { defaultModel: ZcodeModelCatalog['defaultModel']; defaultEntry?: ZcodeModelCatalogEntry } {
  const findModel = (providerId: string, modelId: string) =>
    visibleProviders
      .find((provider) => provider.providerId === providerId)
      ?.models.find((model) => model.modelId === modelId)
  if (defaultSelection) {
    const selected = findModel(defaultSelection.providerId, defaultSelection.modelId)
    if (selected) {
      const thought =
        defaultSelection.reasoningLevel &&
        selected.reasoningLevels.includes(defaultSelection.reasoningLevel)
          ? defaultSelection.reasoningLevel
          : selected.defaultReasoningLevel
      return {
        defaultEntry: selected,
        defaultModel: {
          providerId: selected.providerId,
          modelId: selected.modelId,
          ...(thought ? { thought } : {})
        }
      }
    }
  }
  const firstModel = visibleProviders[0]?.models[0]
  return {
    ...(firstModel ? { defaultEntry: firstModel } : {}),
    defaultModel: firstModel
      ? {
          providerId: firstModel.providerId,
          modelId: firstModel.modelId,
          ...(firstModel.defaultReasoningLevel ? { thought: firstModel.defaultReasoningLevel } : {})
        }
      : undefined
  }
}

/** 读取 ZCode 内置发行包与用户 v2 覆盖配置，复刻其 provider 注册表的可用模型清单。 */
export async function readZcodeModelCatalog(input: {
  env: Readonly<Record<string, string | undefined>>
  homePath: string
  command?: string
}): Promise<ZcodeModelCatalog> {
  const { personalConfigPath, credentialsPath, settingPath } = resolveZcodeV2Paths(input)
  const [personalRaw, credentialsRaw, settingRaw, builtinRaw] = await Promise.all([
    readZcodeJsonFile(personalConfigPath),
    readZcodeJsonFile(credentialsPath),
    readZcodeJsonFile(settingPath),
    readBuiltinProviderConfig(input)
  ])
  const credentials = recordValue(credentialsRaw)
  const credentialKeys = new Set(credentials ? Object.keys(credentials) : [])
  const accountSession = resolveZcodeAccountSession({
    credentialKeys,
    setting: settingRaw
  })
  const builtinRoot = recordValue(recordValue(builtinRaw)?.config)
  const builtinProviderConfig = recordValue(builtinRoot?.providerConfigRules)
  const builtinRules = parseProviderRules(builtinProviderConfig?.providerRules)
  const templates = parseTemplateRules(builtinProviderConfig?.templateRules)
  const builtinModelRules = parseModelRules(recordValue(builtinRoot?.modelConfigRules), false)
  const personalRoot = recordValue(recordValue(personalRaw)?.config)
  const personalProviderConfig = recordValue(personalRoot?.providerConfigRules)
  const personalRules = parseProviderRules(personalProviderConfig?.providerRules)
  const personalModelRules = parseModelRules(recordValue(personalRoot?.modelConfigRules), true)
  const rules = [...builtinModelRules, ...personalModelRules]
  const providerIds = uniqueInOrder([...builtinRules.keys(), ...personalRules.keys()])
  const providerGroups = new Map<string, string | undefined>()
  const resolved = new Map<string, ResolvedProvider>()
  for (const providerId of providerIds) {
    const builtinRule = builtinRules.get(providerId)
    const personalRule = personalRules.get(providerId)
    const provider = resolveProvider({
      providerId,
      ...(builtinRule ? { builtinRule } : {}),
      ...(personalRule ? { personalRule } : {}),
      templates,
      rules,
      accountSession,
      hasBuiltinModelRules: builtinModelRules.length > 0
    })
    providerGroups.set(providerId, provider.group)
    resolved.set(providerId, provider)
  }
  const visibleProviders = resolveProviderOrder(
    providerIds,
    providerGroups,
    new Set(builtinRules.keys()),
    stringList(personalRoot?.providerOrder)
  )
    .map((providerId) => resolved.get(providerId))
    .filter(
      (provider): provider is ResolvedProvider =>
        provider !== undefined &&
        provider.enabled &&
        provider.visibility !== 'hidden' &&
        provider.models.length > 0
    )
  const defaultSelection = parseDefaultSelection(personalRoot?.defaultModelSelection)
  const { defaultModel, defaultEntry } = selectDefaultModel(visibleProviders, defaultSelection)
  if (defaultEntry) {
    defaultEntry.isDefault = true
  }
  return {
    models: visibleProviders.flatMap((provider) => provider.models),
    ...(defaultModel ? { defaultModel } : {})
  }
}

export function zcodeModelOptionId(providerId: string, modelId: string): string {
  return `${providerId}${MODEL_ID_SEPARATOR}${modelId}`
}

/** 把 ZCode 目录转成 Orca 的模型列表选项；模型 id 与 ZCode 自身 ListModels 的 provider/model 格式一致。 */
export function zcodeAgentModelOptions(catalog: ZcodeModelCatalog): AgentSessionModelOption[] {
  const idCounts = new Map<string, number>()
  for (const model of catalog.models) {
    idCounts.set(model.modelId, (idCounts.get(model.modelId) ?? 0) + 1)
  }
  return catalog.models.map((model) => {
    const providerName = model.providerName
    const duplicate = (idCounts.get(model.modelId) ?? 0) > 1 && providerName !== undefined
    return {
      id: zcodeModelOptionId(model.providerId, model.modelId),
      label: duplicate ? `${model.modelId} (${providerName})` : model.modelId,
      ...(providerName ? { description: providerName } : {}),
      isDefault: model.isDefault,
      ...(model.defaultReasoningLevel ? { defaultEffort: model.defaultReasoningLevel } : {}),
      efforts: model.reasoningLevels.map((level) => ({ value: level, label: level }))
    }
  })
}
