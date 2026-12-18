import type {
  DashboardRevealAgentArgs,
  DashboardSnapshot
} from '../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  TeamDashboardPlan,
  TeamDashboardRevealArgs,
  TeamStepHistoryEntry,
  TeamStepHistoryRequest
} from '../../../shared/orchestration/team-dashboard-plans'
import type {
  TerminalPreviewConnectResult,
  TerminalPreviewDataPayload
} from '../../../shared/terminal/replay/terminal-preview'

export type DashboardTeamPlanListArgs = {
  /** A paired host selector; omitted means this machine's runtime. */
  runtimeSelector?: string
}

export type DashboardTeamStepHistoryArgs = TeamStepHistoryRequest & {
  /** A paired host selector; omitted means this machine's runtime. */
  runtimeSelector?: string
}

export type DashboardApi = {
  openPopout: () => Promise<void>
  publishSnapshot: (snapshot: DashboardSnapshot) => Promise<void>
  getPopoutOpen: () => Promise<boolean>
  onPopoutOpenChanged: (callback: (open: boolean) => void) => () => void
  onSnapshotRequested: (callback: () => void) => () => void
  onRevealAgent: (callback: (args: DashboardRevealAgentArgs) => void) => () => void
  /** `explicit` only for a click on the card; watching an open dialog is a view. */
  onAckAgent: (callback: (paneKey: string, intent: 'view' | 'explicit') => void) => () => void
  requestSnapshot: () => Promise<void>
  onSnapshot: (callback: (snapshot: DashboardSnapshot) => void) => () => void
  listTeamPlans: (args?: DashboardTeamPlanListArgs) => Promise<TeamDashboardPlan[]>
  getTeamStepHistory: (args: DashboardTeamStepHistoryArgs) => Promise<TeamStepHistoryEntry[]>
  onRevealTeamSession: (callback: (args: TeamDashboardRevealArgs) => void) => () => void
  revealAgent: (args: DashboardRevealAgentArgs) => Promise<void>
  revealTeamSession: (args: TeamDashboardRevealArgs) => Promise<void>
  ackAgent: (paneKey: string, intent: 'view' | 'explicit') => Promise<void>
}

export type TerminalPreviewApi = {
  connect: (
    ptyId: string,
    opts?: { scrollbackRows?: number }
  ) => Promise<TerminalPreviewConnectResult>
  input: (ptyId: string, data: string) => Promise<boolean>
  /** Claims the PTY grid; returns the size actually in effect. */
  fit: (ptyId: string, cols: number, rows: number) => Promise<{ cols: number; rows: number } | null>
  ack: (ptyId: string, bytes: number) => Promise<void>
  unsubscribe: (ptyId: string) => Promise<void>
  onData: (callback: (payload: TerminalPreviewDataPayload) => void) => () => void
}
