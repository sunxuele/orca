import { existsSync, rmSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { FixtureState } from './zcode-fixture-wire.mjs'

const scenario = process.argv[2] ?? 'handshake'
const outcome = process.argv[3] ?? 'success'
const gateBase = process.env.ZCODE_FIXTURE_GATE
const f = new FixtureState({ scenario, outcome, logPath: process.env.ZCODE_FIXTURE_LOG })
const fragmentInitialSnapshot = scenario === 'resume'

function waitGate(suffix = '') {
  if (!gateBase) {
    return Promise.resolve()
  }
  const file = `${gateBase}${suffix}`
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (!existsSync(file)) {
        return
      }
      clearInterval(timer)
      rmSync(file, { force: true })
      resolve()
    }, 5)
  })
}

function appendText(rowId, append) {
  f.sendDelta([{ op: 'row.delta', rowId, path: 'text', append }])
}

function runCancelTurn({ assistant }) {
  appendText(assistant.rowId, 'cancelling')
}

async function runResumeTurn({ commandId, turnId, assistant }) {
  appendText(assistant.rowId, 'live reply')
  const marker = f.setRow({
    rowId: f.nextRowId++,
    kind: 'timelineMarker',
    turnId,
    marker: { type: 'fork', label: 'marker' }
  })
  f.sendDelta([{ op: 'row.appended', row: marker }])
  await waitGate('')
  appendText(assistant.rowId, '!')
  f.finishTurn(commandId, 'completedSuccess')
}

async function runTurnFailure({ commandId, assistant }) {
  appendText(assistant.rowId, 'about to fail')
  await waitGate('')
  const lastError = {
    code: 'provider_error',
    message: 'provider exploded',
    recoverable: false,
    at: Date.now(),
    source: 'provider'
  }
  f.finishTurn(commandId, 'failed', lastError)
}

function runPermissionTurn({ assistant }) {
  appendText(assistant.rowId, 'working')
  const interaction =
    scenario === 'permission-unsupported'
      ? {
          interactionId: 'ui-1',
          kind: 'userInput',
          anchorRowId: 1,
          createdAt: Date.now(),
          payload: { kind: 'userInput', prompt: 'Fixture needs input' }
        }
      : f.permissionInteraction('perm-1')
  f.currentPending = [interaction]
  f.sendDelta([{ op: 'state.updated', patch: { pendingInteractions: [interaction] } }])
}

function gapLogicalFrame() {
  return {
    topic: f.topic(),
    subscriptionId: f.subscriptionId,
    fromSeq: f.seq + 5,
    toSeq: f.seq + 8,
    sentAt: Date.now(),
    payload: {
      kind: 'deltas',
      deltas: [
        {
          op: 'row.appended',
          row: {
            rowId: 900,
            kind: 'assistantText',
            text: 'gap-should-not-apply',
            state: 'complete'
          }
        }
      ]
    }
  }
}

async function runResyncTurn({ assistant }) {
  f.sendDelta([{ op: 'row.delta', rowId: assistant.rowId, path: 'text', append: 'first' }], {
    frameId: 'frame-first-chunk',
    duplicate: true
  })
  await waitGate('.resync')
  f.sendWire(gapLogicalFrame(), { frameId: 'frame-gap' })
}

async function runAutoCompactTurn({ commandId, turnId, assistant }) {
  appendText(assistant.rowId, 'working')
  const marker = f.setRow({
    rowId: f.nextRowId++,
    kind: 'timelineMarker',
    turnId,
    marker: { type: 'compact', origin: 'auto', status: 'running', tokensBefore: 200 }
  })
  f.sendDelta([{ op: 'row.appended', row: marker }])
  await waitGate('.compact')
  const done = f.setRow({
    ...marker,
    marker: {
      type: 'compact',
      origin: 'auto',
      status: 'success',
      tokensBefore: 200,
      tokensAfter: 40
    }
  })
  f.sendDelta([{ op: 'row.upserted', row: done }])
  f.finishTurn(commandId, 'completedSuccess')
}

function runHandshakeExtras(turnId) {
  const reasoning = f.setRow({
    rowId: f.nextRowId++,
    kind: 'reasoning',
    turnId,
    text: '',
    state: 'streaming'
  })
  f.sendDelta([{ op: 'row.appended', row: reasoning }])
  appendText(reasoning.rowId, 'planning')
  const tool = f.setRow({
    rowId: f.nextRowId++,
    kind: 'toolCall',
    turnId,
    toolCallId: 'call-1',
    toolName: 'Bash',
    status: 'running',
    inputText: 'npm test',
    input: { command: 'npm test' },
    output: { text: '' }
  })
  f.sendDelta([{ op: 'row.appended', row: tool }])
  f.sendDelta([{ op: 'row.delta', rowId: tool.rowId, path: 'output.text', append: 'ok' }])
  const done = f.setRow({ ...tool, status: 'success', output: { text: 'ok' } })
  f.sendDelta([{ op: 'row.upserted', row: done }])
}

async function runHandshakeTurn({ commandId, turnId, assistant }) {
  appendText(assistant.rowId, `reply-${f.turnNumber}`)
  if (f.turnNumber === 1) {
    runHandshakeExtras(turnId)
  }
  await waitGate('')
  f.finishTurn(commandId, 'completedSuccess')
}

async function runDefaultTurn({ commandId, assistant }) {
  appendText(assistant.rowId, 'ok')
  await waitGate('')
  f.finishTurn(commandId, 'completedSuccess')
}

const normalTurnHandlers = {
  handshake: runHandshakeTurn,
  resume: runResumeTurn,
  'turn-failure': runTurnFailure,
  permission: runPermissionTurn,
  'permission-abort': runPermissionTurn,
  'permission-unsupported': runPermissionTurn,
  cancel: runCancelTurn,
  resync: runResyncTurn,
  'auto-compact': runAutoCompactTurn
}

async function startNormalTurn(envelope) {
  f.turnNumber += 1
  const commandId = envelope.commandId
  const turnId = `turn-${f.turnNumber}`
  if (!f.createTurn(commandId, turnId)) {
    return
  }
  const assistant = f.setRow({
    rowId: f.nextRowId++,
    kind: 'assistantText',
    turnId,
    text: '',
    state: 'streaming'
  })
  f.sendDelta([{ op: 'row.appended', row: assistant }])
  const run = normalTurnHandlers[scenario] ?? runDefaultTurn
  await run({ commandId, turnId, assistant })
}

function finishResync(commandId) {
  const turn = f.turns.get(commandId)
  if (!turn) {
    return
  }
  turn.state = 'completedSuccess'
  f.rows.clear()
  f.rows.set(turn.headerRowId, {
    rowId: turn.headerRowId,
    kind: 'userInput',
    text: 'gap request',
    origin: 'realUser'
  })
  f.rows.set(turn.headerRowId + 1, {
    rowId: turn.headerRowId + 1,
    kind: 'assistantText',
    text: 'recovered answer',
    state: 'complete'
  })
  f.seq = 12
  f.revision += 1
  f.currentPending = []
  f.snapshotControlOverride = f.idleControl('completedSuccess')
}

function handleResolve(envelope, requestId) {
  const payload = envelope.payload
  const interaction = f.currentPending.find((item) => item.interactionId === payload?.interactionId)
  if (!interaction) {
    f.replyAck(requestId, envelope, 'noop')
    return
  }
  const offered = interaction.payload?.options?.some(
    (option) => option.optionId === payload?.answer?.optionId
  )
  if (!offered) {
    f.replyAck(requestId, envelope, 'rejected', {
      reasonCode: 'fault.command.invalidOption',
      message: 'Option was not offered for this interaction'
    })
    return
  }
  f.currentPending = f.currentPending.filter((item) => item.interactionId !== payload.interactionId)
  f.replyAck(requestId, envelope, 'accepted', {
    result: {
      type: 'resolveInteraction',
      resolvedBy: { clientId: envelope.clientId, optionId: payload.answer.optionId }
    }
  })
  if (scenario === 'permission' || scenario === 'resume') {
    f.sendDelta([{ op: 'state.updated', patch: { pendingInteractions: [] } }])
  }
  if (scenario === 'permission') {
    const activeCommandId = f.sendCommands.at(-1)
    if (activeCommandId) {
      f.finishTurn(activeCommandId, 'completedSuccess')
    }
  }
}

function handleSubscribe(message) {
  f.subscriptionCount += 1
  f.subscriptionId = `sub-${f.subscriptionCount}`
  f.respond(message.id, {
    ack: {
      subscriptionId: f.subscriptionId,
      mode: 'snapshot',
      logEpoch: f.logEpoch,
      openTiming: {}
    }
  })
  f.sendSnapshot({
    frameId: `frame-initial-${f.subscriptionCount}`,
    fragments: fragmentInitialSnapshot
  })
}

function markResyncRecovery() {
  const activeCommandId = f.sendCommands.at(-1)
  if (!activeCommandId) {
    return
  }
  finishResync(activeCommandId)
  f.acks.set(activeCommandId, {
    ...f.acks.get(activeCommandId),
    turn: {
      turnId: f.turns.get(activeCommandId)?.turnId ?? 'turn-1',
      state: 'completedSuccess'
    }
  })
}

function handleResync(message) {
  const params = message.params
  if (!params || params.subscriptionId !== f.subscriptionId) {
    f.errorResponse(message.id, -32602, 'unknown subscription')
    return
  }
  if (scenario === 'resync') {
    markResyncRecovery()
  }
  f.respond(message.id, {
    ack: { subscriptionId: f.subscriptionId, mode: 'snapshot', logEpoch: f.logEpoch }
  })
  f.sendSnapshot({
    frameId: `frame-recovery-${++f.frameCounter}`,
    deliveryKind: 'recovery'
  })
}

function handleQuery(message) {
  const commands = Array.isArray(message.params?.commands) ? message.params.commands : []
  const results = commands.map((command) => {
    const stored = f.acks.get(command.commandId)
    const ack = stored ? { ...stored } : null
    const turnInfo = ack?.turn
    if (ack) {
      delete ack.turn
    }
    return {
      key: { sessionId: command.sessionId, commandId: command.commandId },
      result: ack ?? 'unknown',
      ...(turnInfo ? { turn: turnInfo } : {})
    }
  })
  f.respond(message.id, { results })
}

function handleCreateSession(envelope, requestId) {
  if (scenario === 'resume') {
    f.replyAck(requestId, envelope, 'failed', {
      reasonCode: 'fault.command.unexpected',
      message: 'resume must not create a session'
    })
    return
  }
  if (!envelope.payload?.workspaceId) {
    f.replyAck(requestId, envelope, 'rejected', {
      reasonCode: 'fault.command.invalidPayload',
      message: 'workspaceId is required'
    })
    return
  }
  setupSession()
  f.replyAck(requestId, envelope, 'accepted', {
    result: { type: 'createSession', sessionId: f.sessionId }
  })
}

function handleSendText(envelope, requestId) {
  f.sendCommands.push(envelope.commandId)
  f.replyAck(requestId, envelope, 'accepted', {
    result: {
      type: 'inputAccepted',
      delivery: 'startNow',
      inputId: `input-${f.sendCommands.length}`,
      messageId: `message-${f.sendCommands.length}`
    }
  })
  if (scenario === 'exit-during-turn') {
    setImmediate(() => {
      process.stderr.write('zcode fixture turn crash\n')
      process.exit(9)
    })
    return
  }
  void startNormalTurn(envelope)
}

async function completeManualCompact(marker) {
  await waitGate('.compact')
  const done = f.setRow({
    ...marker,
    marker: {
      type: 'compact',
      origin: 'manual',
      status: outcome,
      tokensBefore: 120,
      ...(outcome === 'success' ? { tokensAfter: 30 } : {})
    }
  })
  f.sendDelta([{ op: 'row.upserted', row: done }])
}

function handleCompact(envelope, requestId) {
  f.sendCommands.push(envelope.commandId)
  f.replyAck(requestId, envelope)
  const marker = f.setRow({
    rowId: f.nextRowId++,
    kind: 'timelineMarker',
    sourceCommandId: envelope.commandId,
    marker: { type: 'compact', origin: 'manual', status: 'running', tokensBefore: 120 }
  })
  f.sendDelta([{ op: 'row.appended', row: marker }])
  if (outcome !== 'cancelled') {
    void completeManualCompact(marker)
  }
}

async function finishCompactCancellation() {
  await waitGate('.stop')
  const marker = [...f.rows.values()].find(
    (row) => row.kind === 'timelineMarker' && row.marker?.type === 'compact'
  )
  if (!marker) {
    return
  }
  const done = f.setRow({
    ...marker,
    marker: { type: 'compact', origin: 'manual', status: 'cancelled', tokensBefore: 120 }
  })
  f.sendDelta([{ op: 'row.upserted', row: done }])
}

async function finishInterruptedStop(clearPending = false) {
  await waitGate('.stop')
  const activeCommandId = f.sendCommands.at(-1)
  if (!activeCommandId) {
    return
  }
  f.finishTurn(
    activeCommandId,
    'completedInterrupted',
    null,
    clearPending ? { extraOps: [{ op: 'state.updated', patch: { pendingInteractions: [] } }] } : {}
  )
}

function handleStop(envelope, requestId) {
  f.replyAck(requestId, envelope)
  if (scenario === 'compact' && outcome === 'cancelled') {
    void finishCompactCancellation()
    return
  }
  if (scenario === 'permission-abort' || scenario === 'permission-unsupported') {
    f.currentPending = []
    void finishInterruptedStop(true)
    return
  }
  void finishInterruptedStop()
}

function handleUnsupportedCommand(envelope, requestId) {
  f.replyAck(requestId, envelope, 'rejected', {
    reasonCode: 'fault.command.unsupported',
    message: `fixture does not implement ${envelope.type}`
  })
}

function modelConfigFor(provider, model, thought) {
  const thoughtLevels = ['disabled', 'low', 'high', 'max']
  return {
    provider,
    model,
    thought: thoughtLevels.includes(thought) ? thought : 'max',
    thoughtLevels,
    followupMode: 'queue',
    mode: 'build',
    modelSelection: {
      providerId: provider,
      modelId: model,
      options: { reasoningLevel: thoughtLevels.includes(thought) ? thought : 'max' }
    },
    planEnabled: false
  }
}

function handleSwitchModelConfig(envelope, requestId) {
  if (envelope.baseRevision !== f.revision) {
    f.replyAck(requestId, envelope, 'stale', {
      reasonCode: 'proto.staleRevision',
      message: 'stale revision'
    })
    return
  }
  const payload = envelope.payload ?? {}
  f.revision += 1
  f.modelConfig = modelConfigFor(payload.provider, payload.model, payload.thought)
  f.replyAck(requestId, envelope, 'accepted', { result: { type: 'switchModelConfig' } })
  f.sendDelta([{ op: 'state.updated', patch: { config: f.modelConfig, revision: f.revision } }])
}

const commandHandlers = {
  createSession: handleCreateSession,
  sendText: handleSendText,
  compact: handleCompact,
  stop: handleStop,
  resolveInteraction: handleResolve,
  switchModelConfig: handleSwitchModelConfig
}

async function handleRequest(message) {
  f.record(message)
  if (message.method === 'v4/conversation/subscribe') {
    handleSubscribe(message)
    return
  }
  if (message.method === 'v4/conversation/resync') {
    handleResync(message)
    return
  }
  if (message.method === 'v4/commands/query') {
    handleQuery(message)
    return
  }
  if (message.method !== 'v4/command') {
    f.errorResponse(message.id, -32601, `fixture does not handle ${message.method}`)
    return
  }
  const envelope = message.params
  if (!envelope || typeof envelope !== 'object') {
    f.errorResponse(message.id, -32602, 'missing command envelope')
    return
  }
  const handler = commandHandlers[envelope.type] ?? handleUnsupportedCommand
  await handler(envelope, message.id)
}

function seedResumeRows() {
  f.setRow({
    rowId: f.nextRowId++,
    kind: 'turnHeader',
    origin: 'userInput',
    state: 'completedSuccess',
    sourceCommandId: 'old-command'
  })
  f.setRow({
    rowId: f.nextRowId++,
    kind: 'assistantText',
    text: 'historical answer',
    state: 'complete'
  })
  f.setRow({
    rowId: f.nextRowId++,
    kind: 'reasoning',
    text: 'historical thought',
    state: 'complete'
  })
  f.setRow({
    rowId: f.nextRowId++,
    kind: 'toolCall',
    toolCallId: 'old-tool',
    toolName: 'Read',
    status: 'success',
    inputText: 'x',
    output: { text: 'done' }
  })
  f.setRow({
    rowId: f.nextRowId++,
    kind: 'timelineMarker',
    sourceCommandId: 'old-compact',
    marker: {
      type: 'compact',
      origin: 'manual',
      status: 'success',
      tokensBefore: 100,
      tokensAfter: 20
    }
  })
  f.currentPending = [f.permissionInteraction('resume-perm')]
  f.seq = 3
  f.revision = 5
}

function setupSession() {
  f.rows.clear()
  f.acks.clear()
  f.turns.clear()
  f.sendCommands.length = 0
  f.currentPending = []
  f.nextRowId = 1
  f.turnNumber = 0
  f.seq = 0
  f.revision = 1
  f.subscriptionCount = 0
  f.snapshotControlOverride = null
  f.modelConfig = null
  if (scenario === 'resume') {
    f.sessionId = 'resume-session'
    f.logEpoch = 'epoch-resume'
    seedResumeRows()
  }
  if (scenario === 'models') {
    f.modelConfig = modelConfigFor('deepseek', 'deepseek-flash', 'high')
  }
}

function handleLine(line) {
  if (scenario === 'exit-on-create') {
    process.stderr.write('zcode fixture crashed: no credentials\n')
    process.exit(7)
    return
  }
  if (scenario === 'invalid-line') {
    process.stdout.write('this is not zcode ndjson\n')
    return
  }
  let message
  try {
    message = JSON.parse(line)
  } catch {
    process.stderr.write('fixture received invalid JSON input\n')
    process.exit(3)
    return
  }
  void handleRequest(message).catch((error) => {
    process.stderr.write(`fixture handler failed: ${String(error)}\n`)
    process.exit(1)
  })
}

if (scenario === 'resume') {
  setupSession()
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', handleLine)
