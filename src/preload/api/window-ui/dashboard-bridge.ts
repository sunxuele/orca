import { ipcRenderer } from 'electron'
import { z } from 'zod'
import type {
  DashboardRevealAgentArgs,
  DashboardSnapshot
} from '../../../shared/agent-status/presentation/dashboard-snapshot'
import {
  TeamDashboardPlanState,
  TeamStepHistoryEntryState,
  type TeamDashboardPlan,
  type TeamDashboardRevealArgs,
  type TeamStepHistoryEntry
} from '../../../shared/orchestration/team-dashboard-plans'
import { RuntimeRpcEnvelopeSchema } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { DashboardTeamPlanListArgs, DashboardTeamStepHistoryArgs } from './dashboard-api'
import type { PreloadApi } from '../../api-types'

function runtimeRpcResult(response: unknown): unknown {
  const envelope = RuntimeRpcEnvelopeSchema.parse(response)
  if (!('ok' in envelope)) {
    throw new Error('Unexpected keepalive from the runtime')
  }
  if (!envelope.ok) {
    throw new Error(envelope.error.message)
  }
  return envelope.result
}

async function listTeamPlans(
  args: DashboardTeamPlanListArgs | undefined
): Promise<TeamDashboardPlan[]> {
  const result = args?.runtimeSelector
    ? runtimeRpcResult(
        await ipcRenderer.invoke('runtimeEnvironments:call', {
          selector: args.runtimeSelector,
          method: 'orchestration.teamPlans',
          background: true
        })
      )
    : await ipcRenderer.invoke('dashboard:listTeamPlans')
  return z.array(TeamDashboardPlanState).parse(result)
}

async function getTeamStepHistory(
  args: DashboardTeamStepHistoryArgs
): Promise<TeamStepHistoryEntry[]> {
  const request = { planId: args.planId, stepKey: args.stepKey }
  const result = args.runtimeSelector
    ? runtimeRpcResult(
        await ipcRenderer.invoke('runtimeEnvironments:call', {
          selector: args.runtimeSelector,
          method: 'orchestration.teamStepHistory',
          params: request,
          background: true
        })
      )
    : await ipcRenderer.invoke('dashboard:getTeamStepHistory', request)
  return z.array(TeamStepHistoryEntryState).parse(result)
}

export const dashboardApi = {
  openPopout: (): Promise<void> => ipcRenderer.invoke('dashboardPopout:open'),

  publishSnapshot: (snapshot: DashboardSnapshot): Promise<void> =>
    ipcRenderer.invoke('dashboard:publishSnapshot', snapshot),
  getPopoutOpen: (): Promise<boolean> => ipcRenderer.invoke('dashboard:getPopoutOpen'),
  onPopoutOpenChanged: (callback: (open: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean): void => callback(open)
    ipcRenderer.on('dashboard:popoutOpenChanged', listener)
    return () => ipcRenderer.removeListener('dashboard:popoutOpenChanged', listener)
  },
  onSnapshotRequested: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('dashboard:snapshotRequested', listener)
    return () => ipcRenderer.removeListener('dashboard:snapshotRequested', listener)
  },
  onRevealAgent: (callback: (args: DashboardRevealAgentArgs) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, args: DashboardRevealAgentArgs): void =>
      callback(args)
    ipcRenderer.on('ui:revealDashboardAgent', listener)
    return () => ipcRenderer.removeListener('ui:revealDashboardAgent', listener)
  },
  onAckAgent: (callback: (paneKey: string, intent: 'view' | 'explicit') => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      ack: { paneKey: string; intent: 'view' | 'explicit' }
    ): void => callback(ack.paneKey, ack.intent)
    ipcRenderer.on('ui:ackDashboardAgent', listener)
    return () => ipcRenderer.removeListener('ui:ackDashboardAgent', listener)
  },

  requestSnapshot: (): Promise<void> => ipcRenderer.invoke('dashboard:requestSnapshot'),
  onSnapshot: (callback: (snapshot: DashboardSnapshot) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: DashboardSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on('dashboard:snapshot', listener)
    return () => ipcRenderer.removeListener('dashboard:snapshot', listener)
  },
  listTeamPlans,
  getTeamStepHistory,
  onRevealTeamSession: (callback: (args: TeamDashboardRevealArgs) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, args: TeamDashboardRevealArgs): void =>
      callback(args)
    ipcRenderer.on('ui:revealTeamSession', listener)
    return () => ipcRenderer.removeListener('ui:revealTeamSession', listener)
  },
  revealAgent: (args: DashboardRevealAgentArgs): Promise<void> =>
    ipcRenderer.invoke('dashboardPopout:revealAgent', args),
  revealTeamSession: (args: TeamDashboardRevealArgs): Promise<void> =>
    ipcRenderer.invoke('dashboardPopout:revealTeamSession', args),
  ackAgent: (paneKey: string, intent: 'view' | 'explicit'): Promise<void> =>
    ipcRenderer.invoke('dashboardPopout:ackAgent', { paneKey, intent })
} satisfies PreloadApi['dashboard']
