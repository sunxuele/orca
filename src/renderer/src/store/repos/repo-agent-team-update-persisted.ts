import type { Repo } from '../../../../shared/repository/repo-types'

/** Old hosts drop agent-team fields; refuse their response instead of showing a silent no-op. */
export function repoAgentTeamUpdatePersisted(
  updatedRepo: Repo | undefined,
  updates: Pick<Repo, 'agentTeam' | 'defaultAgentTeamTemplateId'>
): boolean {
  if (updates.agentTeam === undefined && updates.defaultAgentTeamTemplateId === undefined) {
    return true
  }
  if (!updatedRepo) {
    return false
  }
  if (
    updates.agentTeam !== undefined &&
    JSON.stringify(updatedRepo.agentTeam ?? null) !== JSON.stringify(updates.agentTeam)
  ) {
    return false
  }
  return (
    updates.defaultAgentTeamTemplateId === undefined ||
    updatedRepo.defaultAgentTeamTemplateId === updates.defaultAgentTeamTemplateId
  )
}
