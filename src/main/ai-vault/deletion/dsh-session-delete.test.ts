import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { resetSessionParseCacheForTests } from '../parse-cache/session-parse-cache-store'
import { isolatedScanRoots } from '../scanner-fixtures/session-scanner-test-fixtures'
import { scanAiVaultSessions } from '../session-scanner'
import { removeAiVaultSessionPathPermanently } from './ai-vault-remote-delete-registry'
import { deleteHostAiVaultSession } from './host-session-delete'
import { deleteAiVaultSessionFile, type AiVaultSessionPathRemover } from './session-delete'
import {
  validateAiVaultSessionDeleteTarget,
  type ValidateAiVaultSessionDeleteTargetArgs
} from './session-delete-target'

const TARGET_ID = '11111111-1111-4111-8111-111111111111'
const SIBLING_ID = '22222222-2222-4222-8222-222222222222'
const CWD = '/repo/orca'

function dshLog(sessionId: string): string {
  const rows = [
    {
      type: 'session',
      version: 4,
      id: sessionId,
      createdAt: 1780000000000,
      cwd: CWD,
      isSeeded: false,
      delegationDepth: 0
    },
    {
      type: 'user/message',
      seq: 1,
      time: 1780000001000,
      data: {
        id: 'u1',
        role: 'user',
        source: { kind: 'user' },
        content: [{ type: 'text', text: 'delete me' }]
      }
    }
  ]
  return `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`
}

describe('DSH AI Vault session deletion', () => {
  let root: string
  let sessionsRoot: string

  const scanOptions = () => isolatedScanRoots(root)
  const validate = (
    filePath: string,
    extra: Partial<ValidateAiVaultSessionDeleteTargetArgs> = {}
  ) =>
    validateAiVaultSessionDeleteTarget({
      agent: 'dsh',
      filePath,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      rootOptions: scanOptions(),
      ...extra
    })
  const deleteTarget = (filePath: string, remover: AiVaultSessionPathRemover) =>
    deleteAiVaultSessionFile(
      {
        agent: 'dsh',
        filePath,
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        rootOptions: scanOptions()
      },
      remover
    )

  beforeEach(() => {
    resetSessionParseCacheForTests()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'orca-dsh-delete-')))
    sessionsRoot = join(root, 'dsh-sessions')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    resetSessionParseCacheForTests()
    rmSync(root, { recursive: true, force: true })
  })

  it('removes the whole session directory and leaves sibling sessions, old generations, and project files intact', async () => {
    const projectDir = join(sessionsRoot, '--repo-orca--')
    const targetDir = join(projectDir, TARGET_ID)
    const siblingDir = join(projectDir, SIBLING_ID)
    mkdirSync(targetDir, { recursive: true })
    mkdirSync(siblingDir, { recursive: true })
    const canonical = join(targetDir, 'session.v4.jsonl')
    writeFileSync(canonical, dshLog(TARGET_ID))
    // An older generation would resurface as its own row if only the listed log were removed.
    writeFileSync(join(targetDir, 'session.jsonl'), dshLog(TARGET_ID))
    // DSH's POSIX write lock belongs to this session's directory.
    writeFileSync(join(targetDir, 'session.lock'), '')
    const siblingFile = join(siblingDir, 'session.v4.jsonl')
    writeFileSync(siblingFile, dshLog(SIBLING_ID))
    const projectNote = join(projectDir, 'notes.txt')
    writeFileSync(projectNote, 'not a session')

    const before = await scanAiVaultSessions(scanOptions())
    expect(before.sessions.map((session) => session.sessionId).sort()).toEqual(
      [SIBLING_ID, TARGET_ID].sort()
    )

    const validation = validate(canonical)
    expect(validation.allowed).toBe(true)
    if (!validation.allowed) {
      throw new Error('expected the DSH session directory to be deletable')
    }
    expect(validation.removals).toEqual([
      { path: targetDir, kind: 'directory', roots: [sessionsRoot] }
    ])

    const removals: string[] = []
    const result = await deleteTarget(canonical, async (removal) => {
      removals.push(removal.path)
      await removeAiVaultSessionPathPermanently(removal)
    })
    expect(result).toEqual({ outcome: 'deleted' })
    expect(removals).toEqual([targetDir])
    expect(existsSync(targetDir)).toBe(false)
    expect(existsSync(projectDir)).toBe(true)
    expect([siblingFile, projectNote].every(existsSync)).toBe(true)

    resetSessionParseCacheForTests()
    const after = await scanAiVaultSessions(scanOptions())
    expect(after.sessions.map((session) => session.sessionId)).toEqual([SIBLING_ID])
  })

  it('refuses logs that are not inside a <cwd-slug>/<session-id> directory', () => {
    const projectDir = join(sessionsRoot, '--repo-orca--')
    mkdirSync(projectDir, { recursive: true })
    const inProject = join(projectDir, 'session.v4.jsonl')
    writeFileSync(inProject, dshLog(TARGET_ID))
    // Removing this file's parent would erase every session in the project.
    expect(validate(inProject)).toEqual({
      allowed: false,
      agent: 'dsh',
      reason: 'no-session-directory'
    })

    mkdirSync(sessionsRoot, { recursive: true })
    const atRoot = join(sessionsRoot, 'session.v4.jsonl')
    writeFileSync(atRoot, dshLog(TARGET_ID))
    expect(validate(atRoot)).toEqual({
      allowed: false,
      agent: 'dsh',
      reason: 'no-session-directory'
    })
    expect([inProject, atRoot].every(existsSync)).toBe(true)
  })

  it('accepts a compressed canonical log as the session-directory entry point', () => {
    const sessionDir = join(sessionsRoot, '--repo-orca--', '55555555-5555-4555-8555-555555555555')
    mkdirSync(sessionDir, { recursive: true })
    const compressed = join(sessionDir, 'session.v4.jsonl.zstd')
    writeFileSync(compressed, '')

    const validation = validate(compressed)
    expect(validation.allowed).toBe(true)
    if (!validation.allowed) {
      throw new Error('expected the compressed DSH log to be deletable')
    }
    expect(validation.removals).toEqual([
      { path: sessionDir, kind: 'directory', roots: [sessionsRoot] }
    ])
  })

  it('rejects traversal, synthetic ids, undiscoverable names, and non-local hosts', () => {
    const escaped = join(root, 'evil', 'session.v4.jsonl')
    mkdirSync(join(root, 'evil'), { recursive: true })
    writeFileSync(escaped, dshLog(TARGET_ID))
    const inSession = join(sessionsRoot, '--repo-orca--', TARGET_ID)

    expect(validate(join(sessionsRoot, '..', 'evil', 'session.v4.jsonl'))).toEqual({
      allowed: false,
      agent: 'dsh',
      reason: 'path-outside-known-roots'
    })
    expect(
      validate(join(sessionsRoot, '--repo-orca--', `${TARGET_ID}#db`, 'session.v4.jsonl'))
    ).toEqual({ allowed: false, agent: 'dsh', reason: 'synthetic-path' })
    expect(validate(join(inSession, 'notes.jsonl'))).toEqual({
      allowed: false,
      agent: 'dsh',
      reason: 'undiscoverable-path'
    })
    expect(validate(join(inSession, 'session.v4.jsonl'), { executionHostId: 'ssh:box' })).toEqual({
      allowed: false,
      agent: 'dsh',
      reason: 'non-local-host'
    })
    expect(existsSync(escaped)).toBe(true)
  })

  it('deletes through the host chain beneath $DSH_HOME', async () => {
    const dshHome = join(root, '.dsh')
    vi.stubEnv('DSH_HOME', dshHome)
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    const projectDir = join(dshHome, 'sessions', '--repo-orca--')
    const sessionId = '33333333-3333-4333-8333-333333333333'
    const sessionDir = join(projectDir, sessionId)
    mkdirSync(sessionDir, { recursive: true })
    writeFileSync(join(sessionDir, 'session.v4.jsonl'), dshLog(sessionId))

    const result = await deleteHostAiVaultSession(
      {
        agent: 'dsh',
        sessionId,
        filePath: join(sessionDir, 'session.v4.jsonl'),
        executionHostId: LOCAL_EXECUTION_HOST_ID
      },
      {
        removePath: removeAiVaultSessionPathPermanently,
        invalidateMultiHostListCache: () => {},
        invalidateBackgroundCache: async () => {}
      }
    )

    expect(result).toEqual({ outcome: 'deleted' })
    expect(existsSync(sessionDir)).toBe(false)
    expect(existsSync(projectDir)).toBe(true)
  })
})
