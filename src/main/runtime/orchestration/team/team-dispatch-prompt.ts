import { z } from 'zod'
import type { OrchestrationDb } from '../db/orchestration-db'
import { readWorkerPresence } from '../db/worker-presence/worker-presence-store'
import { teamPlanForTask, type TeamPlan } from './team-store'

const TeamTaskSpec = z.looseObject({
  objective: z.string(),
  responsibility: z.string(),
  acceptance: z.array(z.string()),
  /** Dependency attempt ids at task creation; only changed ones are repeated to a continuing worker. */
  dependencies: z.array(z.object({ key: z.string(), taskId: z.string() })).optional(),
  /** Only the review that created this attempt; never the previous attempt's opinion. */
  reworkReason: z.string().optional(),
  /** Legacy specs embedded full reports; read them only to compare, never to deliver again. */
  context: z.array(z.object({ key: z.string(), report: z.unknown().optional() })).optional()
})
type TeamTaskSpec = z.infer<typeof TeamTaskSpec>

const PresenceRest = z.looseObject({
  requestError: z
    .looseObject({
      text: z.string().optional(),
      detail: z.string().optional()
    })
    .optional(),
  lastOutput: z.string().optional()
})

const TaskReport = z.looseObject({ summary: z.string().optional() })

type DependencyRef = { key: string; taskId?: string; report?: unknown }
type AcceptedDependency = {
  key: string
  taskId: string
  report: NonNullable<TeamPlan['steps'][number]['report']>
}

/** The delivered team message for one attempt; undefined when the task is not a readable team task. */
export function teamStepPreamble(args: {
  db: OrchestrationDb
  taskId: string
  dispatchId: string
  /** The spec delivered by this start, which may carry earlier-work text for a failed reopen. */
  taskSpec: string
  /** How to invoke Orca here (orca, orca-dev, or an executable path). */
  cli: string
}): string | undefined {
  const { db, taskId, dispatchId, taskSpec, cli } = args
  const plan = teamPlanForTask(db, taskId)
  const step = plan?.steps.find((row) => row.taskId === taskId)
  const task = db.getTask(taskId)
  const spec = task ? parseTaskSpec(task.spec) : undefined
  if (!plan || !step || !task || !spec) {
    return undefined
  }
  const dependencies = acceptedDependencies(plan, step)
  const dispatch = db.getDispatchContextById(dispatchId)
  const followed = dispatch?.follow_up_of_dispatch_id
    ? db.getDispatchContextById(dispatch.follow_up_of_dispatch_id)
    : undefined
  // Only this step's previous attempt, actually continued, already holds the task context.
  const continued = Boolean(
    task.parent_id && followed?.task_id === task.parent_id && taskSpec === task.spec
  )
  const report = reportInstruction(cli, taskId)
  if (continued && spec.reworkReason) {
    const previous = task.parent_id ? parseTaskSpec(db.getTask(task.parent_id)?.spec) : undefined
    const changed = dependencies.filter((dependency) =>
      dependencyChanged(previousDependencyRefs(previous).get(dependency.key), dependency)
    )
    return [
      `Orca team step ${taskId}`,
      '',
      `Rework requested for this attempt (replaces ${task.parent_id}):`,
      spec.reworkReason,
      ...(changed.length ? ['', 'Changed dependency results:', ...dependencyLines(changed)] : []),
      '',
      report
    ].join('\n')
  }
  const previous = previousAttempt(db, task.parent_id)
  return [
    `Orca team step ${taskId}`,
    '',
    `Plan objective: ${plan.objective}`,
    `Step objective: ${step.objective}`,
    `Responsibility: ${spec.responsibility}`,
    'Acceptance:',
    ...step.acceptance.map((criterion) => `- ${criterion}`),
    ...(spec.reworkReason
      ? ['', `Rework requested for this attempt (replaces ${task.parent_id}):`, spec.reworkReason]
      : []),
    ...(previous
      ? [
          '',
          'Previous attempt:',
          previous,
          'Its workspace changes remain; inspect them, keep completed work, and finish the remaining acceptance criteria. Accepted dependency work is complete; do not redo it.'
        ]
      : []),
    ...(dependencies.length
      ? ['', 'Accepted dependency results:', ...dependencyLines(dependencies)]
      : []),
    '',
    report
  ].join('\n')
}

/** The previous attempt's outcome only: never its prompt or review opinion. */
function previousAttempt(
  db: OrchestrationDb,
  taskId: string | null | undefined
): string | undefined {
  const task = taskId ? db.getTask(taskId) : undefined
  if (!task) {
    return undefined
  }
  const dispatch = db.getDispatchContext(task.id)
  const presence = dispatch ? readWorkerPresence(db, dispatch.id) : null
  const rest = presence?.report ? parsePresenceRest(presence.report) : undefined
  const report = parseTaskReport(task.result)
  const lines = [
    `- task ${task.id} ended ${task.status}`,
    ...(rest?.requestError?.text ? [`  Error: ${rest.requestError.text}`] : []),
    ...(rest?.requestError?.detail && rest.requestError.detail !== rest.requestError.text
      ? [`  Details: ${rest.requestError.detail}`]
      : []),
    ...(report?.summary ? [`  Report: ${clip(report.summary)}`] : []),
    ...(rest?.lastOutput ? [`  Last output: ${clip(rest.lastOutput)}`] : [])
  ]
  return lines.length > 1 ? lines.join('\n') : undefined
}

function parsePresenceRest(raw: string): z.infer<typeof PresenceRest> | undefined {
  try {
    const parsed = PresenceRest.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function parseTaskReport(raw: string | null | undefined): z.infer<typeof TaskReport> | undefined {
  if (!raw) {
    return undefined
  }
  try {
    const parsed = TaskReport.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function clip(text: string): string {
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}

function parseTaskSpec(raw: string | undefined): TeamTaskSpec | undefined {
  if (!raw) {
    return undefined
  }
  try {
    const parsed = TeamTaskSpec.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function acceptedDependencies(
  plan: TeamPlan,
  step: TeamPlan['steps'][number]
): AcceptedDependency[] {
  return step.dependsOn.flatMap((key) => {
    const dependency = plan.steps.find((row) => row.key === key)
    if (dependency?.status !== 'accepted' || !dependency.report) {
      return []
    }
    return [{ key, taskId: dependency.taskId, report: dependency.report }]
  })
}

function previousDependencyRefs(spec: TeamTaskSpec | undefined): Map<string, DependencyRef> {
  if (spec?.dependencies) {
    return new Map(spec.dependencies.map((ref) => [ref.key, ref]))
  }
  // A legacy parent named reports only; comparing them still avoids repeating an unchanged result.
  return new Map((spec?.context ?? []).map((ref) => [ref.key, ref]))
}

function dependencyChanged(
  ref: DependencyRef | undefined,
  dependency: AcceptedDependency
): boolean {
  if (!ref) {
    return true
  }
  if (ref.taskId !== undefined) {
    return ref.taskId !== dependency.taskId
  }
  return JSON.stringify(ref.report) !== JSON.stringify(dependency.report)
}

/** Conclusions and artifact paths only; the complete report stays readable in the plan record. */
function dependencyLines(dependencies: readonly AcceptedDependency[]): string[] {
  return dependencies.map(({ key, taskId, report }) => {
    const artifacts = (report.artifacts ?? [])
      .map((artifact) => `${artifact.path} — ${artifact.description}`)
      .join('; ')
    return `- ${key} (${taskId}): ${report.summary}${artifacts ? `\n  Artifacts: ${artifacts}` : ''}`
  })
}

function reportInstruction(cli: string, taskId: string): string {
  return `Report with \`${cli} orchestration team --spec-file <UTF-8 JSON file> --json\`: {"operation":"report","requestId":"<new UUID>","taskId":"${taskId}","outcome":"succeeded|failed","summary":"<result and verification>","artifacts":[]}. An empty artifacts array is valid.`
}
