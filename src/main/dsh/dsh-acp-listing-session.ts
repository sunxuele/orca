import { lstat, readdir, realpath, rm, unlink } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import type { AcpListingSession } from '../acp/discovery/acp-model-discovery-policy'

const SAFE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const SESSION_LOG = /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/

/** Removes a DSH ACP model-probe session and its projection cache. */
export async function discardDshAcpListingSession(session: AcpListingSession): Promise<void> {
  if (!SAFE_SESSION_ID.test(session.sessionId)) {
    return
  }
  const root = await realpath(join(session.accountHomePath, 'sessions')).catch(() => null)
  if (!root) {
    return
  }
  const workspaces = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const workspace of workspaces) {
    if (!workspace.isDirectory() || workspace.isSymbolicLink()) {
      continue
    }
    const workspacePath = join(root, workspace.name)
    const sessionPath = join(workspacePath, session.sessionId)
    const info = await lstat(sessionPath).catch(() => null)
    if (!info?.isDirectory() || info.isSymbolicLink()) {
      continue
    }
    const sessionRealPath = await realpath(sessionPath).catch(() => null)
    const workspaceRealPath = await realpath(workspacePath).catch(() => null)
    if (!sessionRealPath || !workspaceRealPath || dirname(sessionRealPath) !== workspaceRealPath) {
      continue
    }
    const entries = await readdir(sessionRealPath).catch(() => [])
    if (!entries.some((entry) => SESSION_LOG.test(entry))) {
      continue
    }
    await rm(sessionRealPath, { recursive: true })
  }

  const cacheRoot = join(session.accountHomePath, 'storages', 'session_projcache', 'sessions')
  const cachePath = join(cacheRoot, `${session.sessionId}.json`)
  const cacheInfo = await lstat(cachePath).catch(() => null)
  if (!cacheInfo?.isFile() || cacheInfo.isSymbolicLink()) {
    return
  }
  const cacheRealPath = await realpath(cachePath).catch(() => null)
  const cacheRootRealPath = await realpath(cacheRoot).catch(() => null)
  if (
    cacheRealPath &&
    cacheRootRealPath &&
    dirname(cacheRealPath) === cacheRootRealPath &&
    cacheRealPath.startsWith(`${cacheRootRealPath}${sep}`)
  ) {
    await unlink(cacheRealPath)
  }
}
