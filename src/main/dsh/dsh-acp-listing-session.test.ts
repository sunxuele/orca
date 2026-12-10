import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { discardDshAcpListingSession } from './dsh-acp-listing-session'

const roots: string[] = []

async function accountHome(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'orca-dsh-acp-listing-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('discardDshAcpListingSession', () => {
  it('removes only the named session and its projection cache', async () => {
    const home = await accountHome()
    const target = 'abf897f2-ae13-41c3-998c-4706f9bd52ec'
    const other = 'fb0d202e-0e46-46da-807a-65035dadbb8b'
    const workspace = join(home, 'sessions', 'private-workspace')
    const targetPath = join(workspace, target)
    const otherPath = join(workspace, other)
    await mkdir(targetPath, { recursive: true })
    await mkdir(otherPath, { recursive: true })
    await writeFile(join(targetPath, 'session.v4.jsonl.zstd'), 'listing')
    await writeFile(join(otherPath, 'session.v4.jsonl.zstd'), 'user session')
    const cacheRoot = join(home, 'storages', 'session_projcache', 'sessions')
    const cache = join(cacheRoot, `${target}.json`)
    await mkdir(cacheRoot, { recursive: true })
    await writeFile(cache, '{}')

    await discardDshAcpListingSession({
      sessionId: target,
      cwd: join(tmpdir(), 'private-cwd'),
      accountHomePath: home,
      runAgent: async () => ''
    })

    await expect(readFile(join(otherPath, 'session.v4.jsonl.zstd'), 'utf8')).resolves.toBe(
      'user session'
    )
    await expect(readFile(join(targetPath, 'session.v4.jsonl.zstd'), 'utf8')).rejects.toMatchObject(
      { code: 'ENOENT' }
    )
    await expect(readFile(cache, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('ignores unsafe session ids', async () => {
    const home = await accountHome()
    await expect(
      discardDshAcpListingSession({
        sessionId: '../outside',
        cwd: home,
        accountHomePath: home,
        runAgent: async () => ''
      })
    ).resolves.toBeUndefined()
  })
})
