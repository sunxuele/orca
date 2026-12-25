import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type {
  TeamSessionRemapParamsInput,
  TeamSessionRemapResult
} from '../../../../shared/rpc-contract/orchestration/team-params'
import { shallowOptionsEqual } from '../../agent-session/records/agent-session-record-options'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readActingSessionRecord } from '../../rpc/orchestration/callers/orchestration-session-caller'
import type { RpcContext } from '../../rpc/core'
import type { OrchestrationDb } from '../db/orchestration-db'
import { OrchestrationError } from '../orchestration-error'
import { sessionCaller } from './team-authority'
import { preservesRemapTeamStructure, sameRemapTeam } from './team-remap-team'
import { runQueuedTeam } from './team-runtime'
import {
  applyTeamRemapSelections,
  refuse,
  validateRemapTargets,
  type RemapTarget
} from './team-session-remap-targets'
import {
  parseTeamSessionRemapResult,
  readTeamPlans,
  readTeamSessionBinding,
  replayTeamRequest,
  writeTeamSessionRemap,
  type TeamSessionBinding
} from './team-store'

const NO_EFFECTS = { effectsApplied: false } as const
const REMAP_METHOD = 'orchestration.teamSessionRemap'

function validateExpectedSession(
  record: AgentSessionRecord,
  expected: TeamSessionRemapParamsInput['body']['expected'],
  caller: ReturnType<typeof sessionCaller>
): void {
  if (expected.sessionId !== caller.sessionId) {
    refuse('The remap request names a different session. Reload the team and retry.')
  }
  if (
    expected.workspaceId !== caller.workspaceId ||
    expected.workspaceId !== record.location.workspaceId
  ) {
    refuse('The remap request names a different workspace. Reload the team and retry.')
  }
  if (expected.provider !== record.provider) {
    refuse('The session provider changed. Reload the team and retry.')
  }
}

function requireRemapBinding(
  binding: TeamSessionBinding | null,
  expected: TeamSessionRemapParamsInput['body']['expected'],
  record: AgentSessionRecord
): RepoAgentTeam {
  if (
    !binding ||
    binding.sessionId !== expected.sessionId ||
    binding.workspaceId !== expected.workspaceId ||
    binding.provider !== expected.provider
  ) {
    refuse('The frozen project team does not match this session')
  }
  const team = binding.team
  if (binding.mode !== 'team' || !team) {
    refuse('This conversation was started without a project team')
  }
  if (team.coordinator.agent !== record.provider) {
    refuse('Only the configured coordinator agent can remap this session team')
  }
  if (
    expected.templateId !== undefined &&
    (binding.templateId ?? null) !== (expected.templateId ?? null)
  ) {
    refuse('The session team template changed. Reload the team before remapping.')
  }
  if (!sameRemapTeam(team, expected.team)) {
    refuse('The session team changed. Reload the team before remapping.')
  }
  return team
}

function validateActivePlanSnapshots(
  db: OrchestrationDb,
  expected: TeamSessionRemapParamsInput['body']['expected']
): void {
  for (const plan of readTeamPlans(db, expected.sessionId)) {
    if (plan.status !== 'active') {
      continue
    }
    if (plan.workspaceId !== expected.workspaceId) {
      refuse('An active plan workspace no longer matches this session. Reload the team and retry.')
    }
    if (!sameRemapTeam(plan.team, expected.team)) {
      refuse('An active plan team no longer matches the session team. Reload and retry.')
    }
  }
}

function buildCoordinatorResult(
  nextTeam: RepoAgentTeam,
  previousOptions: Record<string, string>,
  coordinatorTarget: RemapTarget | undefined
): {
  coordinator: TeamSessionRemapResult['coordinator']
  nextOptions: Record<string, string>
  changed: boolean
} {
  if (!coordinatorTarget) {
    const options = { ...previousOptions }
    return {
      coordinator: {
        model: options.model ?? null,
        effort: options.effort ?? null,
        options
      },
      nextOptions: options,
      changed: false
    }
  }
  const member = nextTeam.coordinator
  const options: Record<string, string> = { ...previousOptions, model: member.model! }
  if (member.effort !== undefined) {
    options.effort = member.effort
  } else {
    delete options.effort
  }
  return {
    coordinator: {
      model: member.model ?? null,
      effort: member.effort ?? null,
      options
    },
    nextOptions: options,
    changed: !shallowOptionsEqual(previousOptions, options)
  }
}

async function restoreCoordinatorOptions(
  store: NonNullable<ReturnType<typeof getStructuredAgentSessionHost>>['deps']['store'],
  sessionId: string,
  fence: number,
  options: Record<string, string>
): Promise<void> {
  try {
    await store.replaceSessionOptions({ sessionId, fence, options, now: Date.now() })
  } catch (error) {
    console.warn('[team] restoring coordinator options after failed remap failed', sessionId, error)
  }
}

/** Re-match a session's frozen team models on its execution host and update only future dispatch state. */
export async function callTeamSessionRemap(
  params: TeamSessionRemapParamsInput,
  ctx: RpcContext,
  actingRecord: AgentSessionRecord
): Promise<TeamSessionRemapResult> {
  const caller = sessionCaller(ctx)
  const db = ctx.runtime.getOrchestrationDb()
  const { body } = params
  const fingerprint = JSON.stringify(body)
  validateExpectedSession(actingRecord, body.expected, caller)

  // A retried request replays its stored answer even after the binding has moved to the new team.
  const replayed = replayTeamRequest(db, body.requestId, caller.sessionId, fingerprint)
  if (replayed !== undefined) {
    return parseTeamSessionRemapResult(replayed)
  }
  // Validate every model-bearing target before touching persisted state.
  const initialTeam = requireRemapBinding(
    readTeamSessionBinding(db, caller.sessionId),
    body.expected,
    actingRecord
  )
  const initialApplied = applyTeamRemapSelections(initialTeam, body.selections)
  await validateRemapTargets(ctx, actingRecord, initialApplied.targets)

  return runQueuedTeam(db, async () => {
    const { record } = await readActingSessionRecord(ctx.runtime, caller.sessionId, REMAP_METHOD)
    validateExpectedSession(record, body.expected, caller)
    const replay = replayTeamRequest(db, body.requestId, caller.sessionId, fingerprint)
    if (replay !== undefined) {
      return parseTeamSessionRemapResult(replay)
    }
    const currentTeam = requireRemapBinding(
      readTeamSessionBinding(db, caller.sessionId),
      body.expected,
      record
    )
    validateActivePlanSnapshots(db, body.expected)
    const applied = applyTeamRemapSelections(currentTeam, body.selections)
    if (
      !preservesRemapTeamStructure(currentTeam, applied.team) ||
      applied.team.coordinator.agent !== record.provider
    ) {
      refuse('The remapped team must preserve member identity, responsibility, and concurrency')
    }
    const store = getStructuredAgentSessionHost()?.deps.store
    if (!store) {
      throw new OrchestrationError(
        'session_caller_not_live',
        `Agent session ${caller.sessionId} cannot be verified on this host. No effects were applied.`,
        NO_EFFECTS
      )
    }
    const previousOptions = { ...record.options }
    const coordinatorTarget = applied.targets.find(({ rowKey }) => rowKey === 'coordinator')
    const built = buildCoordinatorResult(applied.team, previousOptions, coordinatorTarget)
    let updatedRecord: AgentSessionRecord | null = null
    if (built.changed) {
      updatedRecord = await store.replaceSessionOptions({
        sessionId: caller.sessionId,
        fence: record.lease.runtimeFence,
        options: built.nextOptions,
        now: Date.now()
      })
    }
    let result
    try {
      result = await writeTeamSessionRemap(db, {
        requestId: body.requestId,
        owner: caller.sessionId,
        fingerprint,
        expected: body.expected,
        nextTeam: applied.team,
        coordinator: built.coordinator,
        coordinatorChanged: built.changed
      })
    } catch (error) {
      if (updatedRecord) {
        await restoreCoordinatorOptions(
          store,
          caller.sessionId,
          updatedRecord.lease.runtimeFence,
          previousOptions
        )
      }
      throw error
    }
    if (result.replayed && updatedRecord) {
      await restoreCoordinatorOptions(
        store,
        caller.sessionId,
        updatedRecord.lease.runtimeFence,
        previousOptions
      )
    }
    return result.response
  })
}
