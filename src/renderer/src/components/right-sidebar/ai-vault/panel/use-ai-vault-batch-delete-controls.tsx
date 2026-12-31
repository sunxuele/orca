import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSearchHit } from '../../../../../../shared/ai-vault/search/ai-vault-search-types'
import type { ExecutionHostScope } from '../../../../../../shared/execution-host/execution-host'
import { useAiVaultBatchDeleteAction } from '../session-actions/ai-vault-session-delete-action'
import { getAiVaultBatchDeleteCandidates } from '../session-list/ai-vault-row-delete-eligibility'
import { useAiVaultBatchSelection } from './use-ai-vault-batch-selection'

/** 为历史面板绑定批量删除、选择控件和退出快捷键。 */
export function useAiVaultBatchDeleteControls({
  sessions,
  searchHits,
  executionHostScope,
  filterKey,
  unavailable,
  headerAction,
  onKeyDown,
  refresh,
  onDeleted
}: Parameters<typeof useAiVaultBatchDeleteAction>[0] & {
  sessions: readonly AiVaultSession[] | null
  searchHits?: ReadonlyMap<string, AiVaultSearchHit>
  executionHostScope: ExecutionHostScope
  filterKey: readonly unknown[]
  unavailable: boolean
  headerAction?: ReactNode
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}) {
  const t = useTranslate()
  const requestDelete = useAiVaultBatchDeleteAction({ refresh, onDeleted })
  const runtimeStatuses = useRuntimeStatusByEnvironmentId()
  const candidates = useMemo(
    () =>
      getAiVaultBatchDeleteCandidates(
        sessions ?? [],
        searchHits,
        executionHostScope,
        runtimeStatuses,
        t
      ),
    [sessions, searchHits, executionHostScope, runtimeStatuses, t]
  )
  const batch = useAiVaultBatchSelection({
    candidates,
    filterKey: JSON.stringify([executionHostScope, ...filterKey]),
    unavailable,
    requestDelete
  })
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = (): void => {
    batch.cancel()
    trigger.current?.focus()
  }
  const handleEscape = (event: KeyboardEvent<HTMLDivElement>): boolean => {
    if (
      !batch.rowSelection ||
      batch.pending ||
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    ) {
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    cancel()
    return true
  }
  return {
    rowSelection: batch.rowSelection,
    pending: batch.pending,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (!handleEscape(event)) {
        onKeyDown?.(event)
      }
    },
    headerAction:
      sessions === null ? (
        headerAction
      ) : (
        <>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="xs"
            aria-pressed={Boolean(batch.rowSelection)}
            disabled={!batch.rowSelection && (batch.blocked || candidates.size === 0)}
            onClick={batch.rowSelection ? cancel : batch.start}
          >
            {t('auto.components.right.sidebar.AiVaultPanel.batchSelect', 'Select')}
          </Button>
          {headerAction}
        </>
      ),
    toolbar: batch.rowSelection && (
      <AiVaultBatchSelectionBar
        count={batch.count}
        allSelected={batch.allSelected}
        canSelect={candidates.size > 0}
        blocked={batch.blocked}
        pending={batch.pending}
        onSelectAll={batch.toggleAll}
        onCancel={cancel}
        onDelete={() => void batch.submit()}
      />
    )
  }
}

/** 显示当前结果内的批量选择与删除操作。 */
function AiVaultBatchSelectionBar({
  count,
  allSelected,
  canSelect,
  blocked,
  pending,
  onSelectAll,
  onCancel,
  onDelete
}: {
  count: number
  allSelected: boolean
  canSelect: boolean
  blocked: boolean
  pending: boolean
  onSelectAll: () => void
  onCancel: () => void
  onDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [showProgress, setShowProgress] = useState(false)
  useEffect(() => {
    if (!pending) {
      setShowProgress(false)
      return
    }
    const timer = setTimeout(() => setShowProgress(true), 200)
    return () => clearTimeout(timer)
  }, [pending])
  const showSpinner = pending && showProgress
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-sidebar-border px-2.5 py-1.5">
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={blocked || !canSelect}
        onClick={onSelectAll}
      >
        {allSelected
          ? t('auto.components.right.sidebar.AiVaultPanel.batchClearSelection', 'Clear selection')
          : t('auto.components.right.sidebar.AiVaultPanel.batchSelectAll', 'Select all')}
      </Button>
      <span role="status" className="mr-auto text-2xs text-muted-foreground">
        {t('auto.components.right.sidebar.AiVaultPanel.batchSelectedCount', '{{count}} selected', {
          count
        })}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={onCancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="xs"
          className="relative"
          disabled={blocked || count === 0}
          aria-busy={pending}
          onClick={onDelete}
        >
          <span className={showSpinner ? 'opacity-0' : undefined}>
            {t(
              'auto.components.right.sidebar.AiVaultPanel.batchDeleteCount',
              'Delete ({{count}})',
              {
                count
              }
            )}
          </span>
          {showSpinner && (
            <span className="absolute inset-0 flex items-center justify-center">
              <LoadingSpinner className="size-3.5" />
            </span>
          )}
        </Button>
      </div>
    </div>
  )
}
