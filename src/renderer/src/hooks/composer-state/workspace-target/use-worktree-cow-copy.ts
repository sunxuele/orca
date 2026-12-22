import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  queryWorktreeCowSupport,
  type WorktreeCowCopySupport,
  type WorktreeCowSupportKind
} from '@/lib/workspace/creation/worktree-cow-support-client'

type CowCopyTarget = { key: string }

type CowCopyState =
  | { target: CowCopyTarget; status: 'supported'; kind: WorktreeCowSupportKind; checked: boolean }
  | { target: CowCopyTarget; status: 'unavailable'; reason?: string }

export function useWorktreeCowCopySupport(input: {
  advancedOpen: boolean
  repoId: string
  selectedRepo: Repo | undefined
  selectedRepoIsGit: boolean
  isProjectGroupTarget: boolean
  contextKey: string | null
}): {
  refsCowCopyEnabled: boolean
  setRefsCowCopyEnabled: (enabled: boolean) => void
  refsCowCopySupport: WorktreeCowCopySupport
} {
  const {
    advancedOpen,
    repoId,
    selectedRepo,
    selectedRepoIsGit,
    isProjectGroupTarget,
    contextKey
  } = input
  const activeKey =
    !isProjectGroupTarget && selectedRepoIsGit && repoId && contextKey ? contextKey : null
  const target = useMemo<CowCopyTarget | null>(
    () => (activeKey ? { key: activeKey } : null),
    [activeKey]
  )
  const [state, setState] = useState<CowCopyState | null>(null)
  const current = state?.target === target ? state : null

  useEffect(() => {
    if (!advancedOpen || !target || current) {
      return
    }
    let cancelled = false
    void queryWorktreeCowSupport(repoId, selectedRepo)
      .then((result) => {
        if (cancelled) {
          return
        }
        if (result.kind === 'apfs' || result.kind === 'refs') {
          setState({ target, status: 'supported', kind: result.kind, checked: false })
          return
        }
        setState({
          target,
          status: 'unavailable',
          ...(result.reason?.trim() ? { reason: result.reason } : {})
        })
      })
      .catch(() => {
        if (!cancelled) {
          setState({ target, status: 'unavailable' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [advancedOpen, current, repoId, selectedRepo, target])

  const support: WorktreeCowCopySupport = !target
    ? { status: 'unavailable' }
    : !current
      ? { status: 'loading' }
      : current.status === 'supported'
        ? { status: 'supported', kind: current.kind }
        : { status: 'unavailable', ...(current.reason ? { reason: current.reason } : {}) }
  const enabled = current?.status === 'supported' && current.checked
  const setEnabled = useCallback(
    (next: boolean) => {
      setState((previous) =>
        target && previous?.target === target && previous.status === 'supported'
          ? { ...previous, checked: next }
          : previous
      )
    },
    [target]
  )

  return {
    refsCowCopyEnabled: enabled,
    setRefsCowCopyEnabled: setEnabled,
    refsCowCopySupport: support
  }
}
