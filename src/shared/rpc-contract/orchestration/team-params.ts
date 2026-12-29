import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../agent-launch/catalog/tui-agent-config'
import type { RepoAgentTeam } from '../../repository/repo-agent-team'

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
  /** 可选的简短复用线索，供 inspect 的 conversations[] 展示；不自动选择会话。 */
  topic: z.string().trim().min(1).max(64).optional(),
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
  z.strictObject({
    operation: z.literal('inspect'),
    planId: z.string().optional(),
    /** summary 仅返回未关闭计划进度、冻结团队与当前轮复用来源；full 含完整历史，指定 planId 默认审核视图。 */
    view: z.enum(['summary', 'full']).optional()
  }),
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

// 会话重新匹配的请求逐字段精确校验：任何额外字段、模板夹带或未确认提交都会被拒绝。
const remapTeamMember = lazyZodSchema(() =>
  z.strictObject({
    agent: z.custom<TuiAgent>(isTuiAgent),
    responsibility: z.string().min(1),
    model: z.string().min(1).optional(),
    effort: z.string().min(1).optional()
  })
)
const remapTeam = lazyZodSchema(() =>
  z
    .strictObject({
      coordinator: remapTeamMember,
      workers: z
        .array(
          z.strictObject({
            id: z.uuid(),
            agent: z.custom<TuiAgent>(isTuiAgent),
            responsibility: z.string().min(1),
            model: z.string().min(1).optional(),
            effort: z.string().min(1).optional(),
            maxParallelSteps: z.number().int().min(1).max(32).optional()
          })
        )
        .min(1)
    })
    .refine(({ workers }) => new Set(workers.map(({ id }) => id)).size === workers.length, {
      path: ['workers'],
      message: 'Worker IDs must be unique'
    })
    .refine(
      ({ coordinator, workers }) =>
        [coordinator, ...workers].every((member) => !member.effort || member.model),
      { message: 'Reasoning effort requires a model' }
    )
)
const remapSelection = lazyZodSchema(() =>
  z
    .strictObject({
      model: z.string().min(1),
      effort: z.string().min(1).optional(),
      clearedEffort: z.literal(true).optional()
    })
    .refine((value) => !(value.effort !== undefined && value.clearedEffort !== undefined), {
      message: 'Specify either effort or clearedEffort, not both'
    })
)
const remapOperation = lazyZodSchema(() =>
  z.strictObject({
    operation: z.literal('remap'),
    requestId: z.uuid(),
    /** 第一次切换必须由界面显式确认，不提供任何静默改配入口。 */
    confirmed: z.literal(true),
    expected: z.strictObject({
      sessionId: z.string().min(1),
      workspaceId: z.string().min(1),
      provider: z.string().min(1),
      team: remapTeam,
      templateId: z.string().min(1).nullable().optional()
    }),
    /** Keys are `coordinator` and `worker:<index>` for every model-bearing member, and nothing else. */
    selections: z.record(z.string().min(1), remapSelection)
  })
)

export const TeamSessionRemapParams = lazyZodSchema(() =>
  z.strictObject({
    session: z.string().min(1),
    body: remapOperation
  })
)
export type TeamSessionRemapParamsInput = z.infer<typeof TeamSessionRemapParams>
export type TeamSessionRemapBody = z.infer<typeof remapOperation>
export type TeamSessionRemapExpected = TeamSessionRemapBody['expected']
export type TeamSessionRemapSelection = z.infer<typeof remapSelection>

export type TeamSessionRemapCoordinator = {
  model: string | null
  effort: string | null
  /** 协调员最新持久化的选项，下一轮按此实际启动。 */
  options: Record<string, string>
}

export type TeamSessionRemapResult = {
  sessionId: string
  team: RepoAgentTeam
  /** 本次同步更新了冻结团队快照的活跃计划；已关闭计划与审核历史保持不变。 */
  plans: { id: string; revision: number }[]
  coordinator: TeamSessionRemapCoordinator
  changed: boolean
}

export { orderedTeamSteps } from './team-step-order'
