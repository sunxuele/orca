import { isOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'
import { readTeamPlans } from '../../../../orchestration/team/team-store'
import type { OrcaRuntimeService } from '../../../../orca-runtime'

/** 按受检会话读取其协调的计划，包含尚未派发的步骤。 */
export function readSessionTasks(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  session: string
) {
  if (!isOrcaSessionId(session)) {
    return []
  }
  const db = runtime.getOrchestrationDb()
  const plans = readTeamPlans(db, session)
  return db
    .runsBoundToCoordinator({ orcaSessionId: session, paneKey: null, terminalHandle: null })
    .flatMap((run) => db.listTasks({ runId: run.id }))
    .map((task) => {
      const plan = plans.find((row) => row.steps.some((step) => step.taskId === task.id))
      const step = plan?.steps.find((row) => row.taskId === task.id)
      if (!plan || !step) {
        return task
      }
      return {
        ...task,
        status: plan.status === 'cancelled' ? 'cancelled' : step.status,
        deps: JSON.stringify(
          step.dependsOn.map((key) => plan.steps.find((row) => row.key === key)!.taskId)
        ),
        result: step.report ? JSON.stringify(step.report, null, 2) : task.result,
        team: {
          planId: plan.id,
          stepKey: step.key,
          revision: plan.revision,
          attempt: step.attempt,
          error: step.error
        }
      }
    })
}
