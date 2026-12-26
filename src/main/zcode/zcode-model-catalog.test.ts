import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  readZcodeModelCatalog,
  zcodeAgentModelOptions,
  zcodeModelConfigFiles
} from './zcode-model-catalog'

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
          },
          {
            providerId: 'account:zai-team-coding-plan',
            providerName: 'Z.AI Team Coding Plan',
            config: {
              group: 'zai-family',
              builtinModelIds: ['GLM-5.4'],
              access: { type: 'zhipu-account', mode: 'team-coding-plan', accountType: 'zai' },
              api: { type: 'anthropic-messages', baseUrl: 'https://api.z.ai/api/anthropic' }
            }
          },
          {
            providerId: 'account:zai-start-plan',
            providerName: 'Start Plan',
            config: {
              group: 'zai-family',
              builtinModelIds: ['GLM-5.4'],
              access: { type: 'zhipu-account', mode: 'start-plan', accountType: 'zai' },
              api: {
                type: 'anthropic-messages',
                baseUrl: 'https://zcode.z.ai/api/v1/zcode-plan/anthropic'
              }
            }
          },
          {
            providerId: 'account:bigmodel-individual-coding-plan',
            providerName: 'BigModel Individual Coding Plan',
            config: {
              group: 'bigmodel-family',
              builtinModelIds: ['GLM-5.4', 'GLM-5.3', 'GLM-5.3-Flash'],
              access: {
                type: 'zhipu-account',
                mode: 'individual-coding-plan',
                accountType: 'bigmodel'
              },
              api: {
                type: 'anthropic-messages',
                baseUrl: 'https://open.bigmodel.cn/api/anthropic'
              }
            }
          },
          {
            providerId: 'account:bigmodel-team-coding-plan',
            providerName: 'BigModel Team Coding Plan',
            config: {
              group: 'bigmodel-family',
              builtinModelIds: ['GLM-5.4'],
              access: { type: 'zhipu-account', mode: 'team-coding-plan', accountType: 'bigmodel' },
              api: {
                type: 'anthropic-messages',
                baseUrl: 'https://open.bigmodel.cn/api/anthropic'
              }
            }
          },
          {
            providerId: 'account:bigmodel-start-plan',
            providerName: 'Start Plan',
            config: {
              group: 'bigmodel-family',
              builtinModelIds: ['GLM-5.4'],
              access: { type: 'zhipu-account', mode: 'start-plan', accountType: 'bigmodel' },
              api: {
                type: 'anthropic-messages',
                baseUrl: 'https://zcode.z.ai/api/v1/zcode-plan/anthropic'
              }
            }
          },
          {
            providerId: 'account:bigmodel-offpeak-idle-plan',
            providerName: 'BigModel Idle plan',
            config: {
              group: 'bigmodel-family',
              visibility: 'hidden',
              builtinModelIds: ['GLM-5.3'],
              access: { type: 'zhipu-account', mode: 'off-peak', accountType: 'bigmodel' },
              api: {
                type: 'anthropic-messages',
                baseUrl: 'https://zcode.z.ai/api/v1/off-peak/anthropic'
              }
            }
          },
          {
            providerId: 'account:bigmodel-highspeed-card',
            providerName: 'BigModel Highspeed card',
            config: {
              group: 'bigmodel-family',
              visibility: 'hidden',
              builtinModelIds: ['GLM-5.3'],
              access: { type: 'zhipu-account', mode: 'highspeed', accountType: 'bigmodel' },
              api: {
                type: 'anthropic-messages',
                baseUrl: 'https://zcode.z.ai/api/v1/highspeed/anthropic'
              }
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
          },
          {
            providerId: 'account:zai-team-coding-plan',
            modelId: 'GLM-5.4',
            config: { enabled: true }
          },
          {
            providerId: 'account:zai-start-plan',
            modelId: 'GLM-5.4',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-individual-coding-plan',
            modelId: 'GLM-5.4',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-individual-coding-plan',
            modelId: 'GLM-5.3',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-individual-coding-plan',
            modelId: 'GLM-5.3-Flash',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-team-coding-plan',
            modelId: 'GLM-5.4',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-start-plan',
            modelId: 'GLM-5.4',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-offpeak-idle-plan',
            modelId: 'GLM-5.3',
            config: { enabled: true }
          },
          {
            providerId: 'account:bigmodel-highspeed-card',
            modelId: 'GLM-5.3',
            config: { enabled: true }
          }
        ]
      }
    }
  }
}

function writeV2Json(directory: string, name: string, value: unknown): void {
  writeFileSync(join(directory, '.zcode', 'v2', name), JSON.stringify(value))
}

function projectKeyLocationKey(family: string, origin: string): string {
  return `project-key-location:v2:${encodeURIComponent(
    JSON.stringify([origin, family, 'synthetic-account-id', null, 1, 'non-team'])
  )}`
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

it('enables the selected OAuth account plan for the current family domain', async () => {
  const { directory, env } = createHost()
  writeV2Json(directory, 'setting.json', {
    providerFamilyDomain: 'bigmodel',
    providerFamilyConnectionSelections: {
      zai: { kind: 'individual-coding-plan' },
      bigmodel: { kind: 'individual-coding-plan' }
    }
  })
  writeV2Json(directory, 'credentials.json', {
    'oauth:session_revision': '1',
    'oauth:active_provider': 'zai_cn',
    zcodejwttoken: 'synthetic-jwt',
    'oauth:linked_bigmodel': '{"synthetic":true}',
    'oauth:zai_cn:access_token': 'synthetic-access',
    'oauth:zai_cn:user_info': '{"id":"synthetic"}',
    [projectKeyLocationKey('bigmodel', 'https://bigmodel.cn')]: '{"synthetic":true}'
  })
  const catalog = await readZcodeModelCatalog({ env, homePath: directory })
  expect(catalog.models.map((model) => `${model.providerId}/${model.modelId}`)).toEqual([
    'account:bigmodel-individual-coding-plan/GLM-5.4',
    'account:bigmodel-individual-coding-plan/GLM-5.3',
    'account:bigmodel-individual-coding-plan/GLM-5.3-Flash',
    'deepseek/deepseek-flash',
    'deepseek/deepseek-v4-pro'
  ])
  expect(catalog.models[0]).toMatchObject({
    providerName: 'BigModel Individual Coding Plan',
    isDefault: true
  })
  expect(catalog.defaultModel).toEqual({
    providerId: 'account:bigmodel-individual-coding-plan',
    modelId: 'GLM-5.4',
    thought: 'enabled'
  })
})

it('recognizes project-key-location:v2 family evidence for the selected account', async () => {
  const { directory, env } = createHost()
  writeV2Json(directory, 'setting.json', {
    providerFamilyDomain: 'bigmodel',
    providerFamilyConnectionSelections: { bigmodel: { kind: 'individual-coding-plan' } }
  })
  const baseCredentials = {
    'oauth:active_provider': 'zai_cn',
    'oauth:session_revision': '1',
    zcodejwttoken: 'synthetic-jwt',
    'project-key-location:v2:not-json': '{"synthetic":true}'
  }
  writeV2Json(directory, 'credentials.json', {
    ...baseCredentials,
    [projectKeyLocationKey('zai', 'https://api.z.ai')]: '{"synthetic":true}'
  })
  const withoutBigmodel = await readZcodeModelCatalog({ env, homePath: directory })
  expect(withoutBigmodel.models.map((model) => model.providerId)).toEqual(['deepseek', 'deepseek'])

  writeV2Json(directory, 'credentials.json', {
    ...baseCredentials,
    [projectKeyLocationKey('bigmodel', 'https://bigmodel.cn')]: '{"synthetic":true}'
  })
  const withBigmodel = await readZcodeModelCatalog({ env, homePath: directory })
  expect(withBigmodel.models.map((model) => `${model.providerId}/${model.modelId}`)).toEqual([
    'account:bigmodel-individual-coding-plan/GLM-5.4',
    'account:bigmodel-individual-coding-plan/GLM-5.3',
    'account:bigmodel-individual-coding-plan/GLM-5.3-Flash',
    'deepseek/deepseek-flash',
    'deepseek/deepseek-v4-pro'
  ])
})

it('enables a team plan only when the domain selects it and the family is signed in', async () => {
  const { directory, env } = createHost()
  const teamSelection = {
    kind: 'team-coding-plan',
    productId: 'synthetic-product',
    organizationId: 'synthetic-org',
    projectId: 'synthetic-project'
  }
  writeV2Json(directory, 'setting.json', {
    providerFamilyDomain: 'bigmodel',
    providerFamilyConnectionSelections: { zai: teamSelection, bigmodel: teamSelection }
  })
  writeV2Json(directory, 'credentials.json', {
    'oauth:active_provider': 'bigmodel',
    'oauth:bigmodel:access_token': 'synthetic-access',
    'oauth:bigmodel:user_info': '{"id":"synthetic"}',
    zcodejwttoken: 'synthetic-jwt'
  })
  const catalog = await readZcodeModelCatalog({ env, homePath: directory })
  expect(catalog.models.map((model) => `${model.providerId}/${model.modelId}`)).toEqual([
    'account:bigmodel-team-coding-plan/GLM-5.4',
    'deepseek/deepseek-flash',
    'deepseek/deepseek-v4-pro'
  ])
})

it('enables the selected start plan for the current domain', async () => {
  const { directory, env } = createHost()
  writeV2Json(directory, 'setting.json', {
    providerFamilyDomain: 'zai',
    providerFamilyConnectionSelections: {
      zai: { kind: 'start-plan' },
      bigmodel: { kind: 'individual-coding-plan' }
    }
  })
  writeV2Json(directory, 'credentials.json', {
    'oauth:active_provider': 'zai',
    'oauth:zai:access_token': 'synthetic-access',
    'oauth:zai:user_info': '{"id":"synthetic"}',
    zcodejwttoken: 'synthetic-jwt'
  })
  const catalog = await readZcodeModelCatalog({ env, homePath: directory })
  expect(catalog.models.map((model) => `${model.providerId}/${model.modelId}`)).toEqual([
    'account:zai-start-plan/GLM-5.4',
    'deepseek/deepseek-flash',
    'deepseek/deepseek-v4-pro'
  ])
})

it('does not enable an account plan without a session for the selected family', async () => {
  const { directory, env } = createHost()
  writeV2Json(directory, 'setting.json', {
    providerFamilyDomain: 'bigmodel',
    providerFamilyConnectionSelections: { bigmodel: { kind: 'individual-coding-plan' } }
  })
  writeV2Json(directory, 'credentials.json', {
    'oauth:active_provider': 'zai',
    'oauth:zai:access_token': 'synthetic-access',
    'oauth:zai:user_info': '{"id":"synthetic"}',
    zcodejwttoken: 'synthetic-jwt'
  })
  const catalog = await readZcodeModelCatalog({ env, homePath: directory })
  expect(catalog.models.map((model) => model.providerId)).toEqual(['deepseek', 'deepseek'])
})

it('watches setting.json for model catalog invalidation', () => {
  const { directory, env } = createHost()
  expect(zcodeModelConfigFiles({ env, homePath: directory })).toContain(
    join(directory, '.zcode', 'v2', 'setting.json')
  )
})
