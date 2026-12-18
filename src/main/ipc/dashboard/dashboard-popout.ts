import { app, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { Store } from '../../persistence/loading-store/store'
import { createStoreNativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import type { KeybindingService } from '../../keybindings/keybinding-service'
import type { DashboardSnapshot } from '../../../shared/agent-status/presentation/dashboard-snapshot'
import {
  TeamStepHistoryRequestState,
  type TeamDashboardPlan,
  type TeamStepHistoryEntry
} from '../../../shared/orchestration/team-dashboard-plans'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  readTeamDashboardPlans,
  readTeamStepHistory
} from '../../runtime/orchestration/team/team-dashboard-plans'
import {
  createOrFocusDashboardPopout,
  closeDashboardPopout,
  getDashboardPopoutWindow,
  isDashboardPopoutRenderer,
  onDashboardPopoutOpenChanged
} from '../../window/dashboard-popout-window'
import { safelyRevealWindow } from '../../window/activation/focus-existing-window'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'
import { getTrustedUIRendererWindow, isTrustedUIRenderer, sendToTrustedUIRenderer } from '../ui'
import {
  admitDashboardSnapshot,
  isDashboardPaneKey,
  isDashboardRevealAgentArgs,
  isDashboardTeamSessionRevealArgs
} from './dashboard-payload-validation'

// Replay immediately on mount; clear on close to avoid showing a previous session.
let lastSnapshot: DashboardSnapshot | null = null

function isDashboardEnabled(store: Store): boolean {
  return store.getSettings().experimentalAgentDashboardPopout === true
}

export function registerDashboardPopoutHandlers(
  store: Store,
  runtime: OrcaRuntimeService,
  keybindings?: KeybindingService,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const nativeSettings = createStoreNativeSettingsProjection(store)
  if (ipc === ipcMain) {
    ipcMain.removeHandler('dashboardPopout:open')
    ipcMain.removeHandler('dashboard:publishSnapshot')
    ipcMain.removeHandler('dashboard:requestSnapshot')
    ipcMain.removeHandler('dashboard:getPopoutOpen')
    ipcMain.removeHandler('dashboard:listTeamPlans')
    ipcMain.removeHandler('dashboard:getTeamStepHistory')
    ipcMain.removeHandler('dashboardPopout:revealAgent')
    ipcMain.removeHandler('dashboardPopout:revealTeamSession')
    ipcMain.removeHandler('dashboardPopout:ackAgent')
  }

  onDashboardPopoutOpenChanged((open) => {
    if (!open) {
      lastSnapshot = null
    }
  })
  store.onSettingsChanged((updates, settings) => {
    if (
      'experimentalAgentDashboardPopout' in updates &&
      settings.experimentalAgentDashboardPopout !== true
    ) {
      lastSnapshot = null
      closeDashboardPopout()
    }
  })

  ipc.handle('dashboardPopout:open', (event): void => {
    if (!isTrustedUIRenderer(event.sender) || !isDashboardEnabled(store)) {
      return
    }
    createOrFocusDashboardPopout(nativeSettings, {
      getKeybindings: () => keybindings?.getOverrides()
    })
  })

  ipc.handle('dashboard:publishSnapshot', (event, snapshot: unknown): void => {
    if (!isTrustedUIRenderer(event.sender) || !isDashboardEnabled(store)) {
      return
    }
    const admitted = admitDashboardSnapshot(snapshot)
    // Explain stale replays instead of silently discarding malformed snapshots.
    if (!admitted) {
      console.warn('[dashboard] rejected malformed snapshot; pop-out keeps its previous board')
      return
    }
    if (admitted.droppedCardCount > 0) {
      console.warn(`[dashboard] dropped ${admitted.droppedCardCount} invalid card(s) from snapshot`)
    }
    // Retain omitted unchanged icons for newly mounting popouts; live forwards stay sparse.
    lastSnapshot =
      admitted.snapshot.repoIconsByRepoId === undefined && lastSnapshot?.repoIconsByRepoId
        ? { ...admitted.snapshot, repoIconsByRepoId: lastSnapshot.repoIconsByRepoId }
        : admitted.snapshot
    getDashboardPopoutWindow()?.webContents.send('dashboard:snapshot', admitted.snapshot)
  })

  // Replay immediately, then request fresh renderer state.
  ipc.handle('dashboard:requestSnapshot', (event): void => {
    if (!isDashboardPopoutRenderer(event.sender) || !isDashboardEnabled(store)) {
      return
    }
    if (lastSnapshot) {
      event.sender.send('dashboard:snapshot', lastSnapshot)
    }
    sendToTrustedUIRenderer('dashboard:snapshotRequested', null)
  })

  ipc.handle('dashboard:getPopoutOpen', (event): boolean =>
    isTrustedUIRenderer(event.sender) && isDashboardEnabled(store)
      ? getDashboardPopoutWindow() !== null
      : false
  )

  // Both the in-window drawer and the pop-out need the same project-wide team cards.
  ipc.handle('dashboard:listTeamPlans', (event): TeamDashboardPlan[] => {
    if (!isTrustedUIRenderer(event.sender) && !isDashboardPopoutRenderer(event.sender)) {
      return []
    }
    return readTeamDashboardPlans(runtime.getOrchestrationDb())
  })

  // 历史按需读取：只投影指定步骤，不随列表下发，也不走 Agent/聊天通道。
  ipc.handle('dashboard:getTeamStepHistory', (event, args: unknown): TeamStepHistoryEntry[] => {
    if (!isTrustedUIRenderer(event.sender) && !isDashboardPopoutRenderer(event.sender)) {
      return []
    }
    const request = TeamStepHistoryRequestState.safeParse(args)
    if (!request.success) {
      return []
    }
    return readTeamStepHistory(
      runtime.getOrchestrationDb(),
      request.data.planId,
      request.data.stepKey
    )
  })

  // Acknowledge in the main store so popout views also mute sidebar rows.
  ipc.handle('dashboardPopout:ackAgent', (event, args: unknown): void => {
    const ack = args && typeof args === 'object' ? args : {}
    const paneKey = 'paneKey' in ack ? ack.paneKey : undefined
    if (
      !isDashboardPopoutRenderer(event.sender) ||
      !isDashboardEnabled(store) ||
      !isDashboardPaneKey(paneKey)
    ) {
      return
    }
    sendToTrustedUIRenderer('ui:ackDashboardAgent', {
      paneKey,
      intent: 'intent' in ack && ack.intent === 'explicit' ? 'explicit' : 'view'
    })
  })

  const revealInMainWindow = (
    channel: 'ui:revealDashboardAgent' | 'ui:revealTeamSession',
    args: unknown
  ): void => {
    const mainWindow = getTrustedUIRendererWindow()
    if (!mainWindow) {
      return
    }
    safelyRevealWindow(mainWindow)
    mainWindow.webContents.send(channel, args)
    if (!isBackgroundLaunch()) {
      try {
        app.focus({ steal: true })
      } catch {
        // Best-effort; the per-window focus above may still bring it forward.
      }
    }
  }

  ipc.handle('dashboardPopout:revealAgent', (event, args: unknown): void => {
    if (
      !isDashboardPopoutRenderer(event.sender) ||
      !isDashboardEnabled(store) ||
      !isDashboardRevealAgentArgs(args)
    ) {
      return
    }
    revealInMainWindow('ui:revealDashboardAgent', args)
  })

  ipc.handle('dashboardPopout:revealTeamSession', (event, args: unknown): void => {
    if (
      !isDashboardPopoutRenderer(event.sender) ||
      !isDashboardEnabled(store) ||
      !isDashboardTeamSessionRevealArgs(args)
    ) {
      return
    }
    revealInMainWindow('ui:revealTeamSession', args)
  })
}
