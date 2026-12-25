import React, { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useRemoteTeamModelDialogStore } from '@/lib/remote-team-model-dialog-store'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'

const RemoteTeamModelDialogModal = lazy(() =>
  import('./RemoteTeamModelDialogModal').then((m) => ({ default: m.RemoteTeamModelDialogModal }))
)

/** Root-hosted: launches from the team panel and remote entry points share one confirmation. */
export function RemoteTeamModelDialogHost(): React.JSX.Element | null {
  const request = useRemoteTeamModelDialogStore((state) => state.request)
  if (!request) {
    return null
  }
  return (
    <RecoverableRenderErrorBoundary boundaryId="modal.remote-team-models" surface="modal" compact>
      <Suspense fallback={null}>
        <RemoteTeamModelDialogModal key={request.id} request={request} />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )
}
