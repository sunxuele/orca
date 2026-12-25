import { defineOrchestrationMethod } from './access/orchestration-method-access'
import {
  TeamCallParams,
  TeamRerunParams,
  TeamSessionRemapParams
} from '../../../../../shared/rpc-contract/orchestration/team-params'
import { readActingSessionRecord } from '../../orchestration/callers/orchestration-session-caller'
import { resolveOrcaSessionParty } from '../../../orchestration/addressing/orchestration-party'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'
import {
  readTeamDashboardPlans,
  readTeamStepHistory
} from '../../../orchestration/team/team-dashboard-plans'
import { TeamStepHistoryRequestState } from '../../../../../shared/orchestration/team-dashboard-plans'

export const ORCHESTRATION_TEAM_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.teamPlans',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'reads', targets: {}, collection: true },
    params: null,
    handler: (_params, { runtime }) => readTeamDashboardPlans(runtime.getOrchestrationDb())
  }),
  defineOrchestrationMethod({
    name: 'orchestration.teamStepHistory',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'reads', targets: {}, collection: true },
    params: TeamStepHistoryRequestState,
    handler: (params, { runtime }) =>
      readTeamStepHistory(runtime.getOrchestrationDb(), params.planId, params.stepKey)
  }),
  defineOrchestrationMethod({
    name: 'orchestration.team',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'writes', caller: 'from', targets: {} },
    params: TeamCallParams,
    handler: async (params, ctx) => {
      const { callTeam } = await import('../../../orchestration/team/team-runtime')
      return callTeam(params.body, ctx)
    }
  }),
  defineOrchestrationMethod({
    name: 'orchestration.teamRerun',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'writes', targets: { session: 'session' } },
    params: TeamRerunParams,
    handler: async (params, ctx) => {
      if (!ctx.caller || isAgentRpcCaller(ctx.caller) || ctx.orchestrationCaller) {
        throw new Error('Team rerun UI requires an authenticated user interface')
      }
      const { sessionId, record } = await readActingSessionRecord(
        ctx.runtime,
        params.session,
        'orchestration.teamRerun'
      )
      const { callTeam } = await import('../../../orchestration/team/team-runtime')
      return callTeam(params.body, {
        ...ctx,
        orchestrationCaller: {
          ...resolveOrcaSessionParty(sessionId, ctx.runtime.getOrchestrationDb()),
          sessionId,
          workspaceId: record.location.workspaceId
        }
      })
    }
  }),
  defineOrchestrationMethod({
    name: 'orchestration.teamSessionRemap',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'writes', targets: { session: 'session' } },
    params: TeamSessionRemapParams,
    handler: async (params, ctx) => {
      if (!ctx.caller || isAgentRpcCaller(ctx.caller) || ctx.orchestrationCaller) {
        throw new Error('Team session remap UI requires an authenticated user interface')
      }
      const { sessionId, record } = await readActingSessionRecord(
        ctx.runtime,
        params.session,
        'orchestration.teamSessionRemap'
      )
      const { callTeamSessionRemap } =
        await import('../../../orchestration/team/team-session-remap')
      return callTeamSessionRemap(
        params,
        {
          ...ctx,
          orchestrationCaller: {
            ...resolveOrcaSessionParty(sessionId, ctx.runtime.getOrchestrationDb()),
            sessionId,
            workspaceId: record.location.workspaceId
          }
        },
        record
      )
    }
  })
]
