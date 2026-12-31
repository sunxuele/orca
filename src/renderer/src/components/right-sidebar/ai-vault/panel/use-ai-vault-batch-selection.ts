import { useRef, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'

export type AiVaultBatchRowSelection = {
  ids: ReadonlySet<string>
  eligible: ReadonlyMap<string, AiVaultSession>
  blocked: boolean
  toggle: (sessionId: string) => void
}

/** 将当前批量选择映射为虚拟行所需的状态。 */
export function aiVaultBatchRowProps(
  selection: AiVaultBatchRowSelection | undefined,
  sessionId: string | undefined
) {
  if (!selection || sessionId === undefined) {
    return {}
  }
  return {
    batchChecked: selection.ids.has(sessionId),
    batchBlocked: selection.blocked || !selection.eligible.has(sessionId),
    onToggleBatch: selection.toggle
  }
}

type Selection = {
  filterKey: string
  ids: ReadonlySet<string>
}

/** 将选择绑定到当前筛选条件，并为每次确认固定提交快照。 */
export function useAiVaultBatchSelection({
  candidates,
  filterKey,
  unavailable,
  requestDelete
}: {
  candidates: ReadonlyMap<string, AiVaultSession>
  filterKey: string
  unavailable: boolean
  requestDelete: (sessions: readonly AiVaultSession[]) => Promise<readonly AiVaultSession[] | null>
}) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const ids = reconcileAiVaultBatchSelection(
    selection,
    filterKey,
    candidates,
    pending || unavailable
  )
  if (selection && ids !== selection.ids) {
    setSelection({ filterKey, ids })
  }

  const blocked = pending || unavailable
  const update = (next: ReadonlySet<string>): void => setSelection({ filterKey, ids: next })
  const cancel = (): void => {
    if (!inFlight.current) {
      setSelection(null)
    }
  }
  const toggle = useLatestHandler((sessionId: string): void => {
    if (inFlight.current || blocked || !candidates.has(sessionId)) {
      return
    }
    setSelection((current) => {
      if (!current || current.filterKey !== filterKey) {
        return current
      }
      const next = new Set(current.ids)
      if (next.has(sessionId)) {
        next.delete(sessionId)
      } else {
        next.add(sessionId)
      }
      return { filterKey, ids: next }
    })
  })
  const submit = async (): Promise<void> => {
    if (inFlight.current || blocked || !selection || ids.size === 0) {
      return
    }
    const snapshot = [...candidates.values()].filter((session) => ids.has(session.id))
    inFlight.current = true
    setPending(true)
    await runBatchDelete(
      async () => {
        const failures = await requestDelete(snapshot)
        if (failures !== null) {
          setSelection((current) =>
            current === selection
              ? { filterKey, ids: new Set(failures.map((row) => row.id)) }
              : current
          )
        }
      },
      () => {
        inFlight.current = false
        setPending(false)
      }
    )
  }
  const allSelected = candidates.size > 0 && ids.size === candidates.size
  const rowSelection: AiVaultBatchRowSelection | undefined = selection
    ? { ids, eligible: candidates, blocked, toggle }
    : undefined

  return {
    rowSelection,
    pending,
    blocked,
    allSelected,
    count: ids.size,
    start: () => update(new Set()),
    cancel,
    toggleAll: () => {
      if (!inFlight.current && !blocked) {
        update(new Set(allSelected ? [] : candidates.keys()))
      }
    },
    submit
  }
}

const EMPTY_SELECTION: ReadonlySet<string> = new Set()

/** 提交结束后解除锁定，并让异常继续传给调用方。 */
async function runBatchDelete(run: () => Promise<void>, unlock: () => void): Promise<void> {
  try {
    await run()
  } finally {
    unlock()
  }
}

/** 保留仍在结果内的选择，切换筛选条件后丢弃原来的选择。 */
function reconcileAiVaultBatchSelection(
  selection: Selection | null,
  filterKey: string,
  candidates: ReadonlyMap<string, AiVaultSession>,
  deferPruning: boolean
): ReadonlySet<string> {
  if (!selection || selection.filterKey !== filterKey) {
    return EMPTY_SELECTION
  }
  if (deferPruning) {
    return selection.ids
  }
  for (const id of selection.ids) {
    if (!candidates.has(id)) {
      return new Set([...selection.ids].filter((rowId) => candidates.has(rowId)))
    }
  }
  return selection.ids
}
