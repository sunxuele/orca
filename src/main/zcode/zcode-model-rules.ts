import { isRecord, recordValue, stringValue, type JsonRecord } from './zcode-model-json'

export type ZcodeModelRule = {
  type:
    | 'model'
    | 'model-api'
    | 'provider-site'
    | 'template-model'
    | 'provider-model'
    | 'manual-provider-model'
  providerId?: string
  templateId?: string
  modelId?: string
  modelMatch?: string
  apiTypeMatch?: string
  baseUrlMatch?: string
  config: JsonRecord
}

function overlayRecord(base: JsonRecord, overlay: JsonRecord): JsonRecord {
  const result: JsonRecord = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    if (value === undefined) {
      continue
    }
    const current = result[key]
    result[key] = isRecord(value) && isRecord(current) ? overlayRecord(current, value) : value
  }
  return result
}

export function parseModelRules(
  config: JsonRecord | undefined,
  personal: boolean
): ZcodeModelRule[] {
  const rules: ZcodeModelRule[] = []
  const root = recordValue(config)
  if (!root) {
    return rules
  }
  const push = (type: ZcodeModelRule['type'], value: unknown): void => {
    if (!isRecord(value)) {
      return
    }
    const rule: ZcodeModelRule = { type, config: recordValue(value.config) ?? {} }
    if (typeof value.providerId === 'string') {
      rule.providerId = value.providerId
    }
    if (typeof value.templateId === 'string') {
      rule.templateId = value.templateId
    }
    if (typeof value.modelId === 'string') {
      rule.modelId = value.modelId
    }
    if (typeof value.modelMatch === 'string') {
      rule.modelMatch = value.modelMatch
    }
    if (typeof value.apiTypeMatch === 'string') {
      rule.apiTypeMatch = value.apiTypeMatch
    }
    if (typeof value.baseUrlMatch === 'string') {
      rule.baseUrlMatch = value.baseUrlMatch
    }
    const exact = type === 'provider-model' || type === 'manual-provider-model'
    if (exact && (!rule.providerId || !rule.modelId)) {
      return
    }
    if (type === 'template-model' && (!rule.templateId || !rule.modelId)) {
      return
    }
    if (
      (type === 'model' || type === 'model-api' || type === 'provider-site') &&
      !rule.modelMatch
    ) {
      return
    }
    rules.push(rule)
  }
  if (personal) {
    for (const entry of Array.isArray(root.providerModelRules) ? root.providerModelRules : []) {
      push('provider-model', entry)
    }
    for (const entry of Array.isArray(root.manualProviderModelRules)
      ? root.manualProviderModelRules
      : []) {
      push('manual-provider-model', entry)
    }
    return rules
  }
  for (const entry of Array.isArray(root.modelRules) ? root.modelRules : []) {
    push('model', entry)
  }
  for (const entry of Array.isArray(root.modelApiRules) ? root.modelApiRules : []) {
    push('model-api', entry)
  }
  for (const entry of Array.isArray(root.providerSiteRules) ? root.providerSiteRules : []) {
    push('provider-site', entry)
  }
  for (const entry of Array.isArray(root.templateModelRules) ? root.templateModelRules : []) {
    push('template-model', entry)
  }
  for (const entry of Array.isArray(root.builtinProviderModelRules)
    ? root.builtinProviderModelRules
    : []) {
    push('provider-model', entry)
  }
  return rules
}

function regexMatches(pattern: string, value: string): boolean {
  try {
    return new RegExp(`^(?:${pattern})$`, 'i').test(value)
  } catch {
    return false
  }
}

function normalizeBaseUrl(value: unknown): string | undefined {
  const text = stringValue(value)
  if (!text) {
    return undefined
  }
  try {
    const url = new URL(text)
    const tail = `${url.search}${url.hash}`
    const href = url.toString()
    const withoutTail = tail.length === 0 ? href : href.slice(0, -tail.length)
    return `${withoutTail.replace(/\/+$/u, '')}${tail}`
  } catch {
    return text
  }
}

function applyModelRule(input: {
  base: JsonRecord
  rule: ZcodeModelRule
  providerId: string
  templateId: string | undefined
  modelId: string
  api: JsonRecord | undefined
  normalizedBaseUrl: string | undefined
}): JsonRecord {
  const { base, rule, providerId, templateId, modelId, api, normalizedBaseUrl } = input
  if (rule.type === 'provider-model' || rule.type === 'manual-provider-model') {
    if (rule.providerId !== providerId || rule.modelId !== modelId) {
      return base
    }
    return overlayRecord(base, rule.config)
  }
  if (rule.type === 'template-model') {
    if (!templateId || rule.templateId !== templateId || rule.modelId !== modelId) {
      return base
    }
    return overlayRecord(base, rule.config)
  }
  if (!rule.modelMatch || !regexMatches(rule.modelMatch, modelId)) {
    return base
  }
  if (
    (rule.type === 'model-api' || rule.type === 'provider-site') &&
    rule.apiTypeMatch !== undefined &&
    (typeof api?.type !== 'string' || !regexMatches(rule.apiTypeMatch, api.type))
  ) {
    return base
  }
  if (rule.type === 'provider-site') {
    if (
      normalizedBaseUrl === undefined ||
      rule.baseUrlMatch === undefined ||
      !regexMatches(rule.baseUrlMatch, normalizedBaseUrl)
    ) {
      return base
    }
  }
  return overlayRecord(base, rule.config)
}

export function resolveModelConfig(input: {
  providerId: string
  templateId?: string
  modelId: string
  api?: JsonRecord
  rules: readonly ZcodeModelRule[]
}): JsonRecord {
  const normalizedBaseUrl = normalizeBaseUrl(input.api?.baseUrl)
  let config: JsonRecord = {}
  for (const rule of input.rules) {
    config = applyModelRule({
      base: config,
      rule,
      providerId: input.providerId,
      templateId: input.templateId,
      modelId: input.modelId,
      api: input.api,
      normalizedBaseUrl
    })
  }
  return config
}
