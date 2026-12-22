import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import {
  WorktreeCowSupport,
  type WorktreeCowSupportResult
} from '../../../../../shared/rpc-contract/workspaces/worktree-cow-support-params'
import { probeWorktreeCowSupport } from '../../../../git/worktrees/creation/worktree-cow-support'
import {
  computeWorkspaceRootAsync,
  getWorktreePathSettings
} from '../../../../ipc/worktrees/paths/worktree-logic'
import { resolveWorktreeCreateRoute } from '../../../../workspaces/creation/worktree-create-execution-host-route'
import { getLocalProjectWorktreeGitOptions } from '../../../../workspaces/execution-host/project-runtime-git-options'
import { defineMethod, notShared } from '../../core'

function unavailable(reason: string): WorktreeCowSupportResult {
  return { kind: null, reason }
}

export const WORKTREE_COW_SUPPORT_METHOD = defineMethod({
  name: 'worktree.cowSupport',
  ...notShared('workspace'),
  params: WorktreeCowSupport,
  handler: async (params, { runtime }) => {
    const repo = await runtime.showRepo(
      params.repo.startsWith('id:') ? params.repo : `id:${params.repo}`
    )
    if (isFolderRepo(repo)) {
      return unavailable('CoW copy is only available for Git projects.')
    }
    const route = resolveWorktreeCreateRoute(repo)
    if (route.kind === 'ssh') {
      return unavailable('CoW copy is not available for SSH projects.')
    }
    if (route.kind === 'runtime') {
      return unavailable('CoW copy is not available for projects on another runtime host.')
    }
    if (isWslUncPath(repo.path)) {
      return unavailable('CoW copy is not available for WSL projects.')
    }
    const store = runtime.requireStore()
    let wslDistro: string | undefined
    try {
      wslDistro = getLocalProjectWorktreeGitOptions(store, repo).wslDistro
    } catch (error) {
      return unavailable(
        error instanceof Error ? error.message : 'Project runtime is unavailable on this host.'
      )
    }
    if (wslDistro) {
      return unavailable('CoW copy is not available for WSL projects.')
    }
    const pathSettings = getWorktreePathSettings(repo, store.getSettings(), wslDistro)
    const workspaceRoot = await computeWorkspaceRootAsync(repo.path, pathSettings)
    return probeWorktreeCowSupport(repo.path, workspaceRoot)
  }
})
