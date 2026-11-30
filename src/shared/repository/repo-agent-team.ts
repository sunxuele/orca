import { z } from 'zod'
import { isTuiAgent } from '../agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../agent-launch/catalog/tui-agent'

export const AGENT_TEAM_DEFAULT_PARALLEL_STEPS = 1
export const AGENT_TEAM_MAX_PARALLEL_STEPS = 32

const teamMember = z.object({
  agent: z.custom<TuiAgent>(isTuiAgent),
  responsibility: z.string().trim().min(1),
  model: z.string().trim().min(1).optional(),
  effort: z.string().trim().min(1).optional()
})

/** Missing means the historical single-step behavior; saved templates and plans keep that default. */
const parallelSteps = z
  .number()
  .int()
  .min(AGENT_TEAM_DEFAULT_PARALLEL_STEPS)
  .max(AGENT_TEAM_MAX_PARALLEL_STEPS)
  .optional()

export const repoAgentTeamSchema = z
  .object({
    coordinator: teamMember,
    workers: z.array(teamMember.extend({ id: z.uuid(), maxParallelSteps: parallelSteps })).min(1)
  })
  .refine(({ workers }) => new Set(workers.map(({ id }) => id)).size === workers.length, {
    path: ['workers'],
    message: 'Worker IDs must be unique'
  })
  .refine(
    ({ coordinator, workers }) =>
      [coordinator, ...workers].every((member) => !member.effort || member.model),
    {
      message: 'Reasoning effort requires a model'
    }
  )

export type RepoAgentTeam = z.infer<typeof repoAgentTeamSchema>
