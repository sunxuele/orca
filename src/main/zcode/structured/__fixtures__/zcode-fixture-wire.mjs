import { appendFileSync } from 'node:fs'

function crc32Hex(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
    }
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

export class FixtureState {
  constructor({ scenario, outcome, logPath }) {
    this.scenario = scenario
    this.outcome = outcome
    this.logPath = logPath
    this.sessionId = scenario === 'resume' ? 'resume-session' : 'session-1'
    this.logEpoch = scenario === 'resume' ? 'epoch-resume' : 'epoch-1'
    this.seq = 0
    this.revision = 1
    this.subscriptionId = 'sub-1'
    this.subscriptionCount = 0
    this.frameCounter = 0
    this.ordinal = 0
    this.nextRowId = 1
    this.turnNumber = 0
    this.currentPending = []
    this.snapshotControlOverride = null
    this.modelConfig = null
    this.rows = new Map()
    this.acks = new Map()
    this.turns = new Map()
    this.sendCommands = []
  }

  record(message) {
    if (this.logPath) {
      appendFileSync(this.logPath, `${JSON.stringify(message)}\n`)
    }
    if (Object.hasOwn(message, 'jsonrpc')) {
      process.stderr.write('fixture received JSON-RPC instead of native ZCode NDJSON\n')
      process.exit(2)
    }
  }

  send(value) {
    process.stdout.write(`${JSON.stringify(value)}\n`)
  }

  topic() {
    return `conversation/${this.sessionId}`
  }

  sendWire(logical, options = {}) {
    this.ordinal += 1
    const base = {
      wireVersion: 3,
      deliveryKind: options.deliveryKind ?? 'online',
      logicalFrameId: options.frameId ?? `frame-${++this.frameCounter}`,
      logicalFrameOrdinal: this.ordinal,
      topic: this.topic(),
      subscriptionId: this.subscriptionId
    }
    if (!options.fragments) {
      this.send({
        method: 'v4/conversation/frame',
        params: { ...base, kind: 'complete', frame: logical }
      })
      return
    }
    const bytes = Buffer.from(JSON.stringify(logical), 'utf8')
    const split = Math.max(1, Math.floor(bytes.length / 2))
    const parts = [bytes.subarray(0, split), bytes.subarray(split)].filter(
      (part) => part.length > 0
    )
    const checksum = crc32Hex(bytes)
    for (let index = 0; index < parts.length; index += 1) {
      this.send({
        method: 'v4/conversation/frame',
        params: {
          ...base,
          kind: 'fragment',
          fragmentIndex: index,
          fragmentCount: parts.length,
          logicalBytes: bytes.length,
          checksum: { algorithm: 'crc32', value: checksum },
          dataBase64: parts[index].toString('base64')
        }
      })
    }
  }

  runningControl(commandId, turnId) {
    return {
      phase: 'running',
      canStop: true,
      stopState: 'stoppable',
      activeWorks: [
        {
          kind: 'primaryTurn',
          sourceCommandId: commandId,
          foregroundExecutionId: `fg-${turnId}`
        }
      ]
    }
  }

  idleControl(phase, lastError = null) {
    return { phase, canStop: false, stopState: 'idle', activeWorks: [], lastError }
  }

  snapshotControl() {
    if (this.snapshotControlOverride) {
      return this.snapshotControlOverride
    }
    return this.scenario === 'resume'
      ? this.idleControl('completedSuccess')
      : this.idleControl('draft')
  }

  snapshot() {
    return {
      protocolVersion: 1,
      sessionId: this.sessionId,
      logEpoch: this.logEpoch,
      seq: this.seq,
      revision: this.revision,
      control: this.snapshotControl(),
      ...(this.modelConfig ? { config: this.modelConfig } : {}),
      usage: {
        contextWindow: { usedTokens: 10, maxTokens: 1000, autoCompactThresholdTokens: 800 },
        cumulative: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0
        }
      },
      pendingInteractions: this.currentPending,
      rows: {
        window: [...this.rows.values()],
        totalCount: this.rows.size,
        firstRowId: this.rows.size > 0 ? Math.min(...this.rows.keys()) : null
      }
    }
  }

  sendSnapshot(options = {}) {
    const snap = this.snapshot()
    this.sendWire(
      {
        topic: this.topic(),
        subscriptionId: this.subscriptionId,
        fromSeq: 0,
        toSeq: snap.seq,
        sentAt: Date.now(),
        payload: { kind: 'snapshot', snapshot: snap }
      },
      {
        deliveryKind: options.deliveryKind ?? 'initial',
        frameId: options.frameId ?? `frame-snapshot-${++this.frameCounter}`,
        fragments: options.fragments ?? false
      }
    )
  }

  sendDelta(ops, options = {}) {
    const fromSeq = this.seq
    this.seq += 1
    const logical = {
      topic: this.topic(),
      subscriptionId: this.subscriptionId,
      fromSeq,
      toSeq: this.seq,
      sentAt: Date.now(),
      payload: { kind: 'deltas', deltas: ops }
    }
    const delivery = {
      deliveryKind: options.deliveryKind ?? 'online',
      frameId: options.frameId ?? `frame-delta-${this.seq}-${++this.frameCounter}`,
      fragments: options.fragments ?? false
    }
    this.sendWire(logical, delivery)
    if (options.duplicate) {
      this.sendWire(logical, delivery)
    }
  }

  setRow(row) {
    this.rows.set(row.rowId, row)
    return row
  }

  ackFor(commandId, status = 'accepted', extra = {}) {
    const ack = { commandId, status, revisionAtDecision: this.revision, ...extra }
    this.acks.set(commandId, ack)
    return ack
  }

  respond(id, result) {
    this.send({ id, result })
  }

  replyAck(requestId, envelope, status = 'accepted', extra = {}) {
    const ack = this.ackFor(envelope.commandId, status, extra)
    this.respond(requestId, ack)
    return ack
  }

  errorResponse(id, code, message) {
    this.send({ id, error: { code, message } })
  }

  permissionInteraction(interactionId) {
    return {
      interactionId,
      kind: 'permission',
      anchorRowId: 1,
      createdAt: Date.now(),
      payload: {
        kind: 'permission',
        toolCallId: `tool-${interactionId}`,
        toolName: 'Bash',
        summary: 'Run a shell command',
        detail: 'echo hello',
        options: [
          { optionId: 'allow-once', label: 'Allow once', kind: 'allowOnce' },
          { optionId: 'allow-always', label: 'Always allow', kind: 'allowAlways' },
          { optionId: 'deny', label: 'Deny', kind: 'deny' },
          { optionId: 'custom', label: 'Custom answer', kind: 'custom' }
        ]
      }
    }
  }

  createTurn(commandId, turnId) {
    const header = this.setRow({
      rowId: this.nextRowId++,
      kind: 'turnHeader',
      turnId,
      origin: 'userInput',
      executionKind: 'agent',
      sourceCommandId: commandId,
      state: 'running',
      startedAt: Date.now()
    })
    this.turns.set(commandId, { turnId, headerRowId: header.rowId, state: 'running' })
    this.sendDelta([
      { op: 'state.updated', patch: { control: this.runningControl(commandId, turnId) } },
      { op: 'row.appended', row: header }
    ])
    return this.turns.get(commandId)
  }

  finishTurn(commandId, state, lastError = null, options = {}) {
    const turn = this.turns.get(commandId)
    if (!turn) {
      return
    }
    turn.state = state
    const phase =
      state === 'failed'
        ? 'error'
        : state === 'completedInterrupted'
          ? 'completedInterrupted'
          : 'completedSuccess'
    const ops = [
      { op: 'state.updated', patch: { control: this.idleControl(phase, lastError) } },
      {
        op: 'row.upserted',
        row: { ...this.rows.get(turn.headerRowId), state, endedAt: Date.now() }
      }
    ]
    if (options.extraOps) {
      ops.push(...options.extraOps)
    }
    this.sendDelta(ops)
  }
}
