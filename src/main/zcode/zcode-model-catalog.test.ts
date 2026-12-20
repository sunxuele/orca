import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { readZcodeModelCatalog, zcodeAgentModelOptions } from './zcode-model-catalog'

const tempDirs: string[] = []

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function builtinConfig(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    revision: 1,
    config: {
      providerConfigRules: {
        templateRules: [
          {
            templateId: 'deepseek',
            templateNameMap: { 'en-US': 'DeepSeek' },
            config: {
              access: { type: 'api-key' },
              api: { type: 'anthropic-messages', baseUrl: 'https://api.deepseek.com/anthropic' },
              builtinModelIds: ['deepseek-flash', 'deepseek-v4-pro'],
              logo: { type: 'builtin', key: 'deepseek' }
            }
          }
        ],
        providerRules: [
          {
            providerId: 'account:zai-individual-coding-plan',
            providerName: 'Z.AI Individual Coding Plan',
            config: {
              group: 'zai-family',
              builtinModelIds: ['GLM-5.4'],
              access: { type: 'zhipu-account', mode: 'individual-coding-plan', accountType: 'zai' },
              api: { type: 'anthropic-messages', baseUrl: 'https://api.z.ai/api/anthropic' }
            }
          }
        ]
      },
      modelConfigRules: {
        modelRules: [
          {
            modelMatch: '.*',
            config: {
              enabled: true,
              properties: {
                contextWindow: 1000000,
                inputFormat: {
                  supportsText: true,
                  supportsImage: false,
                  supportsVideo: false,
                  supportsAudio: false,
                  supportsPdf: false
                },
                outputFormat: { supportsText: true },
                supportsToolCall: true,
                supportsJsonSchemaOutput: false,
                supportsNativeWebSearch: false,
                supportsMidConversationSystem: false,
                requiresMfjsToolSchema: false
              },
              optionSpecs: {
                reasoningLevel: { values: ['disabled', 'enabled'] },
                maxOutputTokens: { max: 128000 }
              }
            }
          },
          {
            modelMatch: '.*deepseek-v4-pro.*',
            config: {
              properties: {
                inputFormat: { supportsImage: false },
                supportsJsonSchemaOutput: false
              },
              optionSpecs: {
                reasoningLevel: { values: ['disabled', 'low', 'high', 'max'] },
                maxOutputTokens: { max: 384000 }
              }
            }
          },
          {
            modelMatch: '.*deepseek-flash.*',
            config: {
              properties: { inputFormat: { supportsImage: true }, supportsJsonSchemaOutput: false },
              optionSpecs: {
                reasoningLevel: { values: ['disabled', 'low', 'high', 'max'] },
                maxOutputTokens: { max: 384000 }
              }
            }
          }
        ],
        modelApiRules: [],
        providerSiteRules: [],
        templateModelRules: [
          { templateId: 'deepseek', modelId: 'deepseek-v4-pro', config: { enabled: true } },
          { templateId: 'deepseek', modelId: 'deepseek-flash', config: { enabled: true } }
        ],
        builtinProviderModelRules: [
          {
            providerId: 'account:zai-individual-coding-plan',
            modelId: 'GLM-5.4',
            config: { enabled: true }
          }
        ]
      }
    }
  }
}

function createHost(): { directory: string; env: Record<string, string> } {
  const directory = mkdtempSync(join(tmpdir(), 'zcode-model-catalog-'))
  tempDirs.push(directory)
  const v2 = join(directory, '.zcode', 'v2')
  mkdirSync(v2, { recursive: true })
  const builtinPath = join(directory, 'zcode-builtin.json')
  writeFileSync(builtinPath, JSON.stringify(builtinConfig()))
  writeFileSync(
    join(v2, 'provider_config.json'),
    JSON.stringify({
      schemaVersion: 1,
      config: {
        providerOrder: ['deepseek'],
        providerConfigRules: {
          providerRules: [
            {
              providerId: 'deepseek',
              templateId: 'deepseek',
              providerName: 'DeepSeek',
              config: {
                group: 'standard-personal',
                access: { type: 'api-key', apiKey: 'test-key' },
                personalModelIds: [],
                modelOrder: ['deepseek-flash', 'deepseek-v4-pro']
              }
            }
          ]
        },
        modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] }
      }
    })
  )
  return {
    directory,
    env: {
      ZCODE_DATA_BASE_DIR: directory,
      ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: builtinPath
    }
  }
}

it('lists configured personal provider models with template defaults and reasoning levels', async () => {
  const { directory, env } = createHost()
  const catalog = await readZcodeModelCatalog({ env, homePath: directory })
  expect(catalog.defaultModel).toEqual({
    providerId: 'deepseek',
    modelId: 'deepseek-flash',
    thought: 'max'
  })
  expect(catalog.models).toEqual([
    {
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
      providerName: 'DeepSeek',
      reasoningLevels: ['disabled', 'low', 'high', 'max'],
      defaultReasoningLevel: 'max',
      contextWindow: 1000000,
      isDefault: true
    },
    {
      providerId: 'deepseek',
      modelId: 'deepseek-v4-pro',
      providerName: 'DeepSeek',
      reasoningLevels: ['disabled', 'low', 'high', 'max'],
      defaultReasoningLevel: 'max',
      contextWindow: 1000000,
      isDefault: false
    }
  ])
  expect(zcodeAgentModelOptions(catalog)).toMatchObject([
    {
      id: 'deepseek/deepseek-flash',
      label: 'deepseek-flash',
      isDefault: true,
      defaultEffort: 'max',
      efforts: [{ value: 'disabled' }, { value: 'low' }, { value: 'high' }, { value: 'max' }]
    },
    { id: 'deepseek/deepseek-v4-pro', label: 'deepseek-v4-pro', isDefault: false }
  ])
})

it('enables an account provider only when its CLI login credential exists', async () => {
  const { directory, env } = createHost()
  const withoutLogin = await readZcodeModelCatalog({ env, homePath: directory })
  expect(withoutLogin.models.map((model) => model.modelId)).toEqual([
    'deepseek-flash',
    'deepseek-v4-pro'
  ])

  writeFileSync(
    join(directory, '.zcode', 'v2', 'credentials.json'),
    JSON.stringify({
      'account-provider:account:zai-individual-coding-plan:identity': 'identity'
    })
  )
  const withLogin = await readZcodeModelCatalog({ env, homePath: directory })
  expect(withLogin.models[0]).toMatchObject({
    providerId: 'account:zai-individual-coding-plan',
    modelId: 'GLM-5.4',
    isDefault: true
  })
  expect(withLogin.defaultModel).toEqual({
    providerId: 'account:zai-individual-coding-plan',
    modelId: 'GLM-5.4',
    thought: 'enabled'
  })
})
