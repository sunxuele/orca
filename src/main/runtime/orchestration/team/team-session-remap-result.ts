import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { repoAgentTeamSchema } from '../../../../shared/repository/repo-agent-team'

export const TeamSessionRemapResultState = lazyZodSchema(() =>
  z.object({
    sessionId: z.string(),
    team: repoAgentTeamSchema,
    plans: z.array(z.object({ id: z.string(), revision: z.number() })),
    coordinator: z.object({
      model: z.string().nullable(),
      effort: z.string().nullable(),
      options: z.record(z.string(), z.string())
    }),
    changed: z.boolean()
  })
)

export function parseTeamSessionRemapResult(value: unknown) {
  return TeamSessionRemapResultState.parse(value)
}
