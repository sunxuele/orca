/** ReFS CoW worktree: register an empty linked worktree, then block-clone the source checkout into it. */
import { runProcess } from '@orca/process-host'
import {
  windowsPowerShellPath,
  windowsSystem32Binary
} from '@orca/process-host/windows-system-binary'
import { readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { addWorktree } from './worktree-add'
import type { AddWorktreeOptions, AddWorktreeResult } from '../worktree-operation-options'

const LOW_SPACE_BYTES = 10 * 1024 * 1024 * 1024
const COPY_TIMEOUT_MS = 2 * 60 * 60_000
const GIT_STEP_TIMEOUT_MS = 30 * 60_000

export type RefsCowWorktreeRequest = {
  repoPath: string
  worktreePath: string
  branch: string
  baseBranch: string
  refreshLocalBaseRef: boolean
  options: AddWorktreeOptions
}

/** 块克隆源工作目录，再按所选分支建立目标工作树。 */
export async function addRefsCowWorktree(
  request: RefsCowWorktreeRequest
): Promise<AddWorktreeResult> {
  await assertRefsCowSupported(request)
  const headOid = await readHeadOid(request.repoPath)
  const [nestedWorktrees, unityTempDirs] = await Promise.all([
    listNestedWorktreePaths(request.repoPath),
    listUnityTempPaths(request.repoPath)
  ])
  // No checkout: the copy supplies every file, so Git only registers the worktree and branch.
  const result = await addWorktree(
    request.repoPath,
    request.worktreePath,
    request.branch,
    request.baseBranch,
    request.refreshLocalBaseRef,
    true,
    request.options
  )
  try {
    await robocopyWorkingTree(request.repoPath, request.worktreePath, [
      ...nestedWorktrees,
      ...unityTempDirs,
      request.worktreePath
    ])
    await materializeRefsCowCheckout(request, headOid)
  } catch (error) {
    await rollbackRefsCowWorktree(request)
    throw error
  }
  return result
}

/** CoW 复制完整的工作目录，无法与稀疏检出组合。 */
export function assertRefsCowCreateCompatible(sparse: boolean): void {
  if (sparse) {
    throw new Error('ReFS CoW copy cannot be combined with sparse checkout.')
  }
}

/** 以源提交建立索引，让 Git 更新差异并保留内容一致的块克隆文件。 */
async function materializeRefsCowCheckout(request: RefsCowWorktreeRequest, sourceHead: string) {
  const gitOptions = { cwd: request.worktreePath, timeout: GIT_STEP_TIMEOUT_MS }
  const preservesSourceChanges =
    !request.options.checkoutExistingBranch &&
    !request.options.trackRemoteBranch &&
    (await readHeadOid(request.worktreePath)) === sourceHead
  if (preservesSourceChanges) {
    // Mixed reset fills the empty index from HEAD without touching the copied files.
    await gitExecFileAsync(['reset', '-q'], gitOptions)
    return
  }

  await gitExecFileAsync(['read-tree', sourceHead], gitOptions)
  // 刷新未改动文件的索引缓存，避免 Git 重写已经块克隆的内容。
  await gitExecFileAsync(['status', '--porcelain', '--untracked-files=no'], gitOptions)
  await gitExecFileAsync(['read-tree', '--reset', '-u', 'HEAD'], gitOptions)
  await gitExecFileAsync(['clean', '-fd'], gitOptions)
}

async function assertRefsCowSupported(request: RefsCowWorktreeRequest): Promise<void> {
  if (process.platform !== 'win32' || request.options.wslDistro) {
    throw new Error('ReFS CoW copy is only available for native Windows projects.')
  }
  const sourceDrive = driveLetterOf(request.repoPath)
  const targetDrive = driveLetterOf(request.worktreePath)
  if (!sourceDrive || !targetDrive) {
    throw new Error('ReFS CoW copy requires drive-letter paths for the project and workspace.')
  }
  if (sourceDrive !== targetDrive) {
    throw new Error(
      `ReFS CoW copy needs the workspace on the same volume as the project (${sourceDrive}:), but it would be created on ${targetDrive}:. Change the workspace directory setting.`
    )
  }
  const volume = await readVolumeInfo(sourceDrive)
  if (volume.fileSystem.toLowerCase() !== 'refs') {
    throw new Error(
      `ReFS CoW copy needs a ReFS volume; ${sourceDrive}: is ${volume.fileSystem || 'unknown'}.`
    )
  }
  if (volume.freeBytes < LOW_SPACE_BYTES) {
    const gib = (volume.freeBytes / 1024 ** 3).toFixed(2)
    throw new Error(
      `ReFS CoW copy refused: only ${gib} GiB free on ${sourceDrive}:. Files that cannot be block-cloned may need full space.`
    )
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

async function readHeadOid(repoPath: string): Promise<string> {
  const { stdout } = await gitExecFileAsync(['rev-parse', '--verify', 'HEAD^{commit}'], {
    cwd: repoPath
  })
  const oid = stdout.trim()
  if (!oid) {
    throw new Error('ReFS CoW copy needs the project to have at least one commit.')
  }
  return oid
}

/** Other worktrees nested under the project must not be copied into the new one. */
async function listNestedWorktreePaths(repoPath: string): Promise<string[]> {
  const { stdout } = await gitExecFileAsync(['worktree', 'list', '--porcelain'], {
    cwd: repoPath
  })
  const root = win32.resolve(repoPath).toLowerCase()
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => win32.resolve(line.slice('worktree '.length)))
    .filter((path) => {
      const lower = path.toLowerCase()
      return lower !== root && lower.startsWith(`${root}\\`)
    })
}

/** 识别仓库根目录及一级子目录中的 Unity 工程，避开 Editor 持有的临时文件。 */
async function listUnityTempPaths(repoPath: string): Promise<string[]> {
  const entries = await readdir(repoPath, { withFileTypes: true })
  const roots = [
    '',
    ...entries
      .filter((entry) => entry.isDirectory() && entry.name !== '.git')
      .map((entry) => entry.name)
  ]
  const tempPaths = await Promise.all(
    roots.map(async (root) => {
      const marker = win32.join(repoPath, root, 'ProjectSettings', 'ProjectVersion.txt')
      const version = await stat(marker).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
          throw error
        }
        return undefined
      })
      if (!version?.isFile()) {
        return null
      }
      return root ? `${root}/Temp` : 'Temp'
    })
  )
  const candidates = tempPaths.filter((path) => path !== null)
  if (candidates.length === 0) {
    return []
  }

  const { stdout } = await gitExecFileAsync(
    ['ls-files', '-z', '--', ...candidates.map((path) => `:(top,icase,literal)${path}`)],
    { cwd: repoPath }
  )
  const trackedPaths = stdout.toLowerCase().split('\0')
  return candidates
    .filter((path) => {
      const lower = path.toLowerCase()
      return !trackedPaths.some((tracked) => tracked === lower || tracked.startsWith(`${lower}/`))
    })
    .map((path) => win32.resolve(repoPath, path))
}

async function robocopyWorkingTree(
  source: string,
  destination: string,
  excludedDirs: string[]
): Promise<void> {
  const logPath = join(tmpdir(), `orca-refs-cow-${Date.now()}.log`)
  const args = [
    win32.resolve(source),
    win32.resolve(destination),
    '/E',
    '/COPY:DAT',
    '/DCOPY:DAT',
    '/R:2',
    '/W:1',
    '/XJ',
    '/NP',
    '/NFL',
    '/NDL',
    // The linked worktree's own `.git` file must survive; the source's Git dir must not be copied.
    '/XD',
    '.git',
    ...excludedDirs.map((dir) => win32.resolve(dir)),
    '/XF',
    '.git',
    `/LOG:${logPath}`
  ]
  const { code } = await runProcess({
    program: windowsSystem32Binary('robocopy.exe'),
    args,
    timeoutMs: COPY_TIMEOUT_MS
  })
  // Robocopy exit codes 0-7 report success variants; 8 and above mean some files failed.
  if (code === null || code >= 8) {
    throw new Error(
      `ReFS CoW copy failed (robocopy exit code ${code ?? 'timeout'}). Log: ${logPath}`
    )
  }
}

async function rollbackRefsCowWorktree(request: RefsCowWorktreeRequest): Promise<void> {
  try {
    await gitExecFileAsync(['worktree', 'remove', '--force', resolve(request.worktreePath)], {
      cwd: request.repoPath,
      timeout: GIT_STEP_TIMEOUT_MS
    })
  } catch (error) {
    console.warn('addRefsCowWorktree: failed to remove partial worktree', error)
  }
  if (request.options.checkoutExistingBranch) {
    return
  }
  try {
    await gitExecFileAsync(['branch', '-D', request.branch], { cwd: request.repoPath })
  } catch (error) {
    console.warn('addRefsCowWorktree: failed to delete created branch', error)
  }
}
