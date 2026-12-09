import { describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { dshZstdFrames, decodeDshSessionLog } from './dsh-session-log'
import { parseDshSessionFile } from './session-scanner-dsh-parser'

const HEADER = {
  type: 'session',
  version: 4,
  id: '11111111-1111-4111-8111-111111111111',
  createdAt: 1_700_000_000_000,
  cwd: 'E:\\Project\\Orca',
  isSeeded: false,
  delegationDepth: 0
}
const TITLE = {
  type: 'session/title',
  time: 1_700_000_001_000,
  data: { title: 'Synthetic DSH session', source: { kind: 'provider' } }
}
const USER = {
  type: 'user/message',
  time: 1_700_000_002_000,
  data: {
    id: 'user-1',
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text: 'Synthetic prompt' }]
  }
}
const ASSISTANT = {
  type: 'assistant/message',
  time: 1_700_000_003_000,
  data: {
    turn: 1,
    step: 1,
    message: { role: 'assistant', content: [{ type: 'text', text: 'Synthetic reply' }] },
    usage: { totalTokens: 42 }
  }
}

function frame(record: unknown): Buffer {
  return zstdCompressSync(Buffer.from(JSON.stringify(record)))
}

function log(records: unknown[]): Buffer {
  return Buffer.concat(records.map(frame))
}

async function writeSyntheticLog(
  records: unknown[],
  truncatedTail = false,
  plain = false
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-dsh-session-'))
  const path = join(dir, plain ? 'session.v4.jsonl' : 'session.v4.jsonl.zstd')
  const bytes = plain
    ? Buffer.from(`${records.map((record) => JSON.stringify(record)).join('\n')}\n`)
    : log(records)
  await writeFile(path, truncatedTail ? bytes.subarray(0, -5) : bytes)
  return path
}

describe('DSH session log', () => {
  it('walks concatenated frames and decodes every record', () => {
    const bytes = log([HEADER, TITLE, USER, ASSISTANT])
    expect(dshZstdFrames(bytes)).toHaveLength(4)
    const decoded = decodeDshSessionLog(bytes)
    expect(decoded.records.map((record) => record.type)).toEqual([
      'session',
      'session/title',
      'user/message',
      'assistant/message'
    ])
    expect(decoded.incompleteTail).toBe(false)
  })

  it('keeps complete frames when the tail is truncated', () => {
    const bytes = log([HEADER, TITLE, USER, ASSISTANT])
    const decoded = decodeDshSessionLog(bytes.subarray(0, -5))
    expect(decoded.records.map((record) => record.type)).toEqual([
      'session',
      'session/title',
      'user/message'
    ])
    expect(decoded.incompleteTail).toBe(true)
  })

  it('parses title, cwd, preview and the CLI resume command', async () => {
    const path = await writeSyntheticLog([HEADER, TITLE, USER, ASSISTANT])
    try {
      const session = await parseDshSessionFile({
        path,
        mtimeMs: 1_700_000_004_000,
        modifiedAt: new Date(1_700_000_004_000).toISOString()
      })
      expect(session).toMatchObject({
        agent: 'dsh',
        sessionId: HEADER.id,
        title: 'Synthetic DSH session',
        cwd: HEADER.cwd,
        messageCount: 2,
        totalTokens: 42
      })
      expect(session?.previewMessages.map((message) => message.text)).toEqual([
        'Synthetic prompt',
        'Synthetic reply'
      ])
      expect(session?.resumeCommand).toContain('dsh-tui --backend=dsh --resume')
    } finally {
      await rm(dirname(path), { recursive: true, force: true })
    }
  })

  it('parses plain JSONL when persistence compression is disabled', async () => {
    const path = await writeSyntheticLog([HEADER, TITLE, USER, ASSISTANT], false, true)
    try {
      const session = await parseDshSessionFile({
        path,
        mtimeMs: 1_700_000_004_000,
        modifiedAt: new Date(1_700_000_004_000).toISOString()
      })
      expect(session).toMatchObject({
        agent: 'dsh',
        sessionId: HEADER.id,
        title: 'Synthetic DSH session',
        cwd: HEADER.cwd,
        messageCount: 2
      })
    } finally {
      await rm(dirname(path), { recursive: true, force: true })
    }
  })

  it('does not list a subagent transcript as an independent session', async () => {
    const path = await writeSyntheticLog([
      { ...HEADER, origin: 'subagent', delegationDepth: 1 },
      USER
    ])
    try {
      await expect(
        parseDshSessionFile({
          path,
          mtimeMs: 1_700_000_004_000,
          modifiedAt: new Date(1_700_000_004_000).toISOString()
        })
      ).resolves.toBeNull()
    } finally {
      await rm(dirname(path), { recursive: true, force: true })
    }
  })

  it('publishes parsed messages for the search index consumer', async () => {
    const path = await writeSyntheticLog([HEADER, USER, ASSISTANT])
    const pushed: { role: string; text: string }[] = []
    try {
      await parseDshSessionFile(
        {
          path,
          mtimeMs: 1_700_000_004_000,
          modifiedAt: new Date(1_700_000_004_000).toISOString()
        },
        process.platform,
        {
          active: true,
          push: (message) => pushed.push({ role: message.role, text: message.text })
        }
      )
      expect(pushed).toEqual([
        { role: 'user', text: 'Synthetic prompt' },
        { role: 'assistant', text: 'Synthetic reply' }
      ])
    } finally {
      await rm(dirname(path), { recursive: true, force: true })
    }
  })
})
