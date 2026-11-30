import { createHash } from 'node:crypto'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import { clearFollowUpMail } from '../../../../orchestration/db/dispatch-context/worker-follow-up-lineage'
import { teamPlanForTask } from '../../../../orchestration/team/team-store'
import { dispatchReportMailbox } from '../../../../orchestration/workers/reports/dispatch-report-mailbox'
import { escalateWorkerFailure } from '../../../../orchestration/workers/reports/worker-failure-escalation'

/** 已结案计划的旧邮件保留在收件箱，只清除自动续投标记。 */
export function clearClosedTeamMail(db: OrchestrationDb, dispatchId: string): boolean {
  const dispatch = db.getDispatchContextById(dispatchId)
  const status = dispatch && teamPlanForTask(db, dispatch.task_id)?.status
  if (status !== 'completed' && status !== 'cancelled') {
    return false
  }
  clearFollowUpMail(db, dispatchId)
  return true
}

/** Nothing is lost silently: the coordinator hears that its mail did not reach the worker, once per batch. */
export function noticeUnreadMailNotContinued(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatchId: string,
  reason: string
): void {
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!dispatch || clearClosedTeamMail(db, dispatchId)) {
    return
  }
  escalateWorkerFailure(
    db,
    dispatch,
    {
      id: `msg_followup_${createHash('sha256')
        .update(JSON.stringify([dispatchId, dispatch.follow_up_mail_at]))
        .digest('hex')
        .slice(0, 24)}`,
      from: `dispatch:${dispatchId}`,
      mailbox: () => dispatchReportMailbox(db, dispatch),
      describe: (task) => ({
        subject: 'Mail did not reach the finished worker',
        body: `Orca could not continue the worker of ${task} with the mail it had not read before reporting: ${reason}. The mail is kept for your next send to dispatch:${dispatchId}.`
      }),
      payload: { dispatchId, reason }
    },
    (handle, type) => runtime.notifyMessageArrived(handle, type)
  )
}
