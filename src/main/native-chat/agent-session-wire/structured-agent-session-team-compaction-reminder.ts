/** 团队协调员压缩后的单次角色提醒；压缩行标识代次，instructionsKey 记录已送达回执。 */

import { createHash } from 'node:crypto'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { parseAgentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { spelledProviderTimelineItemKey } from '../../../shared/agent-session/journal/provider-timeline-item-key'
import { projectAgentTeamCompactionReminder } from '../../../shared/orchestration/agent-team-prompt'
import type { TeamSessionBinding } from '../../runtime/orchestration/team/team-plan-types'
import type { StructuredAgentSessionTurnContext } from './structured-agent-session-turn-context'

const REMINDER_PROVIDERS: ReadonlySet<string> = new Set([
  'codex',
  'claude',
  'dsh',
  'antigravity',
  'zcode'
])
const COMPACTION_SUBJECT_PREFIX = 'compaction:'
const MANUAL_COMPACTION_SUBJECT_PREFIX = 'compaction:compact:'
const RECEIPT_PREFIX_V1 = 'team-compaction-reminder:v1:'
const RECEIPT_PREFIX_V2 = 'team-compaction-reminder:v2:'
const EMPTY_RECEIPT_SLOT = '-'
const RECEIPT_SLOT_HEX = /^[0-9a-f]{32}$/
const RECEIPT_HASH_HEX = /^[0-9a-f]{64}$/

/** 压缩行 itemId 对应的单来源提醒回执键。 */
export function teamCompactionReminderKey(itemId: string): string {
  return `${RECEIPT_PREFIX_V1}${subjectHash(itemId)}`
}

function subjectHash(subject: string): string {
  return createHash('sha256').update(subject).digest('hex')
}

// v2 回执分别记住最近 journal 与自动来源，并保留上一条来源指纹防回退重复。
function receiptSlot(subject: string | null): string {
  return subject === null ? EMPTY_RECEIPT_SLOT : subjectHash(subject).slice(0, 32)
}

type ReminderReceipt = { journal: string; automatic: string; previous: string }
type ReminderSignals = { journal: string | null; automatic: string | null }

function isReceiptSlot(value: string | undefined): value is string {
  return value === EMPTY_RECEIPT_SLOT || (value !== undefined && RECEIPT_SLOT_HEX.test(value))
}

function parseReminderReceipt(key: string | null, dualSource: boolean): ReminderReceipt {
  if (key?.startsWith(RECEIPT_PREFIX_V1)) {
    const hash = key.slice(RECEIPT_PREFIX_V1.length)
    if (RECEIPT_HASH_HEX.test(hash)) {
      const slot = hash.slice(0, 32)
      return {
        journal: slot,
        automatic: dualSource ? slot : EMPTY_RECEIPT_SLOT,
        previous: EMPTY_RECEIPT_SLOT
      }
    }
  }
  if (key?.startsWith(RECEIPT_PREFIX_V2)) {
    const parts = key.slice(RECEIPT_PREFIX_V2.length).split(':')
    const [journal, automatic, previous = EMPTY_RECEIPT_SLOT] = parts
    if (
      parts.length >= 2 &&
      parts.length <= 3 &&
      isReceiptSlot(journal) &&
      isReceiptSlot(automatic) &&
      isReceiptSlot(previous)
    ) {
      return { journal, automatic, previous }
    }
  }
  return {
    journal: EMPTY_RECEIPT_SLOT,
    automatic: EMPTY_RECEIPT_SLOT,
    previous: EMPTY_RECEIPT_SLOT
  }
}

function singleReceiptSubject(receipt: ReminderReceipt, signals: ReminderSignals): string | null {
  const slots = [receipt.journal, receipt.automatic, receipt.previous].filter(
    (slot) => slot !== EMPTY_RECEIPT_SLOT
  )
  const first = slots[0]
  if (first === undefined || slots.some((slot) => slot !== first)) {
    return null
  }
  return (
    [signals.journal, signals.automatic].find(
      (subject) => subject !== null && receiptSlot(subject) === first
    ) ?? null
  )
}

function reminderReceiptKey(receipt: ReminderReceipt, signals: ReminderSignals): string {
  const single = singleReceiptSubject(receipt, signals)
  return single === null
    ? `${RECEIPT_PREFIX_V2}${receipt.journal}:${receipt.automatic}:${receipt.previous}`
    : teamCompactionReminderKey(single)
}

function displacedReceiptSlot(remembered: ReminderReceipt, latest: ReminderReceipt): string {
  const latestSlots = new Set([latest.journal, latest.automatic])
  for (const slot of [remembered.journal, remembered.automatic, remembered.previous]) {
    if (slot !== EMPTY_RECEIPT_SLOT && !latestSlots.has(slot)) {
      return slot
    }
  }
  return EMPTY_RECEIPT_SLOT
}

function nextReminderReceipt(
  currentKey: string | null,
  signals: ReminderSignals,
  dualSource: boolean
): string | null {
  const remembered = parseReminderReceipt(currentKey, dualSource)
  const journalSlot = receiptSlot(signals.journal)
  const automaticSlot = receiptSlot(signals.automatic)
  const known = new Set([remembered.journal, remembered.automatic, remembered.previous])
  const journalNew = journalSlot !== EMPTY_RECEIPT_SLOT && !known.has(journalSlot)
  const automaticNew = automaticSlot !== EMPTY_RECEIPT_SLOT && !known.has(automaticSlot)
  if (!journalNew && !automaticNew) {
    return null
  }
  const latest: ReminderReceipt = {
    journal: journalSlot === EMPTY_RECEIPT_SLOT ? remembered.journal : journalSlot,
    automatic: dualSource
      ? automaticSlot === EMPTY_RECEIPT_SLOT
        ? remembered.automatic
        : automaticSlot
      : EMPTY_RECEIPT_SLOT,
    previous: EMPTY_RECEIPT_SLOT
  }
  if (dualSource) {
    latest.previous = displacedReceiptSlot(remembered, latest)
  }
  return reminderReceiptKey(latest, signals)
}

export type TeamCompactionReminderDeps = {
  readCompactionItemId: (sessionId: string) => Promise<string | null>
  readTeamSessionBinding: (sessionId: string) => TeamSessionBinding | null
  readRecord: (sessionId: string) => AgentSessionRecord | null | undefined
  readDshCompactionId: (record: AgentSessionRecord) => Promise<string | null>
  readAntigravityCompactionId?: (record: AgentSessionRecord) => Promise<string | null>
}

function journalCompactionSubject(
  itemId: string | null,
  record: AgentSessionRecord
): string | null {
  if (!itemId) {
    return null
  }
  if (record.provider !== 'dsh' && record.provider !== 'antigravity') {
    return itemId
  }
  const identity = parseAgentJournalItemKey(itemId)
  if (identity?.provider !== 'legacy' || identity.agent !== record.provider) {
    return itemId
  }
  const spelled = spelledProviderTimelineItemKey(identity.recordId)
  if (spelled === null) {
    return itemId
  }
  try {
    const decoded = decodeURIComponent(spelled)
    return decoded.startsWith(COMPACTION_SUBJECT_PREFIX) &&
      !decoded.startsWith(MANUAL_COMPACTION_SUBJECT_PREFIX)
      ? decoded
      : itemId
  } catch {
    return itemId
  }
}

function automaticCompactionSubject(id: string | null): string | null {
  return id === null || id.length === 0 ? null : `${COMPACTION_SUBJECT_PREFIX}${id}`
}

async function compactionReminderSignals(
  record: AgentSessionRecord,
  itemId: string | null,
  deps: TeamCompactionReminderDeps
): Promise<ReminderSignals> {
  const journal = journalCompactionSubject(itemId, record)
  if (record.provider === 'dsh') {
    return {
      journal,
      automatic: automaticCompactionSubject(await deps.readDshCompactionId(record))
    }
  }
  if (record.provider === 'antigravity' && deps.readAntigravityCompactionId) {
    return {
      journal,
      automatic: automaticCompactionSubject(await deps.readAntigravityCompactionId(record))
    }
  }
  return { journal, automatic: null }
}

function hasAutomaticSource(record: AgentSessionRecord, deps: TeamCompactionReminderDeps): boolean {
  return (
    record.provider === 'dsh' ||
    (record.provider === 'antigravity' && deps.readAntigravityCompactionId !== undefined)
  )
}

/** 在既有 turnContext 后叠加团队提醒，保持原计划不变。 */
export function withTeamCoordinatorCompactionReminder(
  base: StructuredAgentSessionTurnContext | undefined,
  deps: TeamCompactionReminderDeps
): StructuredAgentSessionTurnContext {
  return {
    ...base,
    plan: async (sessionId, message, held, clientMessageId) => {
      const planned = base ? await base.plan(sessionId, message, held, clientMessageId) : null
      if (planned) {
        return planned
      }
      const record = deps.readRecord(sessionId)
      if (!record || !REMINDER_PROVIDERS.has(record.provider)) {
        return null
      }
      const binding = deps.readTeamSessionBinding(sessionId)
      if (
        !binding ||
        binding.sessionId !== sessionId ||
        binding.mode !== 'team' ||
        !binding.team ||
        binding.provider !== record.provider
      ) {
        return null
      }
      const itemId = await deps.readCompactionItemId(sessionId)
      const signals = await compactionReminderSignals(record, itemId, deps)
      const current = held === undefined ? (record.instructionsKey ?? null) : held
      const key = nextReminderReceipt(current, signals, hasAutomaticSource(record, deps))
      if (!key) {
        return null
      }
      return {
        text: projectAgentTeamCompactionReminder(binding.team.coordinator.responsibility),
        instructionsKey: key,
        given: () => {}
      }
    }
  }
}
