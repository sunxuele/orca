import { z } from 'zod'

const text = z.string().trim().min(1).max(12000)
const stepKey = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const conversationChoice = {
  execution: z.enum(['fresh', 'reuse']).optional(),
  /** Source plan of the conversation; a new plan step may omit it to mean a dependency in this plan. */
  reusePlanId: text.optional(),
  reuseStepKey: stepKey.optional(),
  /** Pin one attempt of the source step; omit to use its latest completed attempt. */
  reuseDispatchId: text.optional()
}

const rerun = z.strictObject({
  operation: z.literal('rerun'),
  requestId: z.uuid(),
  planId: text,
  expectedRevision: z.number().int().nonnegative(),
  stepKey: text,
  ...conversationChoice
})

const step = z.strictObject({
  key: stepKey,
  memberId: z.uuid(),
  /** A new plan treats auto like fresh; rerun/rework resolves auto against the step's own history. */
  execution: z.enum(['auto', 'fresh', 'reuse']).default('auto'),
  reusePlanId: text.optional(),
  reuseStepKey: stepKey.optional(),
  reuseDispatchId: text.optional(),
  objective: text,
  dependsOn: z.array(z.string()).max(32),
  acceptance: z.array(text).min(1).max(16)
})

export const TeamOperation = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('plan'),
    requestId: z.uuid(),
    objective: text,
    steps: z.array(step).min(1).max(32)
  }),
  z.strictObject({ operation: z.literal('inspect'), planId: z.string().optional() }),
  z.strictObject({
    operation: z.literal('report'),
    requestId: z.uuid(),
    taskId: text,
    outcome: z.enum(['succeeded', 'failed']),
    summary: text,
    artifacts: z.array(z.strictObject({ path: text, description: text })).max(32)
  }),
  z.strictObject({
    operation: z.literal('review'),
    requestId: z.uuid(),
    planId: text,
    expectedRevision: z.number().int().nonnegative(),
    stepKey: text,
    decision: z.enum(['accept', 'rework']),
    reason: text,
    ...conversationChoice
  }),
  rerun,
  z.strictObject({
    operation: z.literal('finalize'),
    requestId: z.uuid(),
    planId: text,
    expectedRevision: z.number().int().nonnegative(),
    summary: text
  }),
  z.strictObject({
    operation: z.literal('cancel'),
    requestId: z.uuid(),
    planId: text,
    expectedRevision: z.number().int().nonnegative(),
    reason: text
  })
])

export const TeamCallParams = z.object({ from: z.string().min(1), body: TeamOperation })
export const TeamRerunParams = z.strictObject({
  session: z.string().min(1),
  body: rerun
})
export type TeamOperationInput = z.infer<typeof TeamOperation>

/** 校验依赖引用和有向无环图，返回稳定的拓扑顺序。 */
export function orderedTeamSteps(steps: z.infer<typeof step>[]) {
  const keys = new Set(steps.map((row) => row.key))
  if (
    keys.size !== steps.length ||
    steps.some((row) => row.dependsOn.some((key) => !keys.has(key)))
  ) {
    throw new Error('Step keys must be unique and all dependencies must exist')
  }
  const ordered: typeof steps = []
  const remaining = new Map(steps.map((row) => [row.key, row]))
  while (remaining.size) {
    const ready = [...remaining.values()].filter((row) =>
      row.dependsOn.every((key) => !remaining.has(key))
    )
    if (!ready.length) {
      throw new Error('Team plan dependencies contain a cycle')
    }
    for (const row of ready) {
      ordered.push(row)
      remaining.delete(row.key)
    }
  }
  return ordered
}
