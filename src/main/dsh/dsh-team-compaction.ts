import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionAccountHomePath,
  isLegacyAgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { agentSessionProviderHandleChainHead } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { getRuntimePathBasename } from '../../shared/file-access/cross-platform-path'
import { parseDshSessionFileName } from '../../shared/dsh-session-log'
import { ACP_HANDLE_TRANSPORT } from '../acp/session/acp-structured-agent-definitions'
import { consumeCompleteJsonlLines } from '../ai-vault/parsing/session-scanner-jsonl-reader'
import { readTranscriptSlice } from '../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import {
  applyDshCompactionLine,
  cloneDshCompactionState,
  createDshCompactionState,
  type DshCompactionState
} from './dsh-compaction-log'
import { canonicalDshLogInDir, dshEncodedCwdBucket } from './dsh-transcript-import'

const FORMAT_VERSION = 4
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const CANONICAL_LOG = /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd] as const
const MAX_CURSORS = 64

type Cursor = {
  path: string
  compressed: boolean
  dev: number
  ino: number
  size: number
  lineOffset: number
  mtimeMs: number
  state: DshCompactionState
}
type Target = { key: string; id: string; path: string; cwd: string; compressed: boolean }
type FileSnapshot = { size: number; mtimeMs: number; dev: number; ino: number }

const cursors = new Map<string, Cursor>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function storeCursor(key: string, cursor: Cursor): void {
  cursors.delete(key)
  cursors.set(key, cursor)
  // 每进程最多保留 64 个会话游标。
  while (cursors.size > MAX_CURSORS) {
    const oldest = cursors.keys().next().value
    if (oldest === undefined) {
      break
    }
    cursors.delete(oldest)
  }
}

function resolveBinding(record: AgentSessionRecord): { home: string; id: string } | null {
  if (!record || record.provider !== 'dsh') {
    return null
  }
  const accountHome = record.accountHome
  if (
    !accountHome ||
    !isLegacyAgentSessionAccountHome(accountHome) ||
    accountHome.variable !== 'DSH_HOME'
  ) {
    return null
  }
  const home = agentSessionAccountHomePath(accountHome)
  if (!home) {
    return null
  }
  const handle = agentSessionProviderHandleChainHead(record.providerHandleChain ?? [])?.handle
  if (!handle || handle.transport !== ACP_HANDLE_TRANSPORT || handle.agent !== 'dsh') {
    return null
  }
  if (typeof handle.nativeId !== 'string' || !SESSION_ID.test(handle.nativeId)) {
    return null
  }
  return { home, id: handle.nativeId }
}

async function projectionCacheCwd(home: string, id: string): Promise<string | null> {
  const text = await readFile(
    join(home, 'storages', 'session_projcache', 'sessions', `${id}.json`),
    'utf8'
  ).catch(() => null)
  if (!text) {
    return null
  }
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(document) || typeof document.version !== 'number') {
    return null
  }
  if (!Number.isSafeInteger(document.version) || document.version < 3 || document.version > 7) {
    return null
  }
  const record = document.record
  if (!isRecord(record) || !isRecord(record.identity)) {
    return null
  }
  const cwd = record.identity.cwd
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : null
}

function canonicalLogDescriptor(logPath: string): { compressed: boolean } | null {
  const name = getRuntimePathBasename(logPath)
  if (!CANONICAL_LOG.test(name)) {
    return null
  }
  const parsed = parseDshSessionFileName(name)
  if (!parsed || parsed.version !== FORMAT_VERSION) {
    return null
  }
  return { compressed: parsed.compressed }
}

async function resolveTarget(record: AgentSessionRecord): Promise<Target | null> {
  const binding = resolveBinding(record)
  if (!binding) {
    return null
  }
  const key = `${binding.home}\u0000${binding.id}`
  const pinned =
    typeof record.launchDirectory === 'string' && record.launchDirectory.length > 0
      ? record.launchDirectory
      : null
  const cwd = pinned ?? (await projectionCacheCwd(binding.home, binding.id))
  const bucket = cwd ? dshEncodedCwdBucket(cwd) : null
  const logPath = bucket
    ? await canonicalDshLogInDir(join(binding.home, 'sessions', bucket, binding.id)).catch(
        () => null
      )
    : null
  const descriptor = logPath ? canonicalLogDescriptor(logPath) : null
  if (!cwd || !logPath || !descriptor) {
    cursors.delete(key)
    return null
  }
  return { key, id: binding.id, path: logPath, cwd, compressed: descriptor.compressed }
}

async function startsWithZstdMagic(path: string, offset: number): Promise<boolean> {
  const slice = await readTranscriptSlice(path, offset, ZSTD_MAGIC.length, 'exact')
  return slice.length === ZSTD_MAGIC.length && ZSTD_MAGIC.every((byte, i) => slice[i] === byte)
}

async function endsWithNewline(path: string, offset: number): Promise<boolean> {
  if (offset === 0) {
    return false
  }
  const slice = await readTranscriptSlice(path, offset - 1, 1, 'exact')
  return slice.length === 1 && slice[0] === 0x0a
}

async function readSnapshot(
  target: Target,
  appendFrom: Cursor | null,
  snapshot: FileSnapshot
): Promise<Cursor | null> {
  const state = appendFrom ? cloneDshCompactionState(appendFrom.state) : createDshCompactionState()
  const start = appendFrom ? (target.compressed ? appendFrom.size : appendFrom.lineOffset) : 0
  const result = await consumeCompleteJsonlLines({
    path: target.path,
    start,
    end: snapshot.size - 1,
    onLine: (line) => applyDshCompactionLine(state, line, target.id, target.cwd),
    shouldStop: () => state.invalid,
    ...(target.compressed && appendFrom ? { allowCompressedFrameResume: true } : {})
  })
  if (state.invalid || !state.sawHeader) {
    return null
  }
  const after = await stat(target.path).catch(() => null)
  if (!after || after.dev !== snapshot.dev || after.ino !== snapshot.ino) {
    return null
  }
  if (after.size < snapshot.size) {
    return null
  }
  return {
    path: target.path,
    compressed: target.compressed,
    dev: snapshot.dev,
    ino: snapshot.ino,
    size: snapshot.size,
    lineOffset: target.compressed ? 0 : result.consumedThrough,
    mtimeMs: snapshot.mtimeMs,
    state
  }
}

function sameFile(previous: Cursor, target: Target): boolean {
  return previous.path === target.path && previous.compressed === target.compressed
}

function sameSnapshot(previous: Cursor, before: FileSnapshot): boolean {
  return (
    previous.dev === before.dev &&
    previous.ino === before.ino &&
    previous.size === before.size &&
    previous.mtimeMs === before.mtimeMs
  )
}

function canAppend(previous: Cursor, before: FileSnapshot): boolean {
  return (
    previous.dev === before.dev &&
    previous.ino === before.ino &&
    before.size > previous.size &&
    before.mtimeMs >= previous.mtimeMs
  )
}

async function appendBoundaryValid(target: Target, previous: Cursor): Promise<boolean> {
  return target.compressed
    ? startsWithZstdMagic(target.path, previous.size)
    : endsWithNewline(target.path, previous.lineOffset)
}

async function readTarget(target: Target): Promise<string | null> {
  const before = await stat(target.path).catch(() => null)
  if (!before?.isFile() || before.size <= 0) {
    cursors.delete(target.key)
    return null
  }
  const previous = cursors.get(target.key)
  if (previous && sameFile(previous, target)) {
    if (sameSnapshot(previous, before)) {
      storeCursor(target.key, previous)
      return previous.state.latestId
    }
    if (canAppend(previous, before) && (await appendBoundaryValid(target, previous))) {
      const cursor = await readSnapshot(target, previous, before).catch(() => null)
      if (cursor) {
        storeCursor(target.key, cursor)
        return cursor.state.latestId
      }
    }
  } else if (previous) {
    cursors.delete(target.key)
  }
  const cursor = await readSnapshot(target, null, before).catch(() => null)
  if (!cursor) {
    cursors.delete(target.key)
    return null
  }
  storeCursor(target.key, cursor)
  return cursor.state.latestId
}

/** 读取已确认团队主控会话最近一次成功压缩的稳定 ID；失败、无效或缺失时返回 null。 */
export async function readDshTeamCompactionId(record: AgentSessionRecord): Promise<string | null> {
  let target: Target | null = null
  try {
    target = await resolveTarget(record)
    if (!target) {
      return null
    }
    return await readTarget(target)
  } catch {
    if (target) {
      cursors.delete(target.key)
    }
    return null
  }
}
