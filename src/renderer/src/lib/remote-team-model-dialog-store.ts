import { create } from 'zustand'
import type { RemoteTeamModelPlan, RemoteTeamModelSelection } from './remote-team-model-types'

/** Standalone so a pending launch confirmation is not evicted by another modal. */
export type RemoteTeamModelDialogRequest = {
  id: number
  plan: RemoteTeamModelPlan
  resolve: (selections: Record<string, RemoteTeamModelSelection> | null) => void
}

type Store = {
  request: RemoteTeamModelDialogRequest | null
}

export const useRemoteTeamModelDialogStore = create<Store>(() => ({
  request: null
}))

let nextRequestId = 1

export function openRemoteTeamModelDialog(
  plan: RemoteTeamModelPlan
): Promise<Record<string, RemoteTeamModelSelection> | null> {
  const previous = useRemoteTeamModelDialogStore.getState().request
  if (previous) {
    // A second launch replaces the dialog; the earlier launch must not receive this choice.
    previous.resolve(null)
  }
  return new Promise((resolve) => {
    useRemoteTeamModelDialogStore.setState({
      request: { id: nextRequestId++, plan, resolve }
    })
  })
}

function settle(
  request: RemoteTeamModelDialogRequest,
  selections: Record<string, RemoteTeamModelSelection> | null
): void {
  if (useRemoteTeamModelDialogStore.getState().request?.id !== request.id) {
    return
  }
  useRemoteTeamModelDialogStore.setState({ request: null })
  request.resolve(selections)
}

export function confirmRemoteTeamModelDialog(
  request: RemoteTeamModelDialogRequest,
  selections: Record<string, RemoteTeamModelSelection>
): void {
  settle(request, selections)
}

export function cancelRemoteTeamModelDialog(request: RemoteTeamModelDialogRequest): void {
  settle(request, null)
}
