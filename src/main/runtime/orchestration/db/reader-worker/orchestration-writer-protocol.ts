// Electron-free: shared by the orchestration DB worker and its client.
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'
import type {
  TeamOperationInput,
  TeamSessionRemapCoordinator,
  TeamSessionRemapExpected,
  TeamSessionRemapResult
} from '../../../../../shared/rpc-contract/orchestration/team-params'
import type { OrchestrationSessionCaller } from '../../addressing/orchestration-caller-identity'
import type { TeamPlan, TeamSessionBinding } from '../../team/team-plan-types'
import type { TeamWakeNotice, TeamWakeRequest } from '../../team/team-wake'

import type {
  OrchestrationReaderRequest,
  OrchestrationReaderResponse
} from './orchestration-reader-protocol'

export type TeamReportOperation = Extract<TeamOperationInput, { operation: 'report' }>

/** Team writes the worker runs against a second connection to the same database file. */
export type OrchestrationTeamWrite =
  | { op: 'writeSessionBinding'; binding: TeamSessionBinding }
  | { op: 'writePlan'; plan: TeamPlan; event: string; wakes?: readonly TeamWakeRequest[] }
  | {
      op: 'command'
      operation: TeamOperationInput
      caller: OrchestrationSessionCaller
      planTeam: RepoAgentTeam | null
      fingerprint: string
      /** Recovery keeps the rework opinion that created the sealed attempt. */
      carriedReworkReason?: string
    }
  | {
      op: 'report'
      operation: TeamReportOperation
      caller: OrchestrationSessionCaller
      fingerprint: string
      workerAutoReleaseEnabled: boolean
    }
  | {
      op: 'remap'
      requestId: string
      owner: string
      fingerprint: string
      expected: TeamSessionRemapExpected
      nextTeam: RepoAgentTeam
      coordinator: TeamSessionRemapCoordinator
      coordinatorChanged: boolean
    }

export type OrchestrationWriterRequest = {
  id: number
  /** The orchestration database file; main opens and migrates it first. */
  path: string
  write: OrchestrationTeamWrite
}

export type OrchestrationWriterResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }

export type OrchestrationWorkerRequest = OrchestrationReaderRequest | OrchestrationWriterRequest

export type OrchestrationWorkerResponse = OrchestrationReaderResponse | OrchestrationWriterResponse

export type TeamCommandResult = { plan: TeamPlan }

export type TeamReportResult = {
  sessionId: string
  planId: string
  status: string
  recipient: string
  dispatchId: string
  /** The coordinator's wake type: an action status or a failure escalation. */
  wakeType: 'status' | 'escalation'
}

export type TeamWritePlanResult = { revision: number; wakes: readonly TeamWakeNotice[] }

export type TeamRemapResult = {
  replayed: boolean
  response: TeamSessionRemapResult
}
