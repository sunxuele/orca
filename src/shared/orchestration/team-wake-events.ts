/** The team events that need the coordinator's attention: review, answer, failure. Ordinary progress
 *  is persisted in the plan only and never becomes mail. */
export const TEAM_WAKE_EVENT_KINDS = ['review', 'question', 'failed'] as const
export type TeamWakeEventKind = (typeof TEAM_WAKE_EVENT_KINDS)[number]

/** The mailbox type each event is delivered as: a high-priority status (action, unlike FYI progress),
 *  an ask, or an escalation. */
export const TEAM_WAKE_EVENT_MESSAGE_TYPE = {
  review: 'status',
  question: 'question',
  failed: 'escalation'
} as const satisfies Record<TeamWakeEventKind, string>

/** Persisted with the message, so a coordinator can tell the exact attempt and plan revision apart. */
export type TeamWakeEventPayload = {
  teamPlanId: string
  stepKey: string
  taskId: string
  attempt: number
  revision: number
  kind: TeamWakeEventKind
  dispatchId?: string
}

/** One attempt's one event has one mailbox row: recovery and retries cannot enqueue it twice. */
export function teamWakeEventMessageId(input: { kind: TeamWakeEventKind; taskId: string }): string {
  return `msg_team_${input.kind}_${input.taskId}`
}

/** Read the trusted team event marker a persisted wake carries; ordinary mail returns null. */
export function parseTeamWakeEventPayload(
  raw: string | null | undefined
): TeamWakeEventPayload | null {
  if (!raw) {
    return null
  }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const kind = 'kind' in value ? value.kind : undefined
  if (
    (kind !== 'review' && kind !== 'question' && kind !== 'failed') ||
    !('teamPlanId' in value && typeof value.teamPlanId === 'string') ||
    !('stepKey' in value && typeof value.stepKey === 'string') ||
    !('taskId' in value && typeof value.taskId === 'string') ||
    !('attempt' in value && typeof value.attempt === 'number') ||
    !('revision' in value && typeof value.revision === 'number') ||
    ('dispatchId' in value && typeof value.dispatchId !== 'string')
  ) {
    return null
  }
  return {
    teamPlanId: value.teamPlanId,
    stepKey: value.stepKey,
    taskId: value.taskId,
    attempt: value.attempt,
    revision: value.revision,
    kind,
    ...('dispatchId' in value && typeof value.dispatchId === 'string'
      ? { dispatchId: value.dispatchId }
      : {})
  }
}
