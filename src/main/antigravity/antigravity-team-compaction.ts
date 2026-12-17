import { stat } from 'node:fs/promises'
import { extractAntigravityUserRequest } from '../../shared/agent-hook-listener/transcript-lines'
import { activeProviderContext } from '../../shared/agent-session/conversation-context/agent-session-provider-context'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { stripAntigravityOrcaContextPrefix } from '../../shared/agent-session/view/messages/antigravity-orca-context-prefix'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { ACP_HANDLE_TRANSPORT } from '../acp/session/acp-structured-agent-definitions'
import { consumeCompleteJsonlLines } from '../ai-vault/parsing/session-scanner-jsonl-reader'
import { isSafeAntigravityConversationId } from './antigravity-brain-paths'
import { normalizeAntigravityText } from './antigravity-transcript-prompt-digests'
import {
  findAntigravityTranscriptSource,
  type AntigravityTranscriptSource
} from './antigravity-transcript-source-discovery'

const MAX_CURSORS = 64
const COMPACT_REQUEST = /^\/compact(?=$|\s)/
const CHECKPOINT_SUCCESS_HEADER =
  '# Resuming from a compaction\n\nYou are continuing work on the task described above, but you have lost access to the full conversation history, and need to resume work efficiently using the progress summary below:'

type Progress = {
  userId: number | null
  userCompact: boolean
  checkpoint: { step: number; id: string } | null
}
type FileSnapshot = {
  path: string
  dev: number
  ino: number
  size: number
  mtimeMs: number
}
type FileState = FileSnapshot & { offset: number }
type Cursor = {
  files: FileState[]
  stamp: string
  progress: Progress
}
type Target = {
  key: string
  conversationId: string
  source: AntigravityTranscriptSource
}
type Entry =
  | { kind: 'user'; step: number; compact: boolean; order: number }
  | { kind: 'checkpoint'; step: number; order: number }

const cursors = new Map<string, Cursor>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStepIndex(value: unknown): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function parseEntry(line: string, order: number): Entry | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(parsed)) {
    return null
  }
  const step = parseStepIndex(parsed.step_index)
  if (step === null) {
    return null
  }
  const content = typeof parsed.content === 'string' ? parsed.content : null
  if (parsed.type === 'CHECKPOINT') {
    return parsed.source === 'SYSTEM' &&
      parsed.status === 'DONE' &&
      content !== null &&
      content.includes(CHECKPOINT_SUCCESS_HEADER)
      ? { kind: 'checkpoint', step, order }
      : null
  }
  if (
    (parsed.source === 'USER_EXPLICIT' || parsed.source === 'USER') &&
    (parsed.type === 'USER_INPUT' || parsed.type === 'REQUEST') &&
    content
  ) {
    const text = extractAntigravityUserRequest(content)
    if (text === undefined) {
      return null
    }
    const normalized = normalizeAntigravityText(stripAntigravityOrcaContextPrefix(text))
    return { kind: 'user', step, compact: COMPACT_REQUEST.test(normalized), order }
  }
  return null
}

function applyEntry(progress: Progress, entry: Entry, checkpointPrefix: string): void {
  if (entry.kind === 'user') {
    if (progress.userId === null || entry.step > progress.userId) {
      progress.userId = entry.step
      progress.userCompact = entry.compact
    }
    return
  }
  const manual = progress.userId !== null && progress.userCompact && progress.userId < entry.step
  if (!manual && (progress.checkpoint === null || entry.step > progress.checkpoint.step)) {
    progress.checkpoint = { step: entry.step, id: `${checkpointPrefix}:${entry.step}` }
  }
}

function storeCursor(key: string, cursor: Cursor): void {
  cursors.delete(key)
  cursors.set(key, cursor)
  while (cursors.size > MAX_CURSORS) {
    const oldest = cursors.keys().next().value
    if (oldest === undefined) {
      break
    }
    cursors.delete(oldest)
  }
}

function emptyProgress(): Progress {
  return { userId: null, userCompact: false, checkpoint: null }
}

function canResume(cursor: Cursor, files: readonly FileSnapshot[]): boolean {
  if (files.length < cursor.files.length) {
    return false
  }
  for (let index = 0; index < cursor.files.length; index++) {
    const previous = cursor.files[index]!
    const current = files[index]!
    if (
      current.path !== previous.path ||
      current.dev !== previous.dev ||
      current.ino !== previous.ino ||
      current.size < previous.size ||
      current.mtimeMs < previous.mtimeMs ||
      (current.size === previous.size && current.mtimeMs !== previous.mtimeMs)
    ) {
      return false
    }
  }
  return true
}

async function resolveTarget(record: AgentSessionRecord): Promise<Target | null> {
  if (!record || record.provider !== 'antigravity') {
    return null
  }
  if (
    record.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    record.location.wslDistro !== null
  ) {
    return null
  }
  const { head } = activeProviderContext(record)
  if (
    !head ||
    head.handle.agent !== 'antigravity' ||
    head.handle.transport !== ACP_HANDLE_TRANSPORT ||
    typeof head.handle.nativeId !== 'string' ||
    !isSafeAntigravityConversationId(head.handle.nativeId)
  ) {
    return null
  }
  const conversationId = head.handle.nativeId
  const result = await findAntigravityTranscriptSource(
    agentSessionConversationView(record),
    conversationId,
    new AbortController().signal
  )
  if (result.kind !== 'found') {
    cursors.delete(`${record.sessionId}\u0000${conversationId}`)
    return null
  }
  return {
    key: `${record.sessionId}\u0000${conversationId}`,
    conversationId,
    source: result.source
  }
}

async function snapshotFiles(target: Target): Promise<FileSnapshot[] | null> {
  const snapshots: FileSnapshot[] = []
  for (const path of target.source.files) {
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) {
      cursors.delete(target.key)
      return null
    }
    const { dev, ino, size, mtimeMs } = info
    snapshots.push({ path, dev, ino, size, mtimeMs })
  }
  return snapshots
}

async function scanSnapshots(
  snapshots: readonly FileSnapshot[],
  previous: Cursor | null,
  resuming: boolean
): Promise<{ entries: Entry[]; offsets: number[] }> {
  const entries: Entry[] = []
  const offsets: number[] = []
  let order = 0
  for (let index = 0; index < snapshots.length; index++) {
    const snapshot = snapshots[index]!
    const prior = previous !== null && resuming ? previous.files[index] : undefined
    let offset = prior ? prior.offset : 0
    if (
      (!prior ||
        snapshot.size !== prior.size ||
        snapshot.mtimeMs !== prior.mtimeMs ||
        offset > snapshot.size) &&
      snapshot.size > offset
    ) {
      const result = await consumeCompleteJsonlLines({
        path: snapshot.path,
        start: offset,
        end: snapshot.size - 1,
        onLine: (line) => {
          const entry = parseEntry(line, order++)
          if (entry) {
            entries.push(entry)
          }
        }
      })
      offset = result.consumedThrough
    }
    offsets.push(offset)
  }
  return { entries, offsets }
}

async function snapshotsUnchanged(snapshots: readonly FileSnapshot[]): Promise<boolean> {
  for (const snapshot of snapshots) {
    const after = await stat(snapshot.path).catch(() => null)
    if (
      !after?.isFile() ||
      after.dev !== snapshot.dev ||
      after.ino !== snapshot.ino ||
      after.size < snapshot.size
    ) {
      return false
    }
  }
  return true
}

function commitEntries(progress: Progress, entries: Entry[], conversationId: string): void {
  entries.sort((left, right) => left.step - right.step || left.order - right.order)
  const checkpointPrefix = `antigravity-checkpoint:${conversationId}`
  for (const entry of entries) {
    applyEntry(progress, entry, checkpointPrefix)
  }
}

async function readTarget(target: Target): Promise<string | null> {
  const previous = cursors.get(target.key) ?? null
  if (
    previous &&
    previous.stamp === target.source.stamp &&
    previous.files.length === target.source.files.length &&
    previous.files.every((file, index) => file.path === target.source.files[index])
  ) {
    storeCursor(target.key, previous)
    return previous.progress.checkpoint?.id ?? null
  }

  const snapshots = await snapshotFiles(target)
  if (!snapshots) {
    return null
  }
  const resuming = previous !== null && canResume(previous, snapshots)
  const progress = previous !== null && resuming ? { ...previous.progress } : emptyProgress()
  const { entries, offsets } = await scanSnapshots(snapshots, previous, resuming)
  if (!(await snapshotsUnchanged(snapshots))) {
    cursors.delete(target.key)
    return null
  }

  commitEntries(progress, entries, target.conversationId)
  storeCursor(target.key, {
    files: snapshots.map((snapshot, index) => ({
      ...snapshot,
      offset: offsets[index] ?? 0
    })),
    stamp: target.source.stamp,
    progress
  })
  return progress.checkpoint?.id ?? null
}

/** 增量读取团队协调会话最近一次自动压缩的检查点 id。 */
export async function readAntigravityTeamCompactionId(
  record: AgentSessionRecord
): Promise<string | null> {
  let target: Target | null = null
  try {
    target = await resolveTarget(record)
    return target ? await readTarget(target) : null
  } catch {
    if (target) {
      cursors.delete(target.key)
    }
    return null
  }
}
