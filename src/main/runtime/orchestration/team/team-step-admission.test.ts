import { expect, it } from 'vitest'
import {
  agentTeamTemplatesSchema,
  type AgentTeamTemplate
} from '../../../../shared/repository/agent-team-template'
import {
  repoAgentTeamSchema,
  type RepoAgentTeam
} from '../../../../shared/repository/repo-agent-team'
import { teamMemberParallelLimit, teamStepCanStart } from './team-step-admission'
import { resolveTeamSessionBinding } from './team-session-binding'
import { TeamPlanState, type TeamPlan } from './team-store'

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

it('keeps legacy templates, bindings and plans at one parallel step', () => {
  const legacyTeam: RepoAgentTeam = {
    coordinator: { agent: 'codex', responsibility: 'review' },
    workers: [{ id: memberId, agent: 'codex', responsibility: 'execute' }]
  }
  expect(repoAgentTeamSchema.safeParse(legacyTeam).success).toBe(true)
  const plan = boundPlan(legacyTeam, [step('a'), step('b')])
  expect(plan.team.workers[0]?.maxParallelSteps).toBeUndefined()
  expect(teamMemberParallelLimit(plan.team.workers[0])).toBe(1)
  expect(teamStepCanStart(plan, plan.steps[0]!)).toBe(true)
  plan.steps[0]!.status = 'running'
  expect(teamStepCanStart(plan, plan.steps[1]!)).toBe(false)
})

it('carries a saved worker limit through the binding into the persisted plan', () => {
  const plan = boundPlan(team(teamMember(memberId, 3)), [step('a'), step('b'), step('c')])
  expect(teamMemberParallelLimit(plan.team.workers[0])).toBe(3)
  for (const row of plan.steps) {
    expect(teamStepCanStart(plan, row)).toBe(true)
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
  expect(teamStepCanStart(plan, plan.steps[0]!)).toBe(true)
  plan.steps[0]!.status = 'running'
  expect(teamStepCanStart(plan, plan.steps[1]!)).toBe(true)
  plan.steps[1]!.status = 'running'
  expect(teamStepCanStart(plan, plan.steps[2]!)).toBe(false)
})

it('checks the current running count so a failed launch frees its slot in the same pass', () => {
  const plan = planOf(
    [step('a'), step('b'), step('c')],
    team(teamMember(memberId, 2), teamMember(otherMemberId, 2))
  )
  plan.steps[0]!.status = 'running'
  plan.steps[1]!.status = 'running'
  expect(teamStepCanStart(plan, plan.steps[2]!)).toBe(false)
  plan.steps[0]!.status = 'failed'
  expect(teamStepCanStart(plan, plan.steps[2]!)).toBe(true)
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
  expect(teamStepCanStart(plan, plan.steps[0]!)).toBe(true)
  expect(teamStepCanStart(plan, plan.steps[1]!)).toBe(false)
  plan.steps[0]!.status = 'awaitingReview'
  expect(teamStepCanStart(plan, plan.steps[1]!)).toBe(false)
  plan.steps[0]!.status = 'accepted'
  expect(teamStepCanStart(plan, plan.steps[1]!)).toBe(true)
  expect(teamStepCanStart(plan, plan.steps[2]!)).toBe(true)
})
