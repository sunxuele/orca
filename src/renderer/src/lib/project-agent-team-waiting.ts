// What a coordinator chat waits on after its own turn ended: the team members whose workers run.
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import {
  sessionWorkerIsWorking,
  type OrchestrationSessionWorker
} from '../../../shared/orchestration-session-workers'
import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'

/** One label per member that still runs: the roster's own label, then any agent the roster lacks.
 *  Empty while the coordinator's turn runs, before its team is known, or when nothing works. */
export function waitingTeamMembers(args: {
  team: RepoAgentTeam | null
  workers: readonly OrchestrationSessionWorker[]
  coordinatorBusy: boolean
}): string[] {
  if (!args.team || args.coordinatorBusy) {
    return []
  }
  const agents = new Set(
    args.workers.flatMap((worker) =>
      sessionWorkerIsWorking(worker) && worker.agent ? [worker.agent] : []
    )
  )
  if (agents.size === 0) {
    return []
  }
  const members = [args.team.coordinator, ...args.team.workers]
  const labels = members
    .filter((member) => agents.has(member.agent))
    .map((member) => getAgentLabel(member.agent))
  const unlisted = [...agents].filter((agent) => !members.some((member) => member.agent === agent))
  return [...new Set([...labels, ...unlisted])]
}
