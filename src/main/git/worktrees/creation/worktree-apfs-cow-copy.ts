/** APFS CoW 克隆完整工作树。 */
import { chmod, lstat, mkdir, readdir, readlink, realpath, symlink } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { runProcess } from '@orca/process-host'

const COPY_TIMEOUT_MS = 2 * 60 * 60_000
const FILES_PER_COPY_BATCH = 128
// 仅 Windows 按大小写不敏感匹配；macOS 需兼容区分大小写的 APFS。
const CASE_INSENSITIVE_PATHS = process.platform === 'win32'

type CloneContext = {
  excludedKeys: ReadonlySet<string>
}

/** 复用 /bin/cp -c 克隆与 -P 保留符号链接参数；失败不回退普通复制。 */
async function runCpClone(args: string[], timeoutMs: number): Promise<void> {
  const result = await runProcess({
    program: '/bin/cp',
    args,
    timeoutMs
  })
  if (result.code !== 0) {
    const detail = result.stderr.trim()
    throw new Error(
      `APFS clone failed (cp exit code ${result.code ?? 'timeout'})${detail ? `: ${detail}` : ''}`
    )
  }
}

export function cowPathKey(path: string): string {
  const resolvedPath = resolve(path)
  return CASE_INSENSITIVE_PATHS ? resolvedPath.toLowerCase() : resolvedPath
}

export function isCowPathWithin(parent: string, child: string): boolean {
  const parentKey = cowPathKey(parent)
  const prefix = parentKey.endsWith(sep) ? parentKey : `${parentKey}${sep}`
  return cowPathKey(child).startsWith(prefix)
}

/** 解析目录路径别名（如 /var 到 /private/var）；Windows 保持原路径语义。 */
export async function resolveCowDirectoryPath(path: string): Promise<string> {
  const resolvedPath = resolve(path)
  if (process.platform === 'win32') {
    return resolvedPath
  }
  try {
    return await realpath(resolvedPath)
  } catch {
    return resolvedPath
  }
}

/** 排除项只规范父目录别名，保留末端目录项名称，不解析末端符号链接。 */
async function resolveCowEntryKey(path: string): Promise<string> {
  const resolvedPath = resolve(path)
  const parent = await resolveCowDirectoryPath(dirname(resolvedPath))
  return cowPathKey(join(parent, basename(resolvedPath)))
}

function isExcluded(path: string, context: CloneContext): boolean {
  return context.excludedKeys.has(cowPathKey(path))
}

function hasExcludedDescendant(directoryPath: string, context: CloneContext): boolean {
  const directoryKey = cowPathKey(directoryPath)
  for (const excludedKey of context.excludedKeys) {
    if (excludedKey !== directoryKey && isCowPathWithin(directoryKey, excludedKey)) {
      return true
    }
  }
  return false
}

/** 克隆源工作区到已存在的链接工作树；无排除后代的子树整目录克隆以加速大目录。 */
export async function cloneWorktreeWithApfs(
  sourcePath: string,
  targetPath: string,
  excludedPaths: readonly string[]
): Promise<void> {
  const sourceRoot = await resolveCowDirectoryPath(sourcePath)
  // 目标自身始终排除，防止目标位于源目录时递归复制。
  const excludedKeys = new Set(
    await Promise.all([...excludedPaths, targetPath].map((path) => resolveCowEntryKey(path)))
  )
  const context: CloneContext = { excludedKeys }
  await cloneDirectory(sourceRoot, resolve(targetPath), context)
}

async function cloneDirectory(
  sourceDir: string,
  targetDir: string,
  context: CloneContext
): Promise<void> {
  const sourceStat = await lstat(sourceDir)
  const entries = await readdir(sourceDir, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    // 保留目标工作树自己的 .git 文件，不复制源 Git 目录。
    if (entry.name === '.git') {
      continue
    }
    const sourceEntry = join(sourceDir, entry.name)
    if (isExcluded(sourceEntry, context)) {
      continue
    }
    if (entry.isSymbolicLink()) {
      // 原样重建符号链接，不跟随链接。
      await symlink(await readlink(sourceEntry), join(targetDir, entry.name))
      continue
    }
    if (entry.isDirectory()) {
      const targetEntry = join(targetDir, entry.name)
      if (!hasExcludedDescendant(sourceEntry, context)) {
        await runCpClone(['-c', '-R', '-P', sourceEntry, targetEntry], COPY_TIMEOUT_MS)
        continue
      }
      await mkdir(targetEntry)
      await cloneDirectory(sourceEntry, targetEntry, context)
      continue
    }
    files.push(sourceEntry)
  }

  for (let offset = 0; offset < files.length; offset += FILES_PER_COPY_BATCH) {
    const batch = files.slice(offset, offset + FILES_PER_COPY_BATCH)
    await runCpClone(['-c', '-P', ...batch, targetDir], COPY_TIMEOUT_MS)
  }
  await chmod(targetDir, sourceStat.mode & 0o777)
}
