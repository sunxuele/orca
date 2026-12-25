import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'

type TeamMember = RepoAgentTeam['coordinator']

function sameTeamMember(left: TeamMember, right: TeamMember): boolean {
  return (
    left.agent === right.agent &&
    left.responsibility === right.responsibility &&
    (left.model ?? null) === (right.model ?? null) &&
    (left.effort ?? null) === (right.effort ?? null)
  )
}

/** Exact frozen-team equality, including optional fields and worker order. */
export function sameRemapTeam(left: RepoAgentTeam, right: RepoAgentTeam): boolean {
  return (
    sameTeamMember(left.coordinator, right.coordinator) &&
    left.workers.length === right.workers.length &&
    left.workers.every((worker, index) => {
      const other = right.workers[index]!
      return (
        worker.id === other.id &&
        (worker.maxParallelSteps ?? null) === (other.maxParallelSteps ?? null) &&
        sameTeamMember(worker, other)
      )
    })
  )
}

/** Remap changes only model/effort; member identity, responsibility and concurrency stay untouched. */
export function preservesRemapTeamStructure(left: RepoAgentTeam, right: RepoAgentTeam): boolean {
  return (
    left.coordinator.agent === right.coordinator.agent &&
    left.coordinator.responsibility === right.coordinator.responsibility &&
    left.workers.length === right.workers.length &&
    left.workers.every((worker, index) => {
      const other = right.workers[index]!
      return (
        worker.id === other.id &&
        worker.agent === other.agent &&
        worker.responsibility === other.responsibility &&
        (worker.maxParallelSteps ?? null) === (other.maxParallelSteps ?? null)
      )
    })
  )
}
