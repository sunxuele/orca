import type { AcpAgentConnectionOptions } from '../../acp/process/acp-agent-connection'
import type { SessionUpdate } from '../../acp/generated/acp-protocol.generated'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { ZcodeCompactionTracker } from './zcode-compaction'
import { ZcodeConversationRuntime } from './zcode-conversation'
import { ZcodePermissionBridge } from './zcode-permissions'
import { ZcodeProcessLifecycle } from './zcode-process'
import { ZcodeProjection } from './zcode-projection'
import { ZcodeSessionRuntime } from './zcode-session'
import { ZcodeNdjsonTransport } from './zcode-transport'
import { ZcodeTurnMachine } from './zcode-turns'
import type { ZcodeSnapshot } from './zcode-protocol'

export type ZcodeRuntime = {
  process: ZcodeProcessLifecycle
  transport: ZcodeNdjsonTransport
  compaction: ZcodeCompactionTracker
  projection: ZcodeProjection
  conversation: ZcodeConversationRuntime
  permissions: ZcodePermissionBridge
  turns: ZcodeTurnMachine
  session: ZcodeSessionRuntime
}

type RuntimeHooks = {
  emitUpdate: (update: SessionUpdate) => void
  diagnose: (message: string) => void
  emptyState: () => ZcodeSnapshot
  resetAssembler: () => void
  handleNotification: (message: { method: string; params?: unknown }) => void
  handleClosed: (error: Error) => void
}

type RuntimeRefs = {
  projection?: ZcodeProjection
  session?: ZcodeSessionRuntime
  permissions?: ZcodePermissionBridge
  turns?: ZcodeTurnMachine
}

type RequestFn = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>

/** 按职责装配私有运行时组件，仅向连接门面暴露窄接口。 */
export function createZcodeRuntime(
  launch: ProviderProcessLaunch,
  options: AcpAgentConnectionOptions,
  hooks: RuntimeHooks
): ZcodeRuntime {
  const refs: RuntimeRefs = {}
  const { process, transport } = createProcessAndTransport(launch, options, hooks)
  const request: RequestFn = (method, params, timeoutMs) =>
    transport.request(method, params, timeoutMs)
  const getSession = (): ZcodeSessionRuntime => requireSession(refs)
  const compaction = createCompaction(hooks, refs)
  const projection = createProjection(hooks, compaction, refs)
  refs.projection = projection
  const conversation = createConversation(process, request, projection, hooks, refs)
  const permissions = createPermissions(process, options, getSession, hooks, refs)
  refs.permissions = permissions
  const turns = createTurns(process, request, getSession, hooks, refs)
  refs.turns = turns
  const session = createSession(process, conversation, request, hooks, refs)
  refs.session = session
  return { process, transport, compaction, projection, conversation, permissions, turns, session }
}

function createProcessAndTransport(
  launch: ProviderProcessLaunch,
  options: AcpAgentConnectionOptions,
  hooks: RuntimeHooks
): { process: ZcodeProcessLifecycle; transport: ZcodeNdjsonTransport } {
  let transportRef: ZcodeNdjsonTransport | null = null
  const process = new ZcodeProcessLifecycle(launch, options, {
    onStdoutData: (chunk) => transportRef?.onStdoutData(chunk),
    onStdoutEnd: () => transportRef?.onStdoutEnd(),
    onClosed: (error) => hooks.handleClosed(error)
  })
  const transport = new ZcodeNdjsonTransport(process.stdin, {
    isClosed: () => process.closed,
    closeError: () => process.closeFailure,
    onNotification: (message) => hooks.handleNotification(message),
    onFailure: (error) => process.failTransport(error),
    diagnose: (message) => hooks.diagnose(message)
  })
  transportRef = transport
  return { process, transport }
}

function requireSession(refs: RuntimeRefs): ZcodeSessionRuntime {
  if (!refs.session) {
    throw new Error('ZCode session runtime is not initialized')
  }
  return refs.session
}

function syncPermissions(refs: RuntimeRefs): void {
  refs.permissions?.sync(refs.projection?.state?.pendingInteractions ?? [])
}

function createCompaction(hooks: RuntimeHooks, refs: RuntimeRefs): ZcodeCompactionTracker {
  return new ZcodeCompactionTracker({
    sessionId: () => refs.session?.sessionId,
    emitUpdate: (update) => hooks.emitUpdate(update),
    diagnose: (message) => hooks.diagnose(message),
    onTerminalMarker: (commandId, marker) => refs.turns?.handleCompactTerminal(commandId, marker)
  })
}

function createProjection(
  hooks: RuntimeHooks,
  compaction: ZcodeCompactionTracker,
  refs: RuntimeRefs
): ZcodeProjection {
  return new ZcodeProjection({
    sessionId: () => refs.session?.sessionId,
    emptyState: () => hooks.emptyState(),
    emitUpdate: (update) => hooks.emitUpdate(update),
    diagnose: (message) => hooks.diagnose(message),
    onTurnHeader: (row) => refs.turns?.handleTurnHeader(row),
    onPendingInteractions: () => syncPermissions(refs),
    compaction
  })
}

function createConversation(
  process: ZcodeProcessLifecycle,
  request: RequestFn,
  projection: ZcodeProjection,
  hooks: RuntimeHooks,
  refs: RuntimeRefs
): ZcodeConversationRuntime {
  return new ZcodeConversationRuntime({
    isClosed: () => process.closed,
    request,
    applySnapshot: (snapshot) => projection.applySnapshot(snapshot),
    syncPermissions: () => syncPermissions(refs),
    reconcileActive: () => refs.turns?.reconcileFromSnapshot(),
    applyDelta: (delta) => projection.applyDelta(delta),
    resetAssembler: () => hooks.resetAssembler(),
    failTransport: (error) => process.failTransport(error),
    diagnose: (message) => hooks.diagnose(message)
  })
}

function createPermissions(
  process: ZcodeProcessLifecycle,
  options: AcpAgentConnectionOptions,
  getSession: () => ZcodeSessionRuntime,
  hooks: RuntimeHooks,
  refs: RuntimeRefs
): ZcodePermissionBridge {
  return new ZcodePermissionBridge({
    sessionId: () => refs.session?.sessionId,
    getState: () => refs.projection?.state ?? null,
    getHandler: () => options.onPermission,
    sendCommand: (type, payload) => getSession().sendCommand(type, payload),
    isClosed: () => process.closed,
    diagnose: (message) => hooks.diagnose(message)
  })
}

function createTurns(
  process: ZcodeProcessLifecycle,
  request: RequestFn,
  getSession: () => ZcodeSessionRuntime,
  hooks: RuntimeHooks,
  refs: RuntimeRefs
): ZcodeTurnMachine {
  return new ZcodeTurnMachine({
    isClosed: () => process.closed,
    closeError: () => process.closeFailure,
    getSessionId: () => refs.session?.sessionId,
    isStarted: () => refs.session?.isStarted() ?? false,
    getState: () => refs.projection?.state ?? null,
    sendCommand: (type, payload, commandOptions) =>
      getSession().sendCommand(type, payload, commandOptions),
    request,
    findTurnHeaderState: (commandId) => refs.projection?.findTurnHeaderState(commandId) ?? null,
    findCompactMarker: (commandId) => refs.projection?.findCompactMarker(commandId) ?? null,
    abortPermissions: () => refs.permissions?.abortControllers(),
    diagnose: (message) => hooks.diagnose(message)
  })
}

function createSession(
  process: ZcodeProcessLifecycle,
  conversation: ZcodeConversationRuntime,
  request: RequestFn,
  hooks: RuntimeHooks,
  refs: RuntimeRefs
): ZcodeSessionRuntime {
  return new ZcodeSessionRuntime(process, conversation, {
    isClosed: () => process.closed,
    closeError: () => process.closeFailure,
    request,
    resetProjection: () => refs.projection?.reset(),
    resetPermissions: () => refs.permissions?.reset(),
    diagnose: (message) => hooks.diagnose(message)
  })
}
