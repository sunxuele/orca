import type { Repo } from '../../../../../shared/repository/repo-types'
import type { WorktreeCowSupportResult } from '../../../../../shared/rpc-contract/workspaces/worktree-cow-support-params'
import { runtimeTargetForRepoOwner } from '@/lib/workspace/ownership/repo-runtime-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'

export type WorktreeCowSupportKind = NonNullable<WorktreeCowSupportResult['kind']>

export type WorktreeCowCopySupport =
  | { status: 'loading' }
  | { status: 'supported'; kind: WorktreeCowSupportKind }
  | { status: 'unavailable'; reason?: string }

/** 向所选仓库执行主机查询 CoW 复制能力；旧主机没有该 RPC 时由调用方归为不可用。 */
export async function queryWorktreeCowSupport(
  repoId: string,
  repo: Repo | undefined
): Promise<WorktreeCowSupportResult> {
  const target = runtimeTargetForRepoOwner({ repos: repo ? [repo] : [] }, repoId)
  if (!target) {
    return { kind: null }
  }
  return callRuntimeRpc<WorktreeCowSupportResult>(
    target,
    'worktree.cowSupport',
    { repo: repoId },
    { background: true }
  )
}
