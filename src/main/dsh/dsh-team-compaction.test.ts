import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { constants, zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { dshEncodedCwdBucket } from './dsh-transcript-import'
import { readDshTeamCompactionId } from './dsh-team-compaction'

const CREATED_AT = 1780000000000

const tempDirs: string[] = []
async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-dsh-team-compaction-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function dshFrame(rows: readonly Record<string, unknown>[]): Buffer {
  return zstdCompressSync(Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 }
  })
}

function dshLines(rows: readonly Record<string, unknown>[]): Buffer {
  return Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`)
}

function sessionLogPath(
  home: string,
  cwd: string,
  sessionId: string,
  fileName = 'session.v4.jsonl.zstd'
): string {
  return join(home, 'sessions', dshEncodedCwdBucket(cwd)!, sessionId, fileName)
}

async function writeLog(path: string, rows: readonly Record<string, unknown>[], compressed = true) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, compressed ? dshFrame(rows) : dshLines(rows))
}

async function appendLog(
  path: string,
  rows: readonly Record<string, unknown>[],
  compressed = true
) {
  await appendFile(path, compressed ? dshFrame(rows) : dshLines(rows))
}

function sessionFixture(id: string, cwd: string, headerOverrides: Record<string, unknown> = {}) {
  let seq = 0
  const event = (type: string, data: Record<string, unknown>) => ({
    type,
    seq: seq++,
    time: CREATED_AT + seq,
    data
  })
  const start = (
    compactionId: string,
    turn: number | null = 1,
    extra: Record<string, unknown> = {}
  ) => event('compaction/start', { compactionId, ...extra, turn })
  const summary = (compactionId: string, extra: Record<string, unknown> = {}) =>
    event('compaction/summary', {
      compactionId,
      summary: [{ type: 'text', text: 'synthetic summary' }],
      shadowedRange: { start: 0, end: 1 },
      shadowedSeqs: [0],
      shadowedTokenCount: 1,
      provider: 'deepseek',
      model: 'deepseek-chat',
      ...extra
    })
  const end = (compactionId: string, turn: number | null = 1, error?: string) =>
    event('compaction/end', {
      compactionId,
      turn,
      ...(error !== undefined ? { error } : {})
    })
  const complete = (compactionId: string, turn: number | null = 1) => [
    start(compactionId, turn),
    summary(compactionId),
    end(compactionId, turn)
  ]
  return {
    header: {
      type: 'session',
      version: 4,
      id,
      createdAt: CREATED_AT,
      cwd,
      isSeeded: false,
      delegationDepth: 0,
      ...headerOverrides
    },
    event,
    start,
    summary,
    end,
    complete
  }
}

async function writeProjectionCache(home: string, sessionId: string, cwd: string) {
  const path = join(home, 'storages', 'session_projcache', 'sessions', `${sessionId}.json`)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(
    path,
    `${JSON.stringify({
      version: 7,
      record: {
        identity: {
          formatVersion: 4,
          createdAt: CREATED_AT,
          cwd,
          isSeeded: false,
          inheritedEventCount: 0
        },
        rows: {}
      }
    })}\n`
  )
}

function makeRecord(
  home: string,
  sessionId: string,
  options: { cwd?: string; overrides?: Partial<AgentSessionRecord> } = {}
): AgentSessionRecord {
  const record: AgentSessionRecord = {
    schemaVersion: 2,
    sessionId: 'team-chat',
    provider: 'dsh',
    lease: {
      sessionId: 'team-chat',
      runtimeKind: 'native',
      runtimeFence: 1,
      handoffStage: null,
      provenHandleLinkId: null,
      ownerProcess: null,
      reservedSpawnToken: null,
      leaseDeadlineAt: 0,
      lastRenewedAt: 0,
      handoffOperationId: null,
      claimKeyId: 'test-key',
      claimStatus: 'released',
      unreconciled: false,
      deathEvidence: null
    },
    createdAt: 1,
    updatedAt: 1,
    location: {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      wslDistro: null,
      workspaceId: 'ws-1',
      workspaceKind: 'folder'
    },
    accountHome: { variable: 'DSH_HOME', path: home },
    providerHandleChain: [
      {
        linkId: 'link-1',
        handle: { transport: 'acp', agent: 'dsh', nativeId: sessionId },
        origin: 'created',
        mintedAtFence: 1,
        observedAt: 1
      }
    ],
    ...(options.cwd !== undefined ? { launchDirectory: options.cwd } : {}),
    ...options.overrides
  }
  return record
}

describe('readDshTeamCompactionId', () => {
  it('returns the latest successful compaction from appended v4 zstd frames and ignores chat text, failures, invalid ends, and unfinished starts', async () => {
    const root = await makeTempDir()
    const home = join(root, '.dsh')
    const cwd = join(root, 'repo')
    const sessionId = 'team-zstd'
    const fixture = sessionFixture(sessionId, cwd)
    const log = sessionLogPath(home, cwd, sessionId)
    await writeLog(log, [
      fixture.header,
      fixture.event('user/message', {
        id: 'u1',
        role: 'user',
        source: { kind: 'user' },
        content: [
          {
            type: 'text',
            text: '{"type":"compaction/end","data":{"compactionId":"fake-chat-id"}}'
          }
        ]
      }),
      ...fixture.complete('compact-1', 1),
      fixture.start('failed-1', 2),
      fixture.summary('failed-1'),
      fixture.end('failed-1', 2, 'provider error'),
      fixture.start('invalid-1', 3),
      fixture.end('invalid-1', 3),
      fixture.start('open-1', 4),
      fixture.summary('open-1')
    ])
    const record = makeRecord(home, sessionId, { cwd })
    await expect(readDshTeamCompactionId(record)).resolves.toBe('compact-1')

    await appendLog(log, [fixture.end('open-1', 4)])
    await expect(readDshTeamCompactionId(record)).resolves.toBe('open-1')

    await appendLog(log, [
      fixture.start('failed-2', 5),
      fixture.summary('failed-2'),
      fixture.end('failed-2', 5, 'boom')
    ])
    await expect(readDshTeamCompactionId(record)).resolves.toBe('open-1')

    await appendLog(log, fixture.complete('compact-2', 6))
    await expect(readDshTeamCompactionId(record)).resolves.toBe('compact-2')

    await appendLog(log, fixture.complete('compact-manual', null))
    await expect(readDshTeamCompactionId(record)).resolves.toBe('compact-manual')

    await appendLog(log, [
      fixture.event('compaction/start', { compactionId: 'missing-turn' }),
      fixture.summary('missing-turn'),
      fixture.event('compaction/end', { compactionId: 'missing-turn' })
    ])
    await expect(readDshTeamCompactionId(record)).resolves.toBe('compact-manual')
  })

  it('fails closed unless the record binds DSH_HOME, the ACP DSH handle, and the exact cwd bucket', async () => {
    const root = await makeTempDir()
    const home = join(root, 'bound-home')
    const otherHome = join(root, 'other-home')
    const cwd = join(root, 'repo')
    const otherCwd = join(root, 'other-repo')

    const baselineId = 'team-bind-base'
    const baseline = sessionFixture(baselineId, cwd)
    await writeLog(sessionLogPath(home, cwd, baselineId), [
      baseline.header,
      ...baseline.complete('compact-base')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, baselineId, { cwd }))).resolves.toBe(
      'compact-base'
    )
    await expect(
      readDshTeamCompactionId(
        makeRecord(home, baselineId, { cwd, overrides: { provider: 'codex' } })
      )
    ).resolves.toBeNull()
    await expect(
      readDshTeamCompactionId(
        makeRecord(home, baselineId, {
          cwd,
          overrides: { accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: home } }
        })
      )
    ).resolves.toBeNull()
    await expect(
      readDshTeamCompactionId(
        makeRecord(home, baselineId, {
          cwd,
          overrides: {
            providerHandleChain: [
              {
                linkId: 'link-1',
                handle: { transport: 'claude-sdk', agent: 'dsh', nativeId: baselineId },
                origin: 'created',
                mintedAtFence: 1,
                observedAt: 1
              }
            ]
          }
        })
      )
    ).resolves.toBeNull()
    await expect(
      readDshTeamCompactionId(
        makeRecord(home, baselineId, {
          cwd,
          overrides: {
            providerHandleChain: [
              {
                linkId: 'link-1',
                handle: { transport: 'acp', agent: 'claude', nativeId: baselineId },
                origin: 'created',
                mintedAtFence: 1,
                observedAt: 1
              }
            ]
          }
        })
      )
    ).resolves.toBeNull()

    const crossId = 'team-bind-cross'
    const crossFixture = sessionFixture(crossId, cwd)
    await writeLog(sessionLogPath(otherHome, cwd, crossId), [
      crossFixture.header,
      ...crossFixture.complete('other-account-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, crossId, { cwd }))).resolves.toBeNull()

    const headerId = 'team-bind-header-mismatch'
    const wrongHeaderFixture = sessionFixture('other-session-header', cwd)
    await writeLog(sessionLogPath(home, cwd, headerId), [
      wrongHeaderFixture.header,
      ...wrongHeaderFixture.complete('header-mismatch-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, headerId, { cwd }))).resolves.toBeNull()

    const cwdId = 'team-bind-cwd'
    const wrongCwdFixture = sessionFixture(cwdId, otherCwd)
    await writeLog(sessionLogPath(home, cwd, cwdId), [
      wrongCwdFixture.header,
      ...wrongCwdFixture.complete('cwd-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, cwdId, { cwd }))).resolves.toBeNull()

    const scanId = 'team-bind-no-scan'
    const scanFixture = sessionFixture(scanId, otherCwd)
    await writeLog(sessionLogPath(home, otherCwd, scanId), [
      scanFixture.header,
      ...scanFixture.complete('other-bucket-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, scanId, { cwd }))).resolves.toBeNull()
  })

  it('skips inherited seed history and rejects subagent, unseeded inheritance, older, and future format logs', async () => {
    const root = await makeTempDir()
    const home = join(root, '.dsh')
    const cwd = join(root, 'repo')

    const seededId = 'team-seeded'
    const seeded = sessionFixture(seededId, cwd, { isSeeded: true })
    await writeLog(sessionLogPath(home, cwd, seededId), [
      seeded.header,
      ...seeded.complete('inherited-compact', 1),
      seeded.event('session/end-seed', { inherited: true }),
      ...seeded.complete('own-compact', 2)
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, seededId, { cwd }))).resolves.toBe(
      'own-compact'
    )

    const seededOnlyId = 'team-seeded-only'
    const seededOnly = sessionFixture(seededOnlyId, cwd, { isSeeded: true })
    await writeLog(sessionLogPath(home, cwd, seededOnlyId), [
      seededOnly.header,
      ...seededOnly.complete('inherited-only', 1),
      seededOnly.event('session/end-seed', { inherited: true })
    ])
    await expect(
      readDshTeamCompactionId(makeRecord(home, seededOnlyId, { cwd }))
    ).resolves.toBeNull()

    const unseededId = 'team-unseeded-marker'
    const unseeded = sessionFixture(unseededId, cwd)
    await writeLog(sessionLogPath(home, cwd, unseededId), [
      unseeded.header,
      unseeded.event('session/end-seed', { inherited: true }),
      ...unseeded.complete('after-invalid-marker', 1)
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, unseededId, { cwd }))).resolves.toBeNull()

    const subagentId = 'team-subagent'
    const subagent = sessionFixture(subagentId, cwd, { origin: 'subagent' })
    await writeLog(sessionLogPath(home, cwd, subagentId), [
      subagent.header,
      ...subagent.complete('subagent-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, subagentId, { cwd }))).resolves.toBeNull()

    const deepId = 'team-deep'
    const deep = sessionFixture(deepId, cwd, { delegationDepth: 1 })
    await writeLog(sessionLogPath(home, cwd, deepId), [
      deep.header,
      ...deep.complete('deep-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, deepId, { cwd }))).resolves.toBeNull()

    const oldId = 'team-old-format'
    const old = sessionFixture(oldId, cwd, { version: 3 })
    await writeLog(sessionLogPath(home, cwd, oldId, 'session.v3.jsonl.zstd'), [
      old.header,
      ...old.complete('old-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, oldId, { cwd }))).resolves.toBeNull()

    const missingV4Id = 'team-v4-missing'
    const missingV4 = sessionFixture(missingV4Id, cwd, { isSeeded: undefined })
    await writeLog(sessionLogPath(home, cwd, missingV4Id), [
      missingV4.header,
      ...missingV4.complete('missing-v4-compact')
    ])
    await expect(
      readDshTeamCompactionId(makeRecord(home, missingV4Id, { cwd }))
    ).resolves.toBeNull()

    const futureId = 'team-future-format'
    const future = sessionFixture(futureId, cwd, { version: 5 })
    await writeLog(sessionLogPath(home, cwd, futureId, 'session.v4.jsonl.zstd'), [
      future.header,
      ...future.complete('v4-compact')
    ])
    await writeLog(sessionLogPath(home, cwd, futureId, 'session.v5.jsonl.zstd'), [
      future.header,
      ...future.complete('v5-compact')
    ])
    await expect(readDshTeamCompactionId(makeRecord(home, futureId, { cwd }))).resolves.toBeNull()
  })

  it('resolves cwd only through the exact per-session projection cache when launchDirectory is absent', async () => {
    const root = await makeTempDir()
    const home = join(root, '.dsh')
    const cwd = join(root, 'repo')
    const otherCwd = join(root, 'other-repo')
    const sessionId = 'team-cache'
    const fixture = sessionFixture(sessionId, cwd)
    await writeLog(sessionLogPath(home, cwd, sessionId), [
      fixture.header,
      ...fixture.complete('cache-compact')
    ])
    const record = makeRecord(home, sessionId)
    await expect(readDshTeamCompactionId(record)).resolves.toBeNull()

    await writeProjectionCache(home, sessionId, cwd)
    await expect(readDshTeamCompactionId(record)).resolves.toBe('cache-compact')

    await writeProjectionCache(home, sessionId, otherCwd)
    await expect(readDshTeamCompactionId(record)).resolves.toBeNull()
  })

  it('resumes uncompressed lines from the last committed offset and tolerates torn frames, missing logs, and corrupt files', async () => {
    const root = await makeTempDir()
    const home = join(root, '.dsh')
    const cwd = join(root, 'repo')

    const plainId = 'team-plain'
    const plain = sessionFixture(plainId, cwd)
    const plainLog = sessionLogPath(home, cwd, plainId, 'session.v4.jsonl')
    const prefix = dshLines([
      plain.header,
      plain.start('plain-compact', 1),
      plain.summary('plain-compact')
    ])
    const endLine = Buffer.from(JSON.stringify(plain.end('plain-compact', 1)))
    await mkdir(dirname(plainLog), { recursive: true })
    await writeFile(plainLog, Buffer.concat([prefix, endLine]))
    const plainRecord = makeRecord(home, plainId, { cwd })
    await expect(readDshTeamCompactionId(plainRecord)).resolves.toBeNull()
    await appendFile(plainLog, Buffer.from('\n'))
    await expect(readDshTeamCompactionId(plainRecord)).resolves.toBe('plain-compact')

    const tornId = 'team-torn'
    const torn = sessionFixture(tornId, cwd)
    const tornLog = sessionLogPath(home, cwd, tornId)
    const frame1 = dshFrame([torn.header, ...torn.complete('torn-1', 1)])
    const frame2 = dshFrame(torn.complete('torn-2', 2))
    await mkdir(dirname(tornLog), { recursive: true })
    await writeFile(tornLog, Buffer.concat([frame1, frame2.subarray(0, -5)]))
    const tornRecord = makeRecord(home, tornId, { cwd })
    await expect(readDshTeamCompactionId(tornRecord)).resolves.toBe('torn-1')
    await writeFile(tornLog, Buffer.concat([frame1, frame2]))
    await expect(readDshTeamCompactionId(tornRecord)).resolves.toBe('torn-2')

    const cleanedId = 'team-cleaned'
    const cleaned = sessionFixture(cleanedId, cwd)
    const cleanedLog = sessionLogPath(home, cwd, cleanedId)
    await writeLog(cleanedLog, [cleaned.header, ...cleaned.complete('cleaned-compact')])
    const cleanedRecord = makeRecord(home, cleanedId, { cwd })
    await expect(readDshTeamCompactionId(cleanedRecord)).resolves.toBe('cleaned-compact')
    await rm(dirname(cleanedLog), { recursive: true, force: true })
    await expect(readDshTeamCompactionId(cleanedRecord)).resolves.toBeNull()

    const newId = 'team-new-session'
    const fresh = sessionFixture(newId, cwd)
    const freshLog = sessionLogPath(home, cwd, newId)
    const freshRecord = makeRecord(home, newId, { cwd })
    await writeLog(freshLog, [fresh.header])
    await expect(readDshTeamCompactionId(freshRecord)).resolves.toBeNull()
    await writeLog(freshLog, [fresh.header, ...fresh.complete('new-session-compact', 1)])
    await expect(readDshTeamCompactionId(freshRecord)).resolves.toBe('new-session-compact')
    await expect(readDshTeamCompactionId(cleanedRecord)).resolves.toBeNull()

    const missingId = 'team-missing'
    await expect(readDshTeamCompactionId(makeRecord(home, missingId, { cwd }))).resolves.toBeNull()

    const corruptId = 'team-corrupt'
    const corruptLog = sessionLogPath(home, cwd, corruptId)
    await mkdir(dirname(corruptLog), { recursive: true })
    await writeFile(corruptLog, Buffer.from('not a zstd frame'))
    await expect(readDshTeamCompactionId(makeRecord(home, corruptId, { cwd }))).resolves.toBeNull()
  })
})
