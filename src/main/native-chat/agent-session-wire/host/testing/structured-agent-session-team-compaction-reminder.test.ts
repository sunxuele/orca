import { join } from 'node:path'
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
import { PROJECT_AGENT_TEAM_COMPACTION_REMINDER } from '../../../../../shared/orchestration/agent-team-prompt'
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'
import { OrchestrationDb } from '../../../../runtime/orchestration/db/orchestration-db'
import type { TeamSessionBinding } from '../../../../runtime/orchestration/team/team-plan-types'
import { readTeamSessionBinding as readBindingFromDb } from '../../../../runtime/orchestration/team/team-store'
import { writeTeamSessionBindingInWorker } from '../../../../runtime/orchestration/team/team-store-writes'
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
type Provider = 'codex' | 'claude'

const MAIL: AgentMessageSource = {
  kind: 'agent',
  senders: [],
  orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId: null, messages: [] }
}

let rig: QueuedMessageTestRig | undefined
let db: OrchestrationDb | undefined
let compactionReads = 0

afterEach(async () => {
  db?.close()
  db = undefined
  await rig?.dispose()
  rig = undefined
})

function teamBinding(
  sessionId: string,
  provider: Provider,
  kind: BindingKind
): TeamSessionBinding | null {
  if (kind === 'normal') {
    return null
  }
  const team: RepoAgentTeam = {
    coordinator: { agent: provider, responsibility: 'Coordinate the team.' },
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
}): Promise<{ current: QueuedMessageTestRig; file: string }> {
  const bindingKind = options.binding ?? 'normal'
  const provider = options.provider ?? 'codex'
  let current: QueuedMessageTestRig | undefined
  compactionReads = 0
  const created = await createQueuedMessageTestRig({
    ...(provider === 'claude' ? { agent: 'claude' as const } : {}),
    restartable: true,
    hostDeps: {
      turnContext: withTeamCoordinatorCompactionReminder(undefined, {
        readCompactionItemId: async (sessionId) => {
          compactionReads += 1
          return current
            ? (await current.host.journalReads(sessionId)).latestCompactionItemId()
            : null
        },
        readTeamSessionBinding: (sessionId) => (db ? readBindingFromDb(db, sessionId) : null),
        readRecord: (sessionId) => current?.store.getRecord(sessionId)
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

it.each(['codex', 'claude'] as const)(
  'restores a %s team coordinator once after a confirmed compaction and survives a restart',
  async (provider) => {
    const { current, file } = await createRig({ binding: 'team', provider })
    await warm(current, provider)

    const itemId = await appendCompaction(current, 'compaction-1')
    const receiptKey = teamCompactionReminderKey(itemId)
    expect(receiptKey.length).toBeLessThanOrEqual(128)

    const reminded = await sendAndWait(current, 'after compaction')
    expect(dispatchedText(current, reminded)).toBe(
      `${PROJECT_AGENT_TEAM_COMPACTION_REMINDER}\n\nafter compaction`
    )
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
    expect(JSON.stringify(items)).not.toContain(PROJECT_AGENT_TEAM_COMPACTION_REMINDER)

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
      `${PROJECT_AGENT_TEAM_COMPACTION_REMINDER}\n\nafter second compaction`
    )
    await eventually(() =>
      expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(secondKey)
    )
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
  expect(dispatchedText(current, failed)).toBe(
    `${PROJECT_AGENT_TEAM_COMPACTION_REMINDER}\n\nfirst attempt`
  )
  await eventually(async () =>
    expect((await current.submission(failed))?.dispatchState).toBe('rejected')
  )
  await eventually(() => expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined())
  await waitIdle(current)

  const retry = await sendAndWait(current, 'retry after refusal')
  expect(dispatchedText(current, retry)).toBe(
    `${PROJECT_AGENT_TEAM_COMPACTION_REMINDER}\n\nretry after refusal`
  )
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
  { name: 'normal chats', binding: 'normal' as const },
  { name: 'team-less workers', binding: 'worker' as const }
])('leaves $name without compaction reminders', async ({ binding }) => {
  const { current } = await createRig({ binding })
  await warm(current, 'codex')
  await appendCompaction(current, 'compaction-ignored')
  const id = await sendAndWait(current, 'still ordinary')
  expect(dispatchedText(current, id)).toBe('still ordinary')
  await settleAndIdle(current, id, 'ignored')
  expect(current.store.getRecord(SESSION)?.instructionsKey).toBeUndefined()
  expect(compactionReads).toBe(0)
})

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
  expect(dispatchedText(current, eligible)).toBe(
    `${PROJECT_AGENT_TEAM_COMPACTION_REMINDER}\n\nthe eligible turn`
  )
  await eventually(() =>
    expect(current.store.getRecord(SESSION)?.instructionsKey).toBe(
      teamCompactionReminderKey(agentJournalSubmissionKey('compaction-exclusions'))
    )
  )
})
