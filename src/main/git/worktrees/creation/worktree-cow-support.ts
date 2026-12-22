/** Probe native volume support for worktree CoW copies without writing to the filesystem. */
import { runProcess } from '@orca/process-host'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve, win32 } from 'node:path'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import type { WorktreeCowSupportResult } from '../../../../shared/rpc-contract/workspaces/worktree-cow-support-params'
import { canCloneWithApfs } from '../../../ipc/worktrees/linked-paths/worktree-apfs-clone'

const LOW_SPACE_BYTES = 10 * 1024 ** 3

function unavailable(reason: string): WorktreeCowSupportResult {
  return { kind: null, reason }
}

async function findExistingParentDirectory(path: string): Promise<string | null> {
  let current = resolve(path)
  for (;;) {
    try {
      const info = await stat(current)
      if (info.isDirectory()) {
        return current
      }
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        return null
      }
    }
    const parent = dirname(current)
    if (parent === current) {
      return null
    }
    current = parent
  }
}

function driveLetterOf(path: string): string | null {
  const match = /^([A-Za-z]):/.exec(win32.resolve(path))
  return match ? match[1].toUpperCase() : null
}

async function readVolumeInfo(drive: string): Promise<{ fileSystem: string; freeBytes: number }> {
  const script = `$v = Get-Volume -DriveLetter ${drive}; [pscustomobject]@{ fs = $v.FileSystem; free = $v.SizeRemaining } | ConvertTo-Json -Compress`
  const { stdout, code } = await runProcess({
    program: windowsPowerShellPath(),
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    timeoutMs: 60_000
  })
  if (code !== 0) {
    throw new Error(`Could not read the file system of ${drive}:.`)
  }
  const parsed: unknown = JSON.parse(stdout.trim())
  const record = typeof parsed === 'object' && parsed !== null ? parsed : {}
  const fileSystem = 'fs' in record ? record.fs : undefined
  const freeBytes = 'free' in record ? record.free : undefined
  return {
    fileSystem: typeof fileSystem === 'string' ? fileSystem : '',
    freeBytes: typeof freeBytes === 'number' ? freeBytes : 0
  }
}

async function probeRefsCowSupport(
  repoPath: string,
  worktreePath: string
): Promise<WorktreeCowSupportResult> {
  const sourceDrive = driveLetterOf(repoPath)
  const targetDrive = driveLetterOf(worktreePath)
  if (!sourceDrive || !targetDrive) {
    return unavailable('ReFS CoW copy requires drive-letter paths for the project and workspace.')
  }
  if (sourceDrive !== targetDrive) {
    return unavailable(
      `ReFS CoW copy needs the workspace on the same volume as the project (${sourceDrive}:), but it would be created on ${targetDrive}:. Change the workspace directory setting.`
    )
  }
  let volume: { fileSystem: string; freeBytes: number }
  try {
    volume = await readVolumeInfo(sourceDrive)
  } catch {
    return unavailable(`Could not read the file system of ${sourceDrive}: on this host.`)
  }
  if (volume.fileSystem.toLowerCase() !== 'refs') {
    return unavailable(
      `ReFS CoW copy needs a ReFS volume; ${sourceDrive}: is ${volume.fileSystem || 'unknown'}.`
    )
  }
  if (volume.freeBytes < LOW_SPACE_BYTES) {
    const gib = (volume.freeBytes / 1024 ** 3).toFixed(2)
    return unavailable(
      `ReFS CoW copy refused: only ${gib} GiB free on ${sourceDrive}:. Files that cannot be block-cloned may need full space.`
    )
  }
  return { kind: 'refs' }
}

async function probeApfsCowSupport(
  repoPath: string,
  worktreePath: string
): Promise<WorktreeCowSupportResult> {
  const sourceInfo = await stat(repoPath).catch(() => null)
  if (!sourceInfo?.isDirectory()) {
    return unavailable('APFS CoW copy requires the project directory to exist on this host.')
  }
  const targetDirectory = await findExistingParentDirectory(worktreePath)
  if (!targetDirectory) {
    return unavailable('APFS CoW copy requires an existing parent directory for the workspace.')
  }
  if (await canCloneWithApfs(repoPath, targetDirectory)) {
    return { kind: 'apfs' }
  }
  return unavailable('APFS CoW copy requires the project and workspace on the same APFS volume.')
}

export async function probeWorktreeCowSupport(
  repoPath: string,
  worktreePath: string
): Promise<WorktreeCowSupportResult> {
  if (isWslUncPath(repoPath) || isWslUncPath(worktreePath)) {
    return unavailable('CoW copy is not available for WSL projects.')
  }
  if (!isAbsolute(repoPath) || !isAbsolute(worktreePath)) {
    return unavailable('CoW copy requires absolute project and workspace paths.')
  }
  if (process.platform === 'win32') {
    return probeRefsCowSupport(repoPath, worktreePath)
  }
  if (process.platform === 'darwin') {
    return probeApfsCowSupport(repoPath, worktreePath)
  }
  return unavailable(`CoW copy is not supported on ${process.platform} hosts.`)
}
