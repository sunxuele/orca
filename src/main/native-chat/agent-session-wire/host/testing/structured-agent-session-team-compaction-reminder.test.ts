import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { constants, zstdCompressSync } from 'node:zlib'
import { afterEach, expect, it } from 'vitest'
import { agentSessionCompactionRow } from '../../../../../shared/agent-session/conversation-context/agent-session-compaction'
import { agentSessionConversationCommandFields } from '../../../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import { agentSessionFailureFact } from '../../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../../shared/agent-session/failures/agent-session-failure-words'
import {
  agentJournalItemKey,
  agentJournalSubmissionKey
} from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentMessageSource } from '../../../../../shared/agent-session/journal/agent-session-message-source'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { computeAgentSessionPayloadFingerprint } from '../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import {
  agentSessionMessagePayload,
  agentSessionSendBodyFingerprint
} from '../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { projectAgentTeamCompactionReminder } from '../../../../../shared/orchestration/agent-team-prompt'
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../../../antigravity/antigravity-acp-launch-spec'
import { readAntigravityTeamCompactionId } from '../../../../antigravity/antigravity-team-compaction'
import { AcpStructuredLane } from '../../../../acp/journal/acp-structured-lane'
import { acpStructuredAgentDefinition } from '../../../../acp/session/acp-structured-agent-definitions'
import { DSH_LAUNCH_SPEC } from '../../../../dsh/dsh-acp-launch-spec'
import { dshEncodedCwdBucket } from '../../../../dsh/dsh-transcript-import'
import { readDshTeamCompactionId } from '../../../../dsh/dsh-team-compaction'
import { agentSessionRecordFixture } from '../../../testing/agent-session-record-test-fixture'
import { providerTimelineSink } from '../../../agent-session-timeline/provider-timeline-plan'
import { OrchestrationDb } from '../../../../runtime/orchestration/db/orchestration-db'
import type { TeamSessionBinding } from '../../../../runtime/orchestration/team/team-plan-types'
import { readTeamSessionBinding as readBindingFromDb } from '../../../../runtime/orchestration/team/team-store'
import { writeTeamSessionBindingInWorker } from '../../../../runtime/orchestration/team/team-store-writes'
import { structuredAgentsDeclaringNothing } from '../../providers/testing/structured-agent-session-adapter-router.test-fixture'
import { createStructuredAgentSessionLogger } from '../structured-agent-session-logger'
import {
  teamCompactionReminderKey,
  withTeamCoordinatorCompactionReminder
} from '../../structured-agent-session-team-compaction-reminder'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD,
  hostTestMessage,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  eventually,
  type RigSendOptions
} from './structured-agent-session-queued-message-rig-provider.test-fixture'

type BindingKind = 'team' | 'worker' | 'normal'
type Provider = 'codex' | 'claude' | 'dsh' | 'antigravity'
type SourceState = { journal: string | null; automatic: string | null }
const ACP_PROVIDERS: ReadonlySet<Provider> = new Set(['dsh', 'antigravity'])
const COORDINATOR_RESPONSIBILITY = 'review architecture and dispatch fixes'
const COMPACTION_REMINDER = projectAgentTeamCompactionReminder(COORDINATOR_RESPONSIBILITY)

const MAIL: AgentMessageSource = {
  kind: 'agent',
  senders: [],
  orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId: null, messages: [] }
}

let rig: QueuedMessageTestRig | undefined
let db: OrchestrationDb | undefined
let compactionReads = 0
let dshCompactionReads = 0
let antigravityCompactionReads = 0
const tempDirs: string[] = []

afterEach(async () => {
  db?.close()
  db = undefined
  await rig?.dispose()
  rig = undefined
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function teamBinding(
  sessionId: string,
  provider: Provider | 'agy' | 'zcode',
  kind: BindingKind
): TeamSessionBinding | null {
  if (kind === 'normal') {
    return null
  }
  const team: RepoAgentTeam = {
    coordinator: {
      agent: provider === 'agy' ? 'antigravity' : provider,
      responsibility: COORDINATOR_RESPONSIBILITY
    },
    workers: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        agent: provider === 'codex' ? 'claude' : 'codex',
        responsibility: 'Do the work.'
      }
    ]
  }
  return {
    sessionId,
    workspaceId: 'workspace-1',
    repoId: 'repo-1',
    provider,
    mode: kind === 'team' ? 'team' : 'none',
    team: kind === 'team' ? team : null,
    templateId: null
  }
}

async function createRig(options: {
  binding?: BindingKind
  provider?: Provider
  dshHome?: string
}): Promise<{ current: QueuedMessageTestRig; file: string }> {
  const bindingKind = options.binding ?? 'normal'
  const provider = options.provider ?? 'codex'
  let current: QueuedMessageTestRig | undefined
  compactionReads = 0
  dshCompactionReads = 0
  antigravityCompactionReads = 0
  const acpProvider = ACP_PROVIDERS.has(provider)
  const created = await createQueuedMessageTestRig({
    ...(provider === 'claude' ? { agent: 'claude' as const } : {}),
    restartable: true,
    ...(acpProvider
      ? {
          attach: {
            provider,
            agent: provider,
            providerHandle: undefined,
            accountHome:
              provider === 'dsh'
                ? { variable: 'DSH_HOME', path: options.dshHome ?? '/private-fixture/dsh' }
                : { variable: 'GEMINI_HOME', path: '/private-fixture/gemini' }
          }
        }
      : {}),
    hostDeps: {
      ...(acpProvider
        ? {
            agents: structuredAgentsDeclaringNothing([
              acpStructuredAgentDefinition(
                provider === 'dsh' ? DSH_LAUNCH_SPEC : ANTIGRAVITY_LAUNCH_SPEC
              )
            ])
          }
        : {}),
      turnContext: withTeamCoordinatorCompactionReminder(undefined, {
        readCompactionItemId: async (sessionId) => {
          compactionReads += 1
          return current
            ? (await current.host.journalReads(sessionId)).latestCompactionItemId()
            : null
        },
        readTeamSessionBinding: (sessionId) => (db ? readBindingFromDb(db, sessionId) : null),
        readRecord: (sessionId) => current?.store.getRecord(sessionId),
        readDshCompactionId: async (record) => {
          dshCompactionReads += 1
          return readDshTeamCompactionId(record)
        },
        readAntigravityCompactionId: async (record) => {
          antigravityCompactionReads += 1
          return readAntigravityTeamCompactionId(record)
        }
      })
    }
  })
  current = created
  rig = created
  const file = join(created.root, 'orchestration.sqlite')
  db = new OrchestrationDb(file)
  const binding = teamBinding(SESSION, provider, bindingKind)
  if (binding) {
    writeTeamSessionBindingInWorker(db, binding)
  }
  return { current: created, file }
}

async function appendCompaction(current: QueuedMessageTestRig, clientMessageId: string) {
  const fence = current.store.getRecord(SESSION)!.lease.runtimeFence
  await current
    .journal()
    .appendItem({ provider: 'orca', clientMessageId }, agentSessionCompactionRow(), {
      fence,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    })
  return agentJournalItemKey({ provider: 'orca', clientMessageId })
}

function directCompactionPlanner(
  provider: 'dsh' | 'antigravity',
  read: () => SourceState
): (held?: string | null) => Promise<string | null> {
  const record = agentSessionRecordFixture({ sessionId: SESSION, provider })
  const reminder = withTeamCoordinatorCompactionReminder(undefined, {
    readCompactionItemId: async () => read().journal,
    readTeamSessionBinding: () => teamBinding(SESSION, provider, 'team'),
    readRecord: () => record,
    readDshCompactionId: async () => (provider === 'dsh' ? read().automatic : null),
    readAntigravityCompactionId: async () => (provider === 'antigravity' ? read().automatic : null)
  })
  if (!reminder.plan) {
    throw new Error('reminder planner missing')
  }
  return async (held) =>
    (await reminder.plan(SESSION, hostTestMessage('check'), held, hostTestOperationId()))
      ?.instructionsKey ?? null
}

function dshFrame(rows: readonly Record<string, unknown>[]): Buffer {
  return zstdCompressSync(Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 }
  })
}

function dshCompactionEvents(
  compactionId: string,
  turn: number,
  firstSeq: number
): Record<string, unknown>[] {
  const at = 1_780_000_000_000
  const event = (offset: number, type: string, data: Record<string, unknown>) => ({
    type,
    seq: firstSeq + offset,
    time: at + firstSeq + offset,
    data
  })
  return [
    event(0, 'compaction/start', { compactionId, turn }),
    event(1, 'compaction/summary', {
      compactionId,
      summary: [{ type: 'text', text: 'synthetic summary' }],
      shadowedRange: { start: 0, end: 1 },
      shadowedSeqs: [0],
      shadowedTokenCount: 1,
      provider: 'deepseek',
      model: 'deepseek-chat'
    }),
    event(2, 'compaction/end', { compactionId, turn })
  ]
}

function dispatchedText(current: QueuedMessageTestRig, clientMessageId: string): string {
  const call = current.dispatch.mock.calls.find(
    ([input]) => input.clientMessageId === clientMessageId
  )
  if (!call) {
    throw new Error(`no dispatch for ${clientMessageId}`)
  }
  const blocks = call[0].body.blocks
  expect(blocks).toHaveLength(1)
  const [block] = blocks
  if (block?.type !== 'text') {
    throw new Error('expected a text dispatch')
  }
  return block.text
}

async function sendAndWait(
  current: QueuedMessageTestRig,
  text: string,
  options?: RigSendOptions
): Promise<string> {
  const sent = current.send(text, undefined, options)
  expect(await sent.result).toMatchObject({ ok: true })
  await eventually(() =>
    expect(current.dispatch.mock.calls.some(([input]) => input.clientMessageId === sent.id)).toBe(
      true
    )
  )
  return sent.id
}

async function waitIdle(current: QueuedMessageTestRig): Promise<void> {
  await eventually(() => {
    const { conversationDelivery, sessions } = current.host.collaboratorsForTests()
    expect(conversationDelivery.loop.isRunning(SESSION)).toBe(false)
    expect(sessions.get(SESSION)?.activityRead).toBeUndefined()
  })
}

async function settleAndIdle(
  current: QueuedMessageTestRig,
  id: string,
  tag: string,
  provider: Provider = 'codex'
): Promise<void> {
  await (provider === 'claude'
    ? current.host.settleLateDispatch({
        sessionId: SESSION,
        clientMessageId: id,
        providerIdentity: { provider: 'claude', sessionId: THREAD, uuid: `turn-${tag}` }
      })
    : ACP_PROVIDERS.has(provider)
      ? current.host.settleLateDispatch({
          sessionId: SESSION,
          clientMessageId: id,
          providerIdentity: {
            provider: 'legacy',
            agent: provider,
            sessionId: SESSION,
            recordId: `turn-${tag}`
          }
        })
      : current.settleAccepted(id, tag))
  await waitIdle(current)
}

async function warm(current: QueuedMessageTestRig, provider: Provider): Promise<void> {
  const id = await sendAndWait(current, 'before compaction')
  expect(dispatchedText(current, id)).toBe('before compaction')
  await settleAndIdle(current, id, 'warm', provider)
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
}

async function historyItems(current: QueuedMessageTestRig) {
  const page = await current.host.history({ sessionId: SESSION, direction: 'tail' })
  expect(page.ok).toBe(true)
  return page.ok ? page.page.items : []
}

it.each(['codex', 'claude', 'dsh', 'antigravity'] as const)(
  'restores a %s team coordinator once after a confirmed compaction and survives a restart',
  async (provider) => {
    const { current, file } = await createRig({ binding: 'team', provider })
    await warm(current, provider)

    const itemId = await appendCompaction(current, 'compaction-1')
    const receiptKey = teamCompactionReminderKey(itemId)
    expect(receiptKey.length).toBeLessThanOrEqual(128)

    const reminded = await sendAndWait(current, 'after compaction')
    const reminderText = dispatchedText(current, reminded)
    expect(reminderText).toBe(`${COMPACTION_REMINDER}\n\nafter compaction`)
    expect(reminderText).toContain(COORDINATOR_RESPONSIBILITY)
    expect(reminderText).toContain('"operation":"inspect","view":"summary"')
    expect(reminderText).not.toContain('11111111-1111-4111-8111-111111111111')
    expect(reminderText).not.toContain('Do the work.')
    await eventually(() =>
      expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(receiptKey)
    )
    await settleAndIdle(current, reminded, 'after-compaction', provider)

    const submission = await current.submission(reminded)
    expect(submission?.clientMessageId).toBe(reminded)
    expect(submission?.payloadFingerprint).toBe(
      agentSessionSendBodyFingerprint(SESSION, hostTestMessage('after compaction'))
    )
    expect(await current.journal().reads.submissionBody(reminded)).toEqual(
      hostTestMessage('after compaction')
    )
    const items = await historyItems(current)
    expect(items.find((item) => item.itemId === agentJournalSubmissionKey(reminded))?.body).toEqual(
      hostTestMessage('after compaction')
    )
    expect(JSON.stringify(items)).not.toContain(COMPACTION_REMINDER)

    const quiet = await sendAndWait(current, 'ordinary follow-up')
    expect(dispatchedText(current, quiet)).toBe('ordinary follow-up')
    await settleAndIdle(current, quiet, 'follow-up', provider)

    await current.crashRestartHostFromDisk()
    db!.close()
    db = new OrchestrationDb(file)
    const restarted = await sendAndWait(current, 'after restart')
    expect(dispatchedText(current, restarted)).toBe('after restart')
    await settleAndIdle(current, restarted, 'after-restart', provider)
    expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(receiptKey)

    const secondItemId = await appendCompaction(current, 'compaction-2')
    const secondKey = teamCompactionReminderKey(secondItemId)
    expect(secondKey).not.toBe(receiptKey)
    const second = await sendAndWait(current, 'after second compaction')
    expect(dispatchedText(current, second)).toBe(
      `${COMPACTION_REMINDER}\n\nafter second compaction`
    )
    await eventually(async () => {
      const key = current.store.getRecord(SESSION)?.instructionsKey
      expect(key).toBeDefined()
      expect(key).not.toBe(receiptKey)
      expect(key?.length).toBeLessThanOrEqual(128)
      if (provider === 'codex' || provider === 'claude') {
        expect(key).toBe(secondKey)
      }
    })
  }
)

it('retries the reminder after a rejected handover until the provider takes it', async () => {
  const { current } = await createRig({ binding: 'team' })
  await warm(current, 'codex')
  const itemId = await appendCompaction(current, 'compaction-retry')
  const receiptKey = teamCompactionReminderKey(itemId)

  current.dispatch.mockResolvedValueOnce({
    state: 'rejected',
    ...agentSessionFailureWords(
      agentSessionFailureFact('providerRejected', {
        detail: { text: 'not now', audience: 'person' }
      }),
      { surface: 'rejection' }
    )
  })
  const failed = await sendAndWait(current, 'first attempt')
  expect(dispatchedText(current, failed)).toBe(`${COMPACTION_REMINDER}\n\nfirst attempt`)
  await eventually(async () =>
    expect((await current.submission(failed))?.dispatchState).toBe('rejected')
  )
  await eventually(() => expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined())
  await waitIdle(current)

  const retry = await sendAndWait(current, 'retry after refusal')
  expect(dispatchedText(current, retry)).toBe(`${COMPACTION_REMINDER}\n\nretry after refusal`)
  await eventually(() => expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(receiptKey))
  expect(await current.journal().reads.submissionBody(retry)).toEqual(
    hostTestMessage('retry after refusal')
  )
  const items = await historyItems(current)
  expect(
    items.filter(
      (item) =>
        item.body.kind === 'message' &&
        item.body.role === 'user' &&
        item.body.blocks.some(
          (block) => block.type === 'text' && block.text === 'retry after refusal'
        )
    )
  ).toHaveLength(1)
})

it.each([
  { name: 'normal chats', binding: 'normal' as const, provider: 'codex' as const },
  { name: 'team-less workers', binding: 'worker' as const, provider: 'codex' as const },
  { name: 'normal DSH chats', binding: 'normal' as const, provider: 'dsh' as const },
  { name: 'team-less DSH workers', binding: 'worker' as const, provider: 'dsh' as const },
  { name: 'normal agy chats', binding: 'normal' as const, provider: 'antigravity' as const },
  { name: 'team-less agy workers', binding: 'worker' as const, provider: 'antigravity' as const }
])(
  'leaves $name without compaction reminders or provider log reads',
  async ({ binding, provider }) => {
    const { current } = await createRig({ binding, provider })
    await warm(current, provider)
    await appendCompaction(current, 'compaction-ignored')
    const id = await sendAndWait(current, 'still ordinary')
    expect(dispatchedText(current, id)).toBe('still ordinary')
    await settleAndIdle(current, id, 'ignored', provider)
    expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
    expect(compactionReads).toBe(0)
    expect(dshCompactionReads).toBe(0)
    expect(antigravityCompactionReads).toBe(0)
  }
)

it('leaves mailbox wakes, commands and non-word input alone, then reminds the next person turn', async () => {
  const { current } = await createRig({ binding: 'team' })
  await warm(current, 'codex')
  const afterWarmReads = compactionReads
  const fence = () => current.store.getRecord(SESSION)!.lease.runtimeFence

  const mail = await sendAndWait(current, 'mail wake', { internal: true, from: MAIL })
  expect(dispatchedText(current, mail)).toBe('mail wake')
  await settleAndIdle(current, mail, 'mail')
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
  expect(compactionReads).toBe(afterWarmReads)

  const beforeCommand = current.dispatch.mock.calls.length
  const compacted = await current.host.conversationCommand(QUEUED_RIG_CALLER, {
    envelope: {
      sessionId: SESSION,
      clientOperationId: hostTestOperationId(),
      expectedRuntimeFence: fence(),
      payloadFingerprint: computeAgentSessionPayloadFingerprint({
        method: 'agentSession.conversationCommand',
        sessionId: SESSION,
        fields: agentSessionConversationCommandFields('compact')
      })
    },
    command: 'compact'
  })
  expect(compacted).toMatchObject({ ok: true })
  await eventually(() => expect(current.compact.mock.calls.length).toBeGreaterThan(0))
  current.finishCompact()
  await current.host.flushStreamedEvents(SESSION)
  await waitIdle(current)
  expect(current.dispatch.mock.calls).toHaveLength(beforeCommand)
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
  expect(compactionReads).toBe(afterWarmReads)

  const beforeConfirmed = await sendAndWait(current, 'before confirmed compaction')
  expect(dispatchedText(current, beforeConfirmed)).toBe('before confirmed compaction')
  await settleAndIdle(current, beforeConfirmed, 'before-confirmed')
  const afterConfirmedReads = afterWarmReads + 1
  expect(compactionReads).toBe(afterConfirmedReads)

  await appendCompaction(current, 'compaction-exclusions')
  const slash = await sendAndWait(current, '/status')
  expect(dispatchedText(current, slash)).toBe('/status')
  await settleAndIdle(current, slash, 'slash')
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
  expect(compactionReads).toBe(afterConfirmedReads)

  const nonWordBody = {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [{ type: 'image-ref' as const, path: '/fixture/picture.png' }]
  }
  const nonWordId = hostTestOperationId()
  const nonWord = current.host.send(QUEUED_RIG_CALLER, {
    envelope: {
      sessionId: SESSION,
      clientOperationId: nonWordId,
      expectedRuntimeFence: fence(),
      payloadFingerprint: computeAgentSessionPayloadFingerprint({
        method: 'agentSession.send',
        sessionId: SESSION,
        fields: { body: agentSessionMessagePayload(nonWordBody) }
      })
    },
    body: nonWordBody,
    userSend: true
  })
  expect(await nonWord).toMatchObject({ ok: true })
  await eventually(() =>
    expect(current.dispatch.mock.calls.some(([input]) => input.clientMessageId === nonWordId)).toBe(
      true
    )
  )
  expect(
    current.dispatch.mock.calls.find(([input]) => input.clientMessageId === nonWordId)![0].body
      .blocks
  ).toEqual([{ type: 'image-ref', path: '/fixture/picture.png' }])
  await settleAndIdle(current, nonWordId, 'non-word')
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
  expect(compactionReads).toBe(afterConfirmedReads)

  const eligible = await sendAndWait(current, 'the eligible turn')
  expect(compactionReads).toBe(afterConfirmedReads + 1)
  expect(dispatchedText(current, eligible)).toBe(`${COMPACTION_REMINDER}\n\nthe eligible turn`)
  await eventually(() =>
    expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(
      teamCompactionReminderKey(agentJournalSubmissionKey('compaction-exclusions'))
    )
  )
})

it('does not treat the unrouted agy provider id as a confirmed compaction reminder provider', async () => {
  const { current } = await createRig({ binding: 'team', provider: 'codex' })
  await warm(current, 'codex')
  const itemId = await appendCompaction(current, 'unrouted-agy')
  const record = current.store.getRecord(SESSION)
  if (!record) {
    throw new Error('session record missing')
  }
  const reminder = withTeamCoordinatorCompactionReminder(undefined, {
    readCompactionItemId: async () => itemId,
    readTeamSessionBinding: () => teamBinding(SESSION, 'agy', 'team'),
    readRecord: () => ({ ...record, provider: 'agy' }),
    readDshCompactionId: async () => null
  })
  if (!reminder.plan) {
    throw new Error('reminder planner missing')
  }
  expect(
    await reminder.plan(
      SESSION,
      hostTestMessage('still ordinary'),
      undefined,
      hostTestOperationId()
    )
  ).toBeNull()
})

it('reminds a zcode team coordinator from a confirmed compaction row', async () => {
  const { current } = await createRig({ binding: 'team', provider: 'codex' })
  await warm(current, 'codex')
  const itemId = await appendCompaction(current, 'zcode-compaction')
  const record = current.store.getRecord(SESSION)
  if (!record) {
    throw new Error('session record missing')
  }
  const reminder = withTeamCoordinatorCompactionReminder(undefined, {
    readCompactionItemId: async () => itemId,
    readTeamSessionBinding: () => teamBinding(SESSION, 'zcode', 'team'),
    readRecord: () => ({ ...record, provider: 'zcode' }),
    readDshCompactionId: async () => null
  })
  if (!reminder.plan) {
    throw new Error('reminder planner missing')
  }
  expect(
    await reminder.plan(
      SESSION,
      hostTestMessage('after zcode compaction'),
      undefined,
      hostTestOperationId()
    )
  ).toEqual({
    text: COMPACTION_REMINDER,
    instructionsKey: teamCompactionReminderKey(itemId),
    given: expect.any(Function)
  })
})

it('reminds once from a completed DSH v4 log compaction on the real host path', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-dsh-team-reminder-'))
  tempDirs.push(root)
  const home = join(root, '.dsh')
  const cwd = join(root, 'repo')
  const logPath = join(home, 'sessions', dshEncodedCwdBucket(cwd)!, THREAD, 'session.v4.jsonl.zstd')
  await mkdir(dirname(logPath), { recursive: true })
  await writeFile(
    logPath,
    dshFrame([
      {
        type: 'session',
        version: 4,
        id: THREAD,
        createdAt: 1_780_000_000_000,
        cwd,
        isSeeded: true,
        delegationDepth: 0
      },
      ...dshCompactionEvents('inherited-compaction', 1, 1),
      { type: 'session/end-seed', seq: 4, time: 1_780_000_000_004, data: { inherited: true } }
    ])
  )
  const { current } = await createRig({ binding: 'team', provider: 'dsh', dshHome: home })
  await current.store.pinLaunchDirectory(SESSION, cwd)
  await warm(current, 'dsh')

  await appendFile(logPath, dshFrame(dshCompactionEvents('dsh-compaction-1', 2, 5)))
  const receiptKey = teamCompactionReminderKey('compaction:dsh-compaction-1')
  const reminded = await sendAndWait(current, 'after DSH v4 compaction')
  expect(dispatchedText(current, reminded)).toBe(
    `${COMPACTION_REMINDER}\n\nafter DSH v4 compaction`
  )
  await eventually(() => expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(receiptKey))
  await settleAndIdle(current, reminded, 'dsh-compaction', 'dsh')

  const fence = current.store.getRecord(SESSION)!.lease.runtimeFence
  const recordId = `item:p:${THREAD}:${THREAD}/${encodeURIComponent('compaction:dsh-compaction-1')}`
  await current
    .journal()
    .appendItem(
      { provider: 'legacy', agent: 'dsh', sessionId: SESSION, recordId },
      agentSessionCompactionRow(),
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  const quiet = await sendAndWait(current, 'after matching ACP row')
  expect(dispatchedText(current, quiet)).toBe('after matching ACP row')
  await settleAndIdle(current, quiet, 'matching-acp-row', 'dsh')
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(receiptKey)
})

it('keeps DSH journal and automatic receipt slots independent across missing sources', async () => {
  let state: SourceState = { journal: null, automatic: 'auto-1' }
  const plan = directCompactionPlanner('dsh', () => state)
  const first = await plan()
  expect(first).toBe(teamCompactionReminderKey('compaction:auto-1'))

  state = { journal: 'compaction:journal-1', automatic: null }
  const second = await plan(first)
  expect(second).toMatch(/^team-compaction-reminder:v2:/)
  expect(second?.length).toBeLessThanOrEqual(128)
  expect(second).not.toBe(first)

  state = { journal: 'compaction:journal-1', automatic: 'auto-1' }
  expect(await plan(second)).toBeNull()

  state = { journal: 'compaction:journal-1', automatic: 'auto-2' }
  const third = await plan(second)
  expect(third).not.toBeNull()
  expect(third).not.toBe(second)
  expect(await plan(third)).toBeNull()

  state = { journal: 'compaction:journal-2', automatic: 'auto-2' }
  const fourth = await plan(third)
  expect(fourth).not.toBeNull()
  state = { journal: 'compaction:journal-2', automatic: 'journal-2' }
  expect(await plan(fourth)).toBeNull()
  state = { journal: 'compaction:journal-3', automatic: null }
  const fifth = await plan(fourth)
  expect(fifth).not.toBeNull()
  state = { journal: 'compaction:journal-3', automatic: 'journal-2' }
  expect(await plan(fifth)).toBeNull()

  state = { journal: 'compaction:shared', automatic: 'shared' }
  const shared = await plan(fifth)
  expect(shared).not.toBeNull()
  expect(shared?.length).toBeLessThanOrEqual(128)
  expect(await plan(shared)).toBeNull()
  state = { journal: null, automatic: 'shared' }
  expect(await plan(shared)).toBeNull()
})

it('keeps Antigravity manual journal and automatic checkpoints independent', async () => {
  const manualOne = 'compaction:compact:manual-1'
  const autoOne = 'antigravity-checkpoint:conv:2'
  let state: SourceState = { journal: manualOne, automatic: null }
  const plan = directCompactionPlanner('antigravity', () => state)
  const first = await plan()
  expect(first).toBe(teamCompactionReminderKey(manualOne))

  state = { journal: manualOne, automatic: autoOne }
  const second = await plan(first)
  expect(second).toMatch(/^team-compaction-reminder:v2:/)
  expect(second?.length).toBeLessThanOrEqual(128)
  expect(await plan(second)).toBeNull()

  state = { journal: 'compaction:compact:manual-2', automatic: autoOne }
  const third = await plan(second)
  expect(third).not.toBeNull()
  expect(await plan(third)).toBeNull()

  state = { journal: 'compaction:compact:manual-2', automatic: null }
  expect(await plan(third)).toBeNull()
  state = { journal: 'compaction:compact:manual-2', automatic: autoOne }
  expect(await plan(third)).toBeNull()

  state = { journal: 'compaction:compact:manual-2', automatic: 'antigravity-checkpoint:conv:5' }
  const fourth = await plan(third)
  expect(fourth).not.toBeNull()
  expect(await plan(fourth)).toBeNull()
})

it.each(['dsh', 'antigravity'] as const)(
  'turns an ACP %s completed compaction notification into one reminder in the live journal',
  async (provider) => {
    const { current } = await createRig({ binding: 'team', provider })
    const warmId = await sendAndWait(current, 'warm')
    await settleAndIdle(current, warmId, 'warm', provider)
    const prompt = current.send('compaction turn')
    expect(await prompt.result).toMatchObject({ ok: true })
    await eventually(() =>
      expect(
        current.dispatch.mock.calls.some(([input]) => input.clientMessageId === prompt.id)
      ).toBe(true)
    )
    const sink = providerTimelineSink(current.providerEvents())
    if (!sink) {
      throw new Error('host timeline sink missing')
    }
    const spec = provider === 'dsh' ? DSH_LAUNCH_SPEC : ANTIGRAVITY_LAUNCH_SPEC
    const lane = new AcpStructuredLane({
      sink,
      sessionId: SESSION,
      agent: provider,
      agentName: provider,
      generation: 'generation-1',
      providerSessionId: THREAD,
      dialect: spec.dialect,
      logger: createStructuredAgentSessionLogger(),
      onInputAccepted: () => {},
      onFailed: (reason) => {
        throw new Error(reason)
      }
    })
    const at = 1_800_000_000_000
    lane.apply(lane.translator.openPrompt(prompt.id, at).events)
    lane.apply(
      lane.translator.notification(
        'session/update',
        {
          sessionId: THREAD,
          update: {
            sessionUpdate: 'compaction_update',
            compactionId: `${provider}-compact-1`,
            status: 'completed'
          }
        },
        at + 1
      )
    )
    lane.apply(lane.translator.promptResult(prompt.id, { stopReason: 'end_turn' }, at + 2))
    lane.dispose()
    await current.host.flushStreamedEvents(SESSION)
    await settleAndIdle(current, prompt.id, 'compaction', provider)

    const next = await sendAndWait(current, 'after compaction')
    expect(dispatchedText(current, next)).toBe(`${COMPACTION_REMINDER}\n\nafter compaction`)
    await waitIdle(current)
  }
)
