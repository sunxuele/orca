import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { AcpAgentError, AcpAgentExitedError } from '../../acp/transport/acp-errors'
import type {
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse
} from '../../acp/generated/acp-protocol.generated'
import type { AcpPermissionHandler } from '../../acp/protocol/acp-permission-requests'
import type { AcpSessionEvent } from '../../acp/protocol/acp-session-events'
import type {
  AcpSessionStartOptions,
  AcpSessionStarted
} from '../../acp/protocol/acp-session-setup'
import type { AcpStructuredConnection } from '../../acp/process/acp-structured-connection'
import type { ProviderProcessExit } from '../../provider-process/managed-provider-process'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { createZcodeConnection } from './zcode-connection'
import { isRecord } from './zcode-protocol'

const fixturePath = join(__dirname, '__fixtures__', 'zcode-app-server-fixture.mjs')
const tempDirs: string[] = []
const activeHarnesses: Harness[] = []
const handshakeMcpServers: AcpSessionStartOptions['mcpServers'] = [
  {
    name: 'local',
    command: 'node',
    args: ['server.mjs'],
    env: [{ name: 'TOKEN', value: 'x' }],
    _meta: { ignored: true }
  },
  {
    type: 'http',
    name: 'remote-http',
    url: 'https://example.test/mcp',
    headers: [{ name: 'Authorization', value: 'Bearer x' }],
    _meta: {}
  },
  {
    type: 'sse',
    name: 'remote-sse',
    url: 'https://example.test/sse',
    headers: []
  }
]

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

function makeFixture(
  scenario: string,
  outcome?: string
): { launch: ProviderProcessLaunch; log: string; gate: string } {
  const directory = mkdtempSync(join(tmpdir(), 'zcode-fixture-'))
  tempDirs.push(directory)
  const log = join(directory, 'requests.ndjson')
  const gate = join(directory, 'gate')
  return {
    log,
    gate,
    launch: {
      command: process.execPath,
      args: [fixturePath, scenario, ...(outcome ? [outcome] : [])],
      cwd: process.cwd(),
      env: { ZCODE_FIXTURE_LOG: log, ZCODE_FIXTURE_GATE: gate }
    }
  }
}

function parseLogLine(line: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(line)
  if (!isRecord(parsed)) {
    throw new Error('Invalid fixture log line')
  }
  return parsed
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value
}

function readLog(path: string): Record<string, unknown>[] {
  if (!existsSync(path)) {
    return []
  }
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map(parseLogLine)
}

function writeGate(gate: string, suffix = ''): void {
  writeFileSync(`${gate}${suffix}`, 'go')
}

function waitFor<T>(read: () => T | undefined, label: string): Promise<T> {
  return vi.waitFor(() => read() ?? Promise.reject(new Error(`Waiting for ${label}`)), {
    timeout: 5_000
  })
}

async function waitForLog(
  logPath: string,
  predicate: (entry: Record<string, unknown>) => boolean,
  label: string
): Promise<Record<string, unknown>> {
  return waitFor(() => readLog(logPath).find(predicate), label)
}

function commandEnvelopes(entries: Record<string, unknown>[]): Record<string, unknown>[] {
  return entries.flatMap((entry) => {
    const params = entry.method === 'v4/command' ? entry.params : undefined
    return isRecord(params) ? [params] : []
  })
}

function commandsOfType(logPath: string, type: string): Record<string, unknown>[] {
  return commandEnvelopes(readLog(logPath)).filter((params) => params.type === type)
}

async function waitForCommand(
  logPath: string,
  type: string,
  label: string
): Promise<Record<string, unknown>> {
  const entry = await waitForLog(
    logPath,
    (entry) =>
      entry.method === 'v4/command' && isRecord(entry.params) && entry.params.type === type,
    label
  )
  return requireRecord(entry.params, 'command params')
}

function expectNoJsonRpc(entries: Record<string, unknown>[]): void {
  expect(entries.some((entry) => Object.hasOwn(entry, 'jsonrpc'))).toBe(false)
}

type PromptOutcome = { ok: true; response: PromptResponse } | { ok: false; error: unknown }

type PromptTrack = {
  state: 'pending' | 'resolved' | 'rejected'
  outcome: Promise<PromptOutcome>
}

function trackPrompt(promise: Promise<PromptResponse>): PromptTrack {
  let state: PromptTrack['state'] = 'pending'
  return {
    get state() {
      return state
    },
    outcome: promise.then(
      (response): PromptOutcome => {
        state = 'resolved'
        return { ok: true, response }
      },
      (error: unknown): PromptOutcome => {
        state = 'rejected'
        return { ok: false, error }
      }
    )
  }
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function expectPromptSettled(outcome: PromptOutcome, stopReason: string): void {
  expect(outcome.ok).toBe(true)
  if (outcome.ok) {
    expect(outcome.response.stopReason).toBe(stopReason)
  }
}

function expectPromptRejected(outcome: PromptOutcome, check: (error: unknown) => void): void {
  expect(outcome.ok).toBe(false)
  if (!outcome.ok) {
    check(outcome.error)
  }
}

type Harness = {
  connection: AcpStructuredConnection
  diagnostics: string[]
  updates: { sessionId: string; update: Record<string, unknown> }[]
  unrecognized: AcpSessionEvent[]
  exits: { error: Error; expected: boolean; exit: ProviderProcessExit }[]
  closes: Error[]
  unsubscribe: () => void
}

function createHarness(
  launch: ProviderProcessLaunch,
  onPermission?: AcpPermissionHandler
): Harness {
  const diagnostics: string[] = []
  const updates: { sessionId: string; update: Record<string, unknown> }[] = []
  const unrecognized: AcpSessionEvent[] = []
  const exits: { error: Error; expected: boolean; exit: ProviderProcessExit }[] = []
  const closes: Error[] = []
  const connection = createZcodeConnection(launch, {
    ...(onPermission ? { onPermission } : {}),
    onDiagnostic: (message) => diagnostics.push(message),
    onClose: (error) => closes.push(error),
    onExit: (error, context) =>
      exits.push({ error, expected: context.expected, exit: context.exit })
  })
  const unsubscribe = connection.subscribe((event) => {
    if (event.kind === 'known') {
      updates.push(event.notification)
    } else {
      unrecognized.push(event)
    }
  })
  const harness = { connection, diagnostics, updates, unrecognized, exits, closes, unsubscribe }
  activeHarnesses.push(harness)
  return harness
}

async function startConnection(
  connection: AcpStructuredConnection,
  options: {
    sessionId?: string
    mcpServers?: AcpSessionStartOptions['mcpServers']
    additionalDirectories?: string[]
  } = {}
): Promise<{
  initialized: Awaited<ReturnType<AcpStructuredConnection['initialize']>>
  started: AcpSessionStarted
  received: AcpSessionStarted[]
}> {
  const initialized = await connection.initialize()
  const received: AcpSessionStarted[] = []
  const started = await connection.start(
    {
      cwd: process.cwd(),
      mcpServers: options.mcpServers ?? [],
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      ...(options.additionalDirectories
        ? { additionalDirectories: options.additionalDirectories }
        : {})
    },
    (value) => received.push(value)
  )
  return { initialized, started, received }
}

async function startFixture(
  scenario: string,
  options: {
    outcome?: string
    onPermission?: AcpPermissionHandler
    start?: Parameters<typeof startConnection>[1]
  } = {}
): Promise<{ fixture: ReturnType<typeof makeFixture>; harness: Harness; start: HandshakeStart }> {
  const fixture = makeFixture(scenario, options.outcome)
  const harness = createHarness(fixture.launch, options.onPermission)
  const start = await startConnection(harness.connection, options.start)
  return { fixture, harness, start }
}

function chunkTexts(updates: Harness['updates'], kind: string): string[] {
  return updates.flatMap(({ update }) => {
    if (update.sessionUpdate !== kind) {
      return []
    }
    const content = update.content
    if (
      content &&
      typeof content === 'object' &&
      'type' in content &&
      content.type === 'text' &&
      'text' in content &&
      typeof content.text === 'string'
    ) {
      return [content.text]
    }
    return []
  })
}

function updateTypes(updates: Harness['updates'], kind: string): Record<string, unknown>[] {
  return updates.flatMap(({ update }) => (update.sessionUpdate === kind ? [update] : []))
}

function signalHandle(): { seen: Promise<void>; mark: () => void } {
  let mark!: () => void
  const seen = new Promise<void>((resolve) => {
    mark = resolve
  })
  return { seen, mark }
}

function permissionOptions(request: RequestPermissionRequest | undefined): string[] {
  return request ? request.options.map((option) => option.kind) : []
}

type HandshakeStart = Awaited<ReturnType<typeof startConnection>>

function expectHandshakeStart(result: HandshakeStart): void {
  expect(result.initialized.protocolVersion).toBe(1)
  expect(result.initialized.agentCapabilities?.loadSession).toBe(true)
  expect(result.initialized.agentCapabilities?.sessionCapabilities?.resume).toBeDefined()
  expect(result.initialized.agentCapabilities?.sessionCapabilities?.list).toBeUndefined()
  expect(result.initialized.agentCapabilities?.mcpCapabilities).toBeUndefined()
  expect(result.started).toMatchObject({ kind: 'new', sessionId: 'session-1' })
  expect(result.received).toEqual([result.started])
}

function expectHandshakeLog(logPath: string): void {
  const log = readLog(logPath)
  expectNoJsonRpc(log)
  const create = log.find((entry) => entry.method === 'v4/command')
  expect(create).toBeDefined()
  const envelope = requireRecord(create?.params, 'createSession command params')
  expect(envelope.workspace).toEqual({
    workspacePath: process.cwd(),
    workspaceKey: process.cwd()
  })
  expect(envelope.sessionId).toBeNull()
  expect(envelope.payload).toEqual({
    workspaceId: process.cwd(),
    permissionScope: 'session',
    additionalDirectories: ['C:\\extra'],
    mcpServers: [
      {
        name: 'local',
        command: 'node',
        args: ['server.mjs'],
        env: [{ name: 'TOKEN', value: 'x' }]
      },
      {
        name: 'remote-http',
        type: 'http',
        url: 'https://example.test/mcp',
        headers: [{ name: 'Authorization', value: 'Bearer x' }]
      },
      { name: 'remote-sse', type: 'sse', url: 'https://example.test/sse', headers: [] }
    ]
  })
  const subscribe = log.find((entry) => entry.method === 'v4/conversation/subscribe')
  expect(subscribe?.params).toMatchObject({
    topic: 'conversation/session-1',
    clientMode: 'desktop-continuous',
    workspace: { workspacePath: process.cwd(), workspaceKey: process.cwd() },
    additionalDirectories: ['C:\\extra']
  })
}

async function runFirstHandshakeTurn(
  connection: AcpStructuredConnection,
  updates: Harness['updates'],
  gate: string
): Promise<void> {
  const first = trackPrompt(connection.prompt([{ type: 'text', text: 'hello' }]))
  await waitFor(
    () => chunkTexts(updates, 'agent_message_chunk').find((text) => text === 'reply-1'),
    'first reply'
  )
  await waitFor(
    () => chunkTexts(updates, 'agent_thought_chunk').find((text) => text === 'planning'),
    'thought chunk'
  )
  await waitFor(
    () => updateTypes(updates, 'tool_call').find((update) => update.toolCallId === 'call-1'),
    'tool call'
  )
  await waitFor(
    () =>
      updateTypes(updates, 'tool_call_update').find(
        (update) => update.toolCallId === 'call-1' && update.status === 'completed'
      ),
    'tool completion'
  )
  expect(first.state).toBe('pending')
  writeGate(gate)
  expectPromptSettled(await first.outcome, 'end_turn')
}

async function runSecondHandshakeTurn(
  connection: AcpStructuredConnection,
  updates: Harness['updates'],
  gate: string,
  responses: PromptResponse[],
  errors: unknown[]
): Promise<void> {
  const second = trackPrompt(
    connection.prompt(
      [{ type: 'text', text: 'second' }],
      undefined,
      (response) => responses.push(response),
      (error) => errors.push(error)
    )
  )
  await waitFor(
    () => chunkTexts(updates, 'agent_message_chunk').find((text) => text === 'reply-2'),
    'second reply'
  )
  expect(second.state).toBe('pending')
  writeGate(gate)
  expectPromptSettled(await second.outcome, 'end_turn')
  expect(responses).toHaveLength(1)
  expect(errors).toHaveLength(0)
}

function expectHandshakeSendLog(logPath: string, harness: Harness): void {
  const finalLog = readLog(logPath)
  const sendCommands = commandEnvelopes(finalLog).filter((params) => params.type === 'sendText')
  expect(sendCommands).toHaveLength(2)
  expect(sendCommands[0].payload).toEqual({ text: 'hello' })
  expect(sendCommands[1].payload).toEqual({ text: 'second' })
  expect(new Set(sendCommands.map((params) => params.commandId)).size).toBe(2)
  expectNoJsonRpc(finalLog)
  expect(harness.unrecognized).toHaveLength(0)
  expect(harness.diagnostics).toEqual([])
}

it('opens, streams multi-turn updates and maps MCP servers over real stdio NDJSON', async () => {
  const fixture = makeFixture('handshake')
  const harness = createHarness(fixture.launch)
  const { connection, updates, exits } = harness
  const result = await startConnection(connection, {
    mcpServers: handshakeMcpServers,
    additionalDirectories: ['  C:\\extra  ', '']
  })
  expectHandshakeStart(result)
  expectHandshakeLog(fixture.log)
  await runFirstHandshakeTurn(connection, updates, fixture.gate)
  const responses: PromptResponse[] = []
  const errors: unknown[] = []
  await runSecondHandshakeTurn(connection, updates, fixture.gate, responses, errors)
  expectHandshakeSendLog(fixture.log, harness)
  expect(await connection.close()).toBe(true)
  await waitFor(() => exits[0], 'close exit event')
  expect(exits[0].expected).toBe(true)
  expect(connection.closed).toBe(true)
})

it('rejects an ACP MCP server before creating a ZCode session', async () => {
  const fixture = makeFixture('handshake')
  const harness = createHarness(fixture.launch)
  await harness.connection.initialize()
  await expect(
    harness.connection.start({
      cwd: process.cwd(),
      mcpServers: [{ type: 'acp', name: 'shared', serverId: 'server-1' }]
    })
  ).rejects.toThrow(/cannot take ACP MCP server/u)
  expect(commandEnvelopes(readLog(fixture.log))).toEqual([])
})

async function expectResumePermission(
  request: RequestPermissionRequest | undefined,
  logPath: string,
  updates: Harness['updates']
): Promise<void> {
  expect(request?.sessionId).toBe('resume-session')
  expect(request?.toolCall.toolCallId).toBe('tool-resume-perm')
  expect(request?.toolCall.title).toBe('Run a shell command')
  expect(request?.toolCall.rawInput).toBe('echo hello')
  expect(permissionOptions(request).join(',')).toBe('allow_once,allow_always,reject_once,custom')
  const resolved = await waitForCommand(logPath, 'resolveInteraction', 'resolveInteraction command')
  expect(resolved.payload).toEqual({
    interactionId: 'resume-perm',
    answer: { optionId: 'allow-once' }
  })
  expect(updates).toEqual([])
  expect(commandsOfType(logPath, 'createSession')).toEqual([])
  const subscribe = readLog(logPath).find((entry) => entry.method === 'v4/conversation/subscribe')
  expect(subscribe?.params).toMatchObject({ topic: 'conversation/resume-session' })
}

it('resumes from a fragmented snapshot without replaying history or historical compaction', async () => {
  let permissionRequest: RequestPermissionRequest | undefined
  const permission = signalHandle()
  const { fixture, harness, start } = await startFixture('resume', {
    start: { sessionId: 'resume-session' },
    onPermission: async (request) => {
      permissionRequest = request
      permission.mark()
      return { outcome: { outcome: 'selected', optionId: 'allow-once' } }
    }
  })
  const { connection, updates } = harness
  expect(start.started).toMatchObject({ kind: 'resume', sessionId: 'resume-session' })
  await permission.seen
  await expectResumePermission(permissionRequest, fixture.log, updates)
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'continue' }]))
  await waitFor(
    () => chunkTexts(updates, 'agent_message_chunk').find((text) => text === 'live reply'),
    'resumed live reply'
  )
  expect(prompt.state).toBe('pending')
  writeGate(fixture.gate)
  expectPromptSettled(await prompt.outcome, 'end_turn')
  expect(chunkTexts(updates, 'agent_message_chunk')).toEqual(['live reply', '!'])
  expect(chunkTexts(updates, 'agent_thought_chunk')).toEqual([])
  expect(updateTypes(updates, 'tool_call')).toEqual([])
  expect(updateTypes(updates, 'compaction_update')).toEqual([])
  expect(updateTypes(updates, 'usage_update')).toEqual([])
})

async function expectLivePermission(
  fixture: ReturnType<typeof makeFixture>,
  prompt: PromptTrack,
  updates: Harness['updates']
): Promise<void> {
  const resolved = await waitForCommand(
    fixture.log,
    'resolveInteraction',
    'resolveInteraction command'
  )
  expect(resolved.sessionId).toBe('session-1')
  expect(resolved.payload).toEqual({
    interactionId: 'perm-1',
    answer: { optionId: 'allow-once' }
  })
  expectPromptSettled(await prompt.outcome, 'end_turn')
  expect(chunkTexts(updates, 'agent_message_chunk')).toEqual(['working'])
  expect(commandsOfType(fixture.log, 'resolveInteraction')).toHaveLength(1)
}

it('bridges a live permission interaction with offered option ids only', async () => {
  const permission = signalHandle()
  const { fixture, harness } = await startFixture('permission', {
    onPermission: async () => {
      permission.mark()
      return { outcome: { outcome: 'selected', optionId: 'allow-once' } }
    }
  })
  const prompt = trackPrompt(harness.connection.prompt([{ type: 'text', text: 'run a command' }]))
  await permission.seen
  await expectLivePermission(fixture, prompt, harness.updates)
})

type AbortVariant = 'cancelled-handler' | 'aborted-handler' | 'unoffered-option'

function createAbortPermission(variant: AbortVariant): {
  handler: AcpPermissionHandler
  seen: Promise<void>
  request: () => RequestPermissionRequest | undefined
  wasAborted: () => boolean
} {
  let request: RequestPermissionRequest | undefined
  const permission = signalHandle()
  let aborted = false
  const handler: AcpPermissionHandler = (value, context) => {
    request = value
    permission.mark()
    if (variant === 'cancelled-handler') {
      return { outcome: { outcome: 'cancelled' } }
    }
    if (variant === 'aborted-handler') {
      return new Promise<RequestPermissionResponse>((resolve) => {
        context.signal.addEventListener(
          'abort',
          () => {
            aborted = true
            resolve({ outcome: { outcome: 'cancelled' } })
          },
          { once: true }
        )
      })
    }
    return { outcome: { outcome: 'selected', optionId: 'not-offered' } }
  }
  return { handler, seen: permission.seen, request: () => request, wasAborted: () => aborted }
}

async function exerciseAbortPermission(variant: AbortVariant): Promise<void> {
  const adapter = createAbortPermission(variant)
  const { fixture, harness } = await startFixture('permission-abort', {
    onPermission: adapter.handler
  })
  const { connection, updates, diagnostics } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'run a command' }]))
  await adapter.seen
  if (variant === 'unoffered-option') {
    await waitFor(
      () => diagnostics.find((message) => message.includes('unavailable option')),
      'unavailable option diagnostic'
    )
  }
  expect(prompt.state).toBe('pending')
  await connection.cancel()
  await waitForCommand(fixture.log, 'stop', 'stop command')
  expect(prompt.state).toBe('pending')
  writeGate(fixture.gate, '.stop')
  expectPromptSettled(await prompt.outcome, 'cancelled')
  if (variant === 'aborted-handler') {
    expect(adapter.wasAborted()).toBe(true)
  }
  expect(commandsOfType(fixture.log, 'resolveInteraction')).toEqual([])
  expect(chunkTexts(updates, 'agent_message_chunk')).toEqual(['working'])
}

it.each(['cancelled-handler', 'aborted-handler', 'unoffered-option'] as const)(
  'never auto-approves or resolves a permission when the %s',
  async (variant) => {
    await exerciseAbortPermission(variant)
  }
)

it('diagnoses an unsupported interaction kind without resolving or claiming success', async () => {
  const { fixture, harness } = await startFixture('permission-unsupported')
  const { connection, diagnostics, updates } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'run a command' }]))
  await waitFor(
    () =>
      diagnostics.find((message) => message.includes('userInput interaction ui-1 is unsupported')),
    'unsupported interaction diagnostic'
  )
  expect(prompt.state).toBe('pending')
  await connection.cancel()
  await waitForCommand(fixture.log, 'stop', 'stop command')
  writeGate(fixture.gate, '.stop')
  expectPromptSettled(await prompt.outcome, 'cancelled')
  expect(commandsOfType(fixture.log, 'resolveInteraction')).toEqual([])
  expect(chunkTexts(updates, 'agent_message_chunk')).toEqual(['working'])
})

it('stops through the native stop command and settles only on the terminal projection', async () => {
  const { fixture, harness } = await startFixture('cancel')
  const { connection, updates } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'long task' }]))
  await waitFor(
    () => chunkTexts(updates, 'agent_message_chunk').find((text) => text === 'cancelling'),
    'cancel stream update'
  )
  expect(prompt.state).toBe('pending')
  await connection.cancel()
  const stop = await waitForCommand(fixture.log, 'stop', 'stop command')
  expect(stop.payload).toEqual({
    expectedForegroundExecutionId: 'fg-turn-1'
  })
  expect(prompt.state).toBe('pending')
  writeGate(fixture.gate, '.stop')
  expectPromptSettled(await prompt.outcome, 'cancelled')
})

it('rejects a failed turn with its authoritative error after ACK and streaming', async () => {
  const { fixture, harness } = await startFixture('turn-failure')
  const { connection, updates } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'fail' }]))
  await waitFor(
    () => chunkTexts(updates, 'agent_message_chunk').find((text) => text === 'about to fail'),
    'failure stream update'
  )
  expect(prompt.state).toBe('pending')
  writeGate(fixture.gate)
  expectPromptRejected(await prompt.outcome, (error) => {
    expect(error).toBeInstanceOf(AcpAgentError)
    expect(errorMessageOf(error)).toBe('provider exploded')
  })
})

it('deduplicates frames, resyncs on gaps and settles an in-flight prompt through commands/query', async () => {
  const { fixture, harness } = await startFixture('resync')
  const { connection, updates, diagnostics } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'resync me' }]))
  await waitFor(
    () => chunkTexts(updates, 'agent_message_chunk').find((text) => text === 'first'),
    'resync first chunk'
  )
  expect(prompt.state).toBe('pending')
  writeGate(fixture.gate, '.resync')
  const resync = await waitForLog(
    fixture.log,
    (entry) => entry.method === 'v4/conversation/resync',
    'resync request'
  )
  const subscribe = await waitForLog(
    fixture.log,
    (entry) => entry.method === 'v4/conversation/subscribe',
    'subscribe request'
  )
  const subscribeParams = requireRecord(subscribe.params, 'subscribe params')
  expect(resync.params).toEqual({
    subscriptionId: 'sub-1',
    base: null,
    forceSnapshot: true,
    topic: 'conversation/session-1',
    connectionId: subscribeParams.connectionId
  })
  const query = await waitForLog(
    fixture.log,
    (entry) => entry.method === 'v4/commands/query',
    'commands/query reconciliation'
  )
  const send = commandsOfType(fixture.log, 'sendText')[0]
  expect(query.params).toEqual({
    commands: [{ sessionId: 'session-1', commandId: send?.commandId }]
  })
  expectPromptSettled(await prompt.outcome, 'end_turn')
  expect(chunkTexts(updates, 'agent_message_chunk')).toEqual(['first'])
  expect(updateTypes(updates, 'compaction_update')).toEqual([])
  expect(diagnostics.some((message) => message.includes('resyncing conversation'))).toBe(true)
})

function expectCompactOutcome(
  outcomeKind: 'success' | 'failed' | 'noop' | 'cancelled',
  outcome: PromptOutcome,
  updates: Harness['updates'],
  diagnostics: string[]
): void {
  const compactions = updateTypes(updates, 'compaction_update')
  const statuses = compactions.map((update) => update.status)
  if (outcomeKind === 'cancelled') {
    expectPromptSettled(outcome, 'cancelled')
    expect(statuses).toEqual(['in_progress', 'cancelled'])
    return
  }
  if (outcomeKind === 'success') {
    expectPromptSettled(outcome, 'end_turn')
    expect(statuses).toEqual(['in_progress', 'completed'])
    expect(new Set(compactions.map((update) => update.compactionId)).size).toBe(1)
    return
  }
  if (outcomeKind === 'failed') {
    expectCompactError(outcome, 'ZCode compaction failed')
    expect(statuses).toEqual(['in_progress', 'failed'])
    expect(compactions.at(-1)?.error).toContain('failed')
    return
  }
  expectCompactError(outcome, 'noop')
  expect(statuses).toEqual(['in_progress'])
  expect(diagnostics.some((message) => message.includes('noop'))).toBe(true)
}

function expectCompactError(outcome: PromptOutcome, message: string): void {
  expectPromptRejected(outcome, (error) => {
    expect(error).toBeInstanceOf(AcpAgentError)
    expect(errorMessageOf(error)).toContain(message)
  })
}

it.each(['success', 'failed', 'noop', 'cancelled'] as const)(
  'maps manual /compact %s only from the native compact marker',
  async (outcomeKind) => {
    const { fixture, harness } = await startFixture('compact', { outcome: outcomeKind })
    const { connection, updates, diagnostics } = harness
    const prompt = trackPrompt(connection.prompt([{ type: 'text', text: '/compact' }]))
    await waitFor(
      () =>
        updateTypes(updates, 'compaction_update').find((update) => update.status === 'in_progress'),
      'in-progress compaction update'
    )
    expect(prompt.state).toBe('pending')
    if (outcomeKind === 'cancelled') {
      await connection.cancel()
      await waitForCommand(fixture.log, 'stop', 'compact stop command')
      expect(prompt.state).toBe('pending')
      writeGate(fixture.gate, '.stop')
    } else {
      writeGate(fixture.gate, '.compact')
    }
    expectCompactOutcome(outcomeKind, await prompt.outcome, updates, diagnostics)
    const commands = commandEnvelopes(readLog(fixture.log))
    const compact = commands.find((params) => params.type === 'compact')
    expect(compact).toMatchObject({
      sessionId: 'session-1',
      payload: {},
      workspace: { workspacePath: process.cwd(), workspaceKey: process.cwd() }
    })
    expect(commands.some((params) => params.type === 'sendText')).toBe(false)
  }
)

it('rejects /compact with instructions without sending any ZCode command', async () => {
  const { fixture, harness } = await startFixture('compact', { outcome: 'success' })
  const { connection, updates } = harness
  const prompt = trackPrompt(
    connection.prompt([{ type: 'text', text: '/compact focus on the failing tests' }])
  )
  expectPromptRejected(await prompt.outcome, (error) => {
    expect(error).toBeInstanceOf(AcpAgentError)
    expect(errorMessageOf(error)).toContain('does not accept instructions')
  })
  const commands = commandEnvelopes(readLog(fixture.log))
  expect(
    commands.filter((params) => params.type === 'compact' || params.type === 'sendText')
  ).toEqual([])
  expect(updates).toEqual([])
})

it('forwards live auto-compaction markers and still settles the turn from its header', async () => {
  const { fixture, harness } = await startFixture('auto-compact')
  const { connection, updates } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'work' }]))
  await waitFor(
    () =>
      updateTypes(updates, 'compaction_update').find((update) => update.status === 'in_progress'),
    'auto in-progress compaction'
  )
  expect(prompt.state).toBe('pending')
  writeGate(fixture.gate, '.compact')
  expectPromptSettled(await prompt.outcome, 'end_turn')
  expect(updateTypes(updates, 'compaction_update').map((update) => update.status)).toEqual([
    'in_progress',
    'completed'
  ])
  expect(commandEnvelopes(readLog(fixture.log)).some((params) => params.type === 'compact')).toBe(
    false
  )
})

it('rejects an active prompt with exit diagnostics when the app-server crashes mid-turn', async () => {
  const { harness } = await startFixture('exit-during-turn')
  const { connection, exits } = harness
  const prompt = trackPrompt(connection.prompt([{ type: 'text', text: 'work' }]))
  expectPromptRejected(await prompt.outcome, (error) => {
    expect(error).toBeInstanceOf(AcpAgentExitedError)
    expect(errorMessageOf(error)).toContain('zcode fixture turn crash')
  })
  await waitFor(() => exits[0], 'exit event')
  expect(exits[0].expected).toBe(false)
  expect(connection.exitStatus?.code).toBe(9)
  expect(await connection.close()).toBe(true)
})

it('fails closed on non-protocol stdout instead of treating stray output as success', async () => {
  const fixture = makeFixture('invalid-line')
  const harness = createHarness(fixture.launch)
  const { connection, closes } = harness
  await connection.initialize()
  const failure = await connection.start({ cwd: process.cwd(), mcpServers: [] }).then(
    () => null,
    (error: unknown) => error
  )
  expect(failure).toBeInstanceOf(Error)
  expect(errorMessageOf(failure)).toContain('invalid protocol output')
  expect(closes.length).toBeGreaterThan(0)
  expect(await connection.close()).toBe(true)
})
