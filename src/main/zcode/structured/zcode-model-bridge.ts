import { homedir } from 'node:os'
import type {
  SessionConfigOption,
  SetSessionConfigOptionRequest,
  SetSessionConfigOptionResponse,
  SetSessionModelResponse,
  SessionUpdate
} from '../../acp/generated/acp-protocol.generated'
import { AcpAgentError } from '../../acp/transport/acp-errors'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { readZcodeModelCatalog, type ZcodeModelCatalog } from '../zcode-model-catalog'
import {
  buildZcodeConfigOptions,
  effectiveZcodeModelConfig,
  readZcodeSessionModelConfig,
  resolveZcodeModelSelection,
  zcodeThoughtForModel
} from '../zcode-model-options'
import { commandError, isAdmitted } from './zcode-command-ack'
import type { ZcodeCommandAck, ZcodeSnapshot } from './zcode-protocol'
import { errorMessage } from './zcode-request-lifecycle'

type ZcodeModelBridgeDeps = {
  launch: ProviderProcessLaunch
  state: () => ZcodeSnapshot | null
  sendCommand: (
    type: string,
    payload: Record<string, unknown>,
    options?: { baseRevision?: number; baseLogEpoch?: string }
  ) => Promise<ZcodeCommandAck>
  emitUpdate: (update: SessionUpdate) => void
  diagnose: (message: string) => void
}

/** 把 ZCode 模型目录与快照模型配置映射为 ACP 配置项，并把模型切换写成原生 switchModelConfig 命令。 */
export class ZcodeModelBridge {
  private modelCatalog?: Promise<ZcodeModelCatalog>
  private resolvedCatalog?: ZcodeModelCatalog
  private lastConfigOptionsKey?: string
  private pendingModelConfig?: { providerId: string; modelId: string; thought?: string }

  constructor(private readonly deps: ZcodeModelBridgeDeps) {}

  async prepare(): Promise<void> {
    await this.loadCatalog()
    this.lastConfigOptionsKey = undefined
    this.pendingModelConfig = undefined
  }

  sync(): void {
    const catalog = this.resolvedCatalog
    if (!catalog) {
      return
    }
    const state = this.deps.state()
    if (this.pendingModelConfig && state) {
      const observed = readZcodeSessionModelConfig(state)
      if (
        observed &&
        observed.providerId === this.pendingModelConfig.providerId &&
        observed.modelId === this.pendingModelConfig.modelId &&
        (this.pendingModelConfig.thought === undefined ||
          observed.thought === this.pendingModelConfig.thought)
      ) {
        this.pendingModelConfig = undefined
      }
    }
    const options = buildZcodeConfigOptions({
      catalog,
      state,
      ...(this.pendingModelConfig ? { override: this.pendingModelConfig } : {})
    })
    if (options.length === 0) {
      return
    }
    const key = JSON.stringify(options)
    if (key === this.lastConfigOptionsKey) {
      return
    }
    this.lastConfigOptionsKey = key
    try {
      this.deps.emitUpdate({ sessionUpdate: 'config_option_update', configOptions: options })
    } catch (error) {
      this.deps.diagnose(`ZCode configuration update failed: ${errorMessage(error)}`)
    }
  }

  async setModel(modelId: string): Promise<SetSessionModelResponse> {
    await this.apply({ value: modelId })
    return {}
  }

  async setConfigOption(
    configId: SetSessionConfigOptionRequest['configId'],
    value: SetSessionConfigOptionRequest['value']
  ): Promise<SetSessionConfigOptionResponse> {
    if (typeof value !== 'string') {
      throw new AcpAgentError(-32602, `ZCode config option ${configId} requires a string value`)
    }
    if (configId === 'model') {
      return { configOptions: await this.apply({ value }) }
    }
    if (configId === 'effort') {
      const catalog = await this.loadCatalog()
      const current = effectiveZcodeModelConfig(catalog, this.deps.state())
      if (!current) {
        throw new AcpAgentError(-32000, 'ZCode session has no current model to set effort for')
      }
      return {
        configOptions: await this.apply({
          providerId: current.providerId,
          modelId: current.modelId,
          thought: value
        })
      }
    }
    throw new AcpAgentError(
      -32601,
      `ZCode structured connection does not set ACP config option (${configId})`
    )
  }

  private loadCatalog(): Promise<ZcodeModelCatalog> {
    const env = this.deps.launch.env ?? {}
    const hasConfiguredData = [
      env.ZCODE_DATA_BASE_DIR,
      env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE,
      env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE
    ].some((value) => typeof value === 'string' && value.trim().length > 0)
    this.modelCatalog ??= (
      hasConfiguredData
        ? readZcodeModelCatalog({
            env,
            homePath: homedir(),
            command: this.deps.launch.command
          })
        : Promise.resolve<ZcodeModelCatalog>({ models: [] })
    )
      .catch((error: unknown) => {
        this.deps.diagnose(`ZCode model catalog could not be read: ${errorMessage(error)}`)
        return { models: [] } satisfies ZcodeModelCatalog
      })
      .then((catalog) => {
        this.resolvedCatalog = catalog
        return catalog
      })
    return this.modelCatalog
  }

  private async apply(input: {
    value?: string
    providerId?: string
    modelId?: string
    thought?: string
  }): Promise<SessionConfigOption[]> {
    const catalog = await this.loadCatalog()
    const state = this.deps.state()
    if (!state) {
      throw new AcpAgentError(-32000, 'ZCode session state is not ready')
    }
    const current = effectiveZcodeModelConfig(catalog, state)
    let target: { providerId: string; modelId: string } | null = null
    if (input.providerId && input.modelId) {
      target = { providerId: input.providerId, modelId: input.modelId }
    } else if (input.value) {
      target = resolveZcodeModelSelection(input.value, catalog, current ?? undefined)
    }
    if (!target) {
      throw new AcpAgentError(-32602, `ZCode model is not available: ${input.value ?? ''}`)
    }
    const sameModel =
      current?.providerId === target.providerId && current?.modelId === target.modelId
    const requestedThought = input.thought ?? (sameModel ? current?.thought : undefined)
    const thought = zcodeThoughtForModel({
      catalog,
      providerId: target.providerId,
      modelId: target.modelId,
      ...(requestedThought ? { requested: requestedThought } : {}),
      ...(current?.thought ? { current: current.thought } : {})
    })
    const entry = catalog.models.find(
      (model) => model.providerId === target.providerId && model.modelId === target.modelId
    )
    const thoughtLevels = entry
      ? entry.reasoningLevels
      : (readZcodeSessionModelConfig(state)?.thoughtLevels ?? [])
    this.pendingModelConfig = {
      providerId: target.providerId,
      modelId: target.modelId,
      ...(thought ? { thought } : {})
    }
    try {
      const ack = await this.deps.sendCommand(
        'switchModelConfig',
        {
          provider: target.providerId,
          model: target.modelId,
          thought: thought ?? ''
        },
        { baseRevision: state.revision }
      )
      if (!isAdmitted(ack)) {
        throw commandError(ack, 'switchModelConfig')
      }
    } catch (error) {
      this.pendingModelConfig = undefined
      throw error
    }
    this.sync()
    return buildZcodeConfigOptions({
      catalog,
      state,
      override: {
        providerId: target.providerId,
        modelId: target.modelId,
        ...(thought ? { thought } : {}),
        thoughtLevels
      }
    })
  }
}
