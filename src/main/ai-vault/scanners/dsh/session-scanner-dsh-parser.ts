import { basename } from 'node:path'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { addSessionContent } from '../../parsing/session-scanner-messages'
import {
  createAccumulator,
  finalizeSession,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { timestampMs } from '../../parsing/session-record-time'
import { normalizeTitleText } from '../../parsing/session-scanner-text-normalization'
import { asRecord } from '../../parsing/session-record-fields'
import { extractString } from '../../../../shared/text/trimmed-string'
import {
  throwIfAiVaultScanCancelled,
  waitForAiVaultScan
} from '../../scan-lifecycle/ai-vault-scan-cancellation'
import { openTranscriptReadStream } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import type { FileWithMtime } from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import { decodeDshSessionLog } from './dsh-session-log'

const MAX_DSH_LOG_BYTES = 128 * 1024 * 1024

/** DSH logs are a chain of zstd frames; read the compressed artifact through the transcript gate. */
async function readDshLogBytes(file: FileWithMtime, signal?: AbortSignal): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of openTranscriptReadStream(file.path, {}, 'scan', signal)) {
    throwIfAiVaultScanCancelled(signal)
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > MAX_DSH_LOG_BYTES) {
      throw new Error('DSH session log exceeds the supported size')
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, total)
}

function humanUserMessage(record: Record<string, unknown>): Record<string, unknown> | null {
  const data = asRecord(record.data)
  if (!data) {
    return null
  }
  const source = asRecord(data.source)
  if (source && source.kind !== 'user') {
    return null
  }
  return data
}

function lineTime(record: Record<string, unknown>): unknown {
  return record.time ?? undefined
}

function modelOf(record: Record<string, unknown>): string | null {
  const data = asRecord(record.data)
  if (!data) {
    return null
  }
  if (record.type === 'request/context') {
    return extractString(data.model) ?? null
  }
  if (record.type === 'request/header') {
    const header = asRecord(data.header)
    const config = asRecord(header?.config)
    return extractString(config?.model) ?? null
  }
  return null
}

/** Parse one DSH durable JSONL log, including logs made of concatenated zstd frames. */
export async function parseDshSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink,
  signal?: AbortSignal
): Promise<AiVaultSession | null> {
  let bytes: Buffer
  try {
    bytes = await waitForAiVaultScan(readDshLogBytes(file, signal), signal)
  } catch (error) {
    throwIfAiVaultScanCancelled(signal)
    if (error instanceof Error && error.name === 'AbortError') {
      throw error
    }
    return null
  }

  const decoded = decodeDshSessionLog(bytes)
  let header: Record<string, unknown> | null = null
  let title: string | null = null
  let model: string | null = null
  let totalTokens = 0
  let sessionId: string | null = null

  for (const record of decoded.records) {
    const type = record.type
    if (type === 'session') {
      header = record
      sessionId = extractString(record.id) ?? null
      // Subagent transcripts belong under their parent, as DSH's own session list treats them.
      if (
        record.origin === 'subagent' ||
        (typeof record.delegationDepth === 'number' && record.delegationDepth > 0)
      ) {
        return null
      }
      continue
    }
    if (type === 'session/title') {
      const data = asRecord(record.data)
      title = normalizeTitleText(extractString(data?.title) ?? '') || title
      continue
    }
    model = modelOf(record) ?? model
  }

  const headerCwd = extractString(header?.cwd) ?? null
  if (!sessionId) {
    // Header-less fragments are not a resumable conversation.
    return null
  }
  const accumulator = createAccumulator({ agent: 'dsh', file, sessionId, messages })
  accumulator.cwd = headerCwd
  accumulator.title = title
  accumulator.fallbackTitle = headerCwd ? basename(headerCwd) : null
  accumulator.model = model
  const createdAt = timestampMs(header?.createdAt)
  if (Number.isFinite(createdAt)) {
    accumulator.createdAt = new Date(createdAt).toISOString()
    accumulator.earliestTimestampMs = createdAt
    accumulator.latestTimestampMs = createdAt
  }

  for (const record of decoded.records) {
    updateTimeline(accumulator, lineTime(record))
    if (record.type === 'user/message') {
      const data = humanUserMessage(record)
      if (data && addSessionContent(accumulator, 'user', data.content, lineTime(record))) {
        accumulator.messageCount++
        accumulator.lastUserPrompt = accumulator.previewMessages.at(-1)?.text ?? null
      }
      continue
    }
    if (record.type === 'assistant/message') {
      const data = asRecord(record.data)
      const message = asRecord(data?.message)
      if (
        message &&
        addSessionContent(accumulator, 'assistant', message.content, lineTime(record))
      ) {
        accumulator.messageCount++
      }
      const usage = asRecord(data?.usage)
      const tokens = usage?.totalTokens
      if (typeof tokens === 'number' && Number.isFinite(tokens)) {
        totalTokens = Math.max(totalTokens, tokens)
      }
    }
  }
  const modifiedAt = Date.parse(file.modifiedAt)
  if (Number.isFinite(modifiedAt) && modifiedAt > accumulator.latestTimestampMs) {
    accumulator.updatedAt = file.modifiedAt
  }
  accumulator.totalTokens = totalTokens

  return finalizeSession(accumulator, platform)
}
