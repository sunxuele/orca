import type { CommitMessageModel } from '../../../source-control/ai/generation/commit-message-agent-spec'
import type { CatalogModel } from '../catalog-providers/agent-session-option-catalog-types'

const DSH_EFFORT_LEVELS = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'XHigh' },
  { id: 'max', label: 'Max' }
]

/** 从 DSH 的组合配置中提取已配置 Provider 的模型。 */
export function parseDshModelList(stdout: string): CommitMessageModel[] {
  const lines = stdout.split(/\r?\n/)
  const models: CommitMessageModel[] = []
  let providersIndent = -1
  let modelsIndent = -1
  let inModels = false

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const indent = line.length - line.trimStart().length
    if (trimmed === 'providers:') {
      providersIndent = indent
      inModels = false
      continue
    }
    if (providersIndent < 0) {
      continue
    }
    if (indent <= providersIndent) {
      providersIndent = -1
      inModels = false
      continue
    }
    if (trimmed === 'models:') {
      modelsIndent = indent
      inModels = true
      continue
    }
    if (!inModels) {
      continue
    }
    if (indent <= modelsIndent) {
      inModels = false
      continue
    }
    const match = trimmed.match(/^-\s+id:\s*['"]?([^'"\s]+)['"]?\s*$/)
    if (!match || models.some((model) => model.id === match[1])) {
      continue
    }
    models.push({
      id: match[1],
      label: match[1],
      thinkingLevels: DSH_EFFORT_LEVELS,
      defaultThinkingLevel: 'max'
    })
  }
  return models
}

/** 将同一份 DSH 配置转换为 Orca 的会话模型目录格式。 */
export function parseDshCatalogModels(stdout: string): CatalogModel[] {
  return parseDshModelList(stdout).map((model) => ({
    id: model.id,
    label: model.label,
    options: [
      {
        id: 'effort',
        label: 'Reasoning effort',
        category: 'thought_level',
        kind: {
          type: 'select',
          choices: (model.thinkingLevels ?? []).map(({ id, label }) => ({ value: id, label })),
          defaultValue: model.defaultThinkingLevel ?? 'max'
        },
        apply: {}
      }
    ]
  }))
}

export { DSH_EFFORT_LEVELS }
