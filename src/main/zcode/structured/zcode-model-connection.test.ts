import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { AcpSessionEvent } from '../../acp/protocol/acp-session-events'
import type { AcpStructuredConnection } from '../../acp/process/acp-structured-connection'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { createZcodeConnection } from './zcode-connection'
import { isRecord } from './zcode-protocol'

const fixturePath = join(__dirname, '__fixtures__', 'zcode-app-server-fixture.mjs')
const tempDirs: string[] = []
const activeHarnesses: Harness[] = []

afterEach(async () => {
  for (const harness of activeHarnesses.splice(0)) {
    if (!harness.connection.closed) {
      await harness.connection.close()
    }
    harness.unsubscribe()
  }
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

type Harness = {
  connection: AcpStructuredConnection
  diagnostics: string[]
  updates: { sessionId: string; update: Record<string, unknown> }[]
  unsubscribe: () => void
}

function makeFixture(): { launch: ProviderProcessLaunch; log: string } {
  const directory = mkdtempSync(join(tmpdir(), 'zcode-models-'))
  tempDirs.push(directory)
  const log = join(directory, 'requests.ndjson')
  return {
    log,
    launch: {
      command: process.execPath,
      args: [fixturePath, 'models', 'success'],
      cwd: process.cwd(),
      env: { ZCODE_FIXTURE_LOG: log }
    }
  }
}

function createHarness(launch: ProviderProcessLaunch): Harness {
  const diagnostics: string[] = []
  const updates: { sessionId: string; update: Record<string, unknown> }[] = []
  const connection = createZcodeConnection(launch, {
    onDiagnostic: (message) => diagnostics.push(message)
  })
  const unsubscribe = connection.subscribe((event: AcpSessionEvent) => {
    if (event.kind === 'known') {
      updates.push(event.notification)
    }
  })
  const harness = { connection, diagnostics, updates, unsubscribe }
  activeHarnesses.push(harness)
  return harness
}

function createModelCatalogLaunch(launch: ProviderProcessLaunch): void {
  const directory = mkdtempSync(join(tmpdir(), 'zcode-model-config-'))
  tempDirs.push(directory)
  const v2 = join(directory, '.zcode', 'v2')
  mkdirSync(v2, { recursive: true })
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
  const builtinPath = join(directory, 'zcode-builtin.json')
  writeFileSync(
    builtinPath,
    JSON.stringify({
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
                api: {
                  type: 'anthropic-messages',
                  baseUrl: 'https://api.deepseek.com/anthropic'
                },
                builtinModelIds: ['deepseek-flash', 'deepseek-v4-pro']
              }
            }
          ],
          providerRules: []
        },
        modelConfigRules: {
          modelRules: [
            {
              modelMatch: '.*',
              config: {
                enabled: true,
                properties: { contextWindow: 1000000 },
                optionSpecs: {
                  reasoningLevel: { values: ['disabled', 'low', 'high', 'max'] },
                  maxOutputTokens: { max: 384000 }
                }
              }
            }
          ],
          modelApiRules: [],
          providerSiteRules: [],
          templateModelRules: [],
          builtinProviderModelRules: []
        }
      }
    })
  )
  launch.env = {
    ...launch.env,
    ZCODE_DATA_BASE_DIR: directory,
    ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: builtinPath
  }
}

function configSelectOptions(
  updates: Harness['updates'],
  id: string
): Record<string, unknown> | undefined {
  for (const { update } of updates) {
    if (update.sessionUpdate !== 'config_option_update' || !Array.isArray(update.configOptions)) {
      continue
    }
    for (const entry of update.configOptions) {
      if (isRecord(entry) && entry.id === id) {
        return entry
      }
    }
  }
  return undefined
}

function waitFor<T>(read: () => T | undefined, label: string): Promise<T> {
  return vi.waitFor(() => read() ?? Promise.reject(new Error(`Waiting for ${label}`)), {
    timeout: 5_000
  })
}

function readCommand(logPath: string, type: string): Record<string, unknown> | undefined {
  let content: string
  try {
    content = readFileSync(logPath, 'utf8')
  } catch {
    return undefined
  }
  for (const line of content.split('\n')) {
    if (!line.trim()) {
      continue
    }
    const entry: unknown = JSON.parse(line)
    if (isRecord(entry) && entry.method === 'v4/command' && isRecord(entry.params)) {
      if (entry.params.type === type) {
        return entry.params
      }
    }
  }
  return undefined
}

it('shows configured models and switches them through switchModelConfig', async () => {
  const fixture = makeFixture()
  createModelCatalogLaunch(fixture.launch)
  const harness = createHarness(fixture.launch)
  const { connection, updates } = harness
  await connection.initialize()
  await connection.start({ cwd: process.cwd(), mcpServers: [] })
  const initial = await waitFor(() => configSelectOptions(updates, 'model'), 'model config option')
  expect(initial).toMatchObject({
    id: 'model',
    type: 'select',
    currentValue: 'deepseek/deepseek-flash',
    options: [
      { value: 'deepseek/deepseek-flash', name: 'deepseek-flash' },
      { value: 'deepseek/deepseek-v4-pro', name: 'deepseek-v4-pro' }
    ]
  })
  expect(configSelectOptions(updates, 'effort')).toMatchObject({
    currentValue: 'high',
    options: [{ value: 'disabled' }, { value: 'low' }, { value: 'high' }, { value: 'max' }]
  })
  const reply = await connection.setConfigOption('model', 'deepseek/deepseek-v4-pro')
  const switched = reply.configOptions.find((option) => option.id === 'model')
  expect(switched?.currentValue).toBe('deepseek/deepseek-v4-pro')
  const command = await waitFor(
    () => readCommand(fixture.log, 'switchModelConfig'),
    'switch command'
  )
  expect(command).toMatchObject({
    type: 'switchModelConfig',
    baseRevision: 1,
    payload: { provider: 'deepseek', model: 'deepseek-v4-pro', thought: 'high' }
  })
})
