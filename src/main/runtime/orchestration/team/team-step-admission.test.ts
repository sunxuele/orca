import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  agentTeamTemplatesSchema,
  type AgentTeamTemplate
} from '../../../../shared/repository/agent-team-template'
import {
  repoAgentTeamSchema,
  type RepoAgentTeam
} from '../../../../shared/repository/repo-agent-team'
import {
  createOrcaSessionId,
  type OrcaSessionId
} from '../../../../shared/agent-session/identity/orca-session-address'
import { TeamOperation } from '../../../../shared/rpc-contract/orchestration/team-params'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import { OrchestrationDb } from '../db/orchestration-db'
import { runTeamCommandInWorker } from './team-write-transactions'
import { teamMemberParallelLimit, teamStepCanStart } from './team-step-admission'
import { resolveTeamSessionBinding } from './team-session-binding'
import { readTeamPlans, TeamPlanState, type TeamPlan } from './team-store'

const memberId = 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2'
const otherMemberId = 'bb8fd8a0-b1ee-43a0-9f85-4478957ccfe3'
const templateId = '0c854d0e-0f5f-49bb-8cc5-3f4b2f7a9e11'
const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function teamMember(id: string, maxParallelSteps?: number): RepoAgentTeam['workers'][number] {
  return {
    id,
    agent: 'codex',
    responsibility: 'execute',
    ...(maxParallelSteps === undefined ? {} : { maxParallelSteps })
  }
}

function team(...workers: RepoAgentTeam['workers']): RepoAgentTeam {
  return {
    coordinator: { agent: 'codex', responsibility: 'review' },
    workers
  }
}

function step(
  key: string,
  overrides: Partial<TeamPlan['steps'][number]> = {}
): TeamPlan['steps'][number] {
  return {
    key,
    memberId,
    execution: 'fresh',
    objective: key,
    acceptance: ['done'],
    dependsOn: [],
    taskId: `task_${key}`,
    attempt: 1,
    status: 'pending',
    history: [],
    ...overrides
  }
}

function planOf(steps: TeamPlan['steps'], planTeam: RepoAgentTeam): TeamPlan {
  return {
    id: 'team_capacity',
    sessionId,
    workspaceId: 'repo-1::worktree',
    runId: 'run_1',
    objective: 'ship',
    revision: 0,
    status: 'active',
    team: planTeam,
    steps
  }
}

function boundPlan(planTeam: RepoAgentTeam, steps: TeamPlan['steps']): TeamPlan {
  const template: AgentTeamTemplate = { id: templateId, name: 'Parallel team', team: planTeam }
  const [saved] = agentTeamTemplatesSchema.parse([template])
  const binding = resolveTeamSessionBinding({
    sessionId,
    workspaceId: 'repo-1::worktree',
    repoId: 'repo-1',
    provider: 'codex',
    selection: { mode: 'template', templateId: saved!.id },
    templates: [saved!],
    repo: { agentTeam: null }
  })
  return TeamPlanState.parse(planOf(steps, binding.team!))
}

function callerFor(session: OrcaSessionId): OrchestrationSessionCaller {
  return {
    address: 'term_coord',
    terminalHandle: 'term_coord',
    paneKey: null,
    orcaSessionId: session,
    sessionId: session,
    workspaceId: 'repo-1::worktree'
  }
}

function createPlan(
  db: OrchestrationDb,
  caller: OrchestrationSessionCaller,
  planTeam: RepoAgentTeam,
  keys: string[] = ['work']
): TeamPlan {
  const command = TeamOperation.parse({
    operation: 'plan',
    requestId: randomUUID(),
    objective: 'ship',
    steps: keys.map((key) => ({
      key,
      memberId: planTeam.workers[0]!.id,
      objective: key,
      dependsOn: [],
      acceptance: ['done']
    }))
  })
  if (command.operation !== 'plan') {
    throw new Error('expected plan')
  }
  return runTeamCommandInWorker(db, command, caller, planTeam, randomUUID()).plan
}

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => {
  db.close()
})

it('keeps legacy templates, bindings and plans at one parallel step', () => {
  const legacyTeam: RepoAgentTeam = {
    coordinator: { agent: 'codex', responsibility: 'review' },
    workers: [{ id: memberId, agent: 'codex', responsibility: 'execute' }]
  }
  expect(repoAgentTeamSchema.safeParse(legacyTeam).success).toBe(true)
  const plan = boundPlan(legacyTeam, [step('a'), step('b')])
  expect(plan.team.workers[0]?.maxParallelSteps).toBeUndefined()
  expect(teamMemberParallelLimit(plan.team.workers[0])).toBe(1)
  expect(teamStepCanStart([plan], plan, plan.steps[0]!)).toBe(true)
  plan.steps[0]!.status = 'running'
  expect(teamStepCanStart([plan], plan, plan.steps[1]!)).toBe(false)
})

it('carries a saved worker limit through the binding into the persisted plan', () => {
  const plan = boundPlan(team(teamMember(memberId, 3)), [step('a'), step('b'), step('c')])
  expect(teamMemberParallelLimit(plan.team.workers[0])).toBe(3)
  for (const row of plan.steps) {
    expect(teamStepCanStart([plan], plan, row)).toBe(true)
    row.status = 'running'
  }
})

it('rejects limits outside the plan step ceiling', () => {
  expect(repoAgentTeamSchema.safeParse(team(teamMember(memberId, 1))).success).toBe(true)
  expect(repoAgentTeamSchema.safeParse(team(teamMember(memberId, 32))).success).toBe(true)
  expect(repoAgentTeamSchema.safeParse(team(teamMember(memberId, 0))).success).toBe(false)
  expect(repoAgentTeamSchema.safeParse(team(teamMember(memberId, 33))).success).toBe(false)
})

it('admits two independent fresh steps at limit 2 and leaves the third waiting', () => {
  const plan = planOf(
    [step('a'), step('b'), step('c')],
    team(teamMember(memberId, 2), teamMember(otherMemberId, 2))
  )
  expect(teamStepCanStart([plan], plan, plan.steps[0]!)).toBe(true)
  plan.steps[0]!.status = 'running'
  expect(teamStepCanStart([plan], plan, plan.steps[1]!)).toBe(true)
  plan.steps[1]!.status = 'running'
  expect(teamStepCanStart([plan], plan, plan.steps[2]!)).toBe(false)
})

it('checks the current running count so a failed launch frees its slot in the same pass', () => {
  const plan = planOf(
    [step('a'), step('b'), step('c')],
    team(teamMember(memberId, 2), teamMember(otherMemberId, 2))
  )
  plan.steps[0]!.status = 'running'
  plan.steps[1]!.status = 'running'
  expect(teamStepCanStart([plan], plan, plan.steps[2]!)).toBe(false)
  plan.steps[0]!.status = 'failed'
  expect(teamStepCanStart([plan], plan, plan.steps[2]!)).toBe(true)
})

it('waits for dependent acceptance before admitting the next step', () => {
  const plan = planOf(
    [
      step('build'),
      step('verify', { dependsOn: ['build'] }),
      step('extra', { memberId: otherMemberId })
    ],
    team(teamMember(memberId))
  )
  expect(teamStepCanStart([plan], plan, plan.steps[0]!)).toBe(true)
  expect(teamStepCanStart([plan], plan, plan.steps[1]!)).toBe(false)
  plan.steps[0]!.status = 'awaitingReview'
  expect(teamStepCanStart([plan], plan, plan.steps[1]!)).toBe(false)
  plan.steps[0]!.status = 'accepted'
  expect(teamStepCanStart([plan], plan, plan.steps[1]!)).toBe(true)
  expect(teamStepCanStart([plan], plan, plan.steps[2]!)).toBe(true)
})

it('accepts a second active plan and shares one member limit across both plans', () => {
  const session = createOrcaSessionId(randomUUID)
  const shared = team(teamMember(memberId, 2))
  const first = createPlan(db, callerFor(session), shared, ['a', 'b'])
  const second = createPlan(db, callerFor(session), shared, ['c'])
  expect(readTeamPlans(db, session).map((plan) => plan.status)).toEqual(['active', 'active'])
  expect(teamStepCanStart([first, second], first, first.steps[0]!)).toBe(true)
  first.steps[0]!.status = 'running'
  expect(teamStepCanStart([first, second], second, second.steps[0]!)).toBe(true)
  second.steps[0]!.status = 'running'
  expect(teamStepCanStart([first, second], first, first.steps[1]!)).toBe(false)
  first.steps[0]!.status = 'accepted'
  expect(teamStepCanStart([first, second], first, first.steps[1]!)).toBe(true)
})

it('keeps a cancelled plan slot until reconcile clears it and never charges foreign sessions', () => {
  const session = createOrcaSessionId(randomUUID)
  const shared = team(teamMember(memberId, 1))
  const cancelled = createPlan(db, callerFor(session), shared)
  cancelled.status = 'cancelled'
  cancelled.steps[0]!.status = 'running'
  const mine = createPlan(db, callerFor(session), shared)
  const foreign = createPlan(db, callerFor(createOrcaSessionId(randomUUID)), shared)
  foreign.steps[0]!.status = 'running'
  expect(teamStepCanStart([cancelled, mine, foreign], mine, mine.steps[0]!)).toBe(false)
  cancelled.steps[0]!.status = 'failed'
  expect(teamStepCanStart([cancelled, mine, foreign], mine, mine.steps[0]!)).toBe(true)
})
