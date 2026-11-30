import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { continueAllUnreadWorkerMail } from '../../rpc/methods/orchestration/messaging/settled-worker-follow-through'
import { listDispatchesWithFollowUpMail } from '../db/dispatch-context/worker-follow-up-lineage'
import { OrchestrationDb } from '../db/orchestration-db'
import { createTeamPlan } from './team-plan-transitions'
import { writeTeamPlanInWorker } from './team-store-writes'

it.each(['completed', 'cancelled'] as const)(
  '保留未读邮件并停止自动续投，计划状态为 %s',
  (status) => {
    const db = new OrchestrationDb(':memory:')
    try {
      const sessionId = createOrcaSessionId(() => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
      const memberId = 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2'
      const plan = createTeamPlan(
        {
          operation: 'plan',
          requestId: '2578a9d6-7816-4503-bd5d-ab7619996d25',
          objective: '检查邮件恢复',
          steps: [
            {
              key: 'build',
              memberId,
              execution: 'fresh',
              objective: '验证功能',
              dependsOn: [],
              acceptance: ['通过']
            }
          ]
        },
        db,
        {
          address: 'term_coord',
          terminalHandle: 'term_coord',
          paneKey: null,
          orcaSessionId: sessionId,
          sessionId,
          workspaceId: 'repo-1::worktree'
        },
        {
          coordinator: { agent: 'codex', responsibility: '验收' },
          workers: [{ id: memberId, agent: 'codex', responsibility: '执行' }]
        }
      )
      const taskId = plan.steps[0]!.taskId
      const dispatch = db.createDispatchContext({
        taskId,
        assigneeHandle: 'term_worker',
        creator: { kind: 'system' },
        maxDepth: Number.MAX_SAFE_INTEGER
      })
      const mailbox = `dispatch:${dispatch.id}`
      db.insertMessage({
        from: 'term_coord',
        to: mailbox,
        subject: '验收反馈',
        body: '请查看验证结果',
        type: 'status',
        runId: plan.runId
      })
      const mark = db.db.prepare(
        "UPDATE dispatch_contexts SET status = 'completed', follow_up_mail_at = datetime('now') WHERE id = ?"
      )
      mark.run(dispatch.id)
      writeTeamPlanInWorker(db, plan, 'plan')
      expect(listDispatchesWithFollowUpMail(db)).toEqual([dispatch.id])

      plan.steps[0]!.status = 'accepted'
      plan.status = status
      writeTeamPlanInWorker(db, plan, status === 'completed' ? 'finalize' : 'cancel')
      expect(listDispatchesWithFollowUpMail(db)).toEqual([])

      mark.run(dispatch.id)
      const readMail = vi.spyOn(db, 'getUnreadMessages')
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 已结案时恢复入口只读取数据库，不调用运行时。
      continueAllUnreadWorkerMail({} as unknown as OrcaRuntimeService, db)
      expect(readMail).not.toHaveBeenCalled()
      expect(listDispatchesWithFollowUpMail(db)).toEqual([])
      expect(db.getUnreadMessages(mailbox, ['status']).map((item) => item.subject)).toEqual([
        '验收反馈'
      ])
    } finally {
      db.close()
    }
  }
)
