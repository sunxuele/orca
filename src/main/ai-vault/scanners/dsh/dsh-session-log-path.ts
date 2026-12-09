import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { resolveAbsoluteDirOverride } from '../../../../shared/file-access/absolute-dir-override'

const DSH_SESSION_LOG_PATTERN = /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/i

export function isDshSessionLogPath(filePath: string): boolean {
  return DSH_SESSION_LOG_PATTERN.test(basename(filePath))
}

export function defaultDshSessionsDir(): string {
  return join(resolveAbsoluteDirOverride(process.env.DSH_HOME, join(homedir(), '.dsh')), 'sessions')
}
