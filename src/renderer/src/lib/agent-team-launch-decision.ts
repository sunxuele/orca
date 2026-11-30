import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'
import type { AgentTeamSelection } from '../../../shared/repository/agent-team-template'

/** A template the user just picked must refuse when it vanished; every default resolves to an ordinary chat. */
export function decideAgentTeamLaunch(input: {
  explicitChoice: boolean
  selection: AgentTeamSelection | null
  team: RepoAgentTeam | null
}): { kind: 'refuse' } | { kind: 'launch'; teamSelection: AgentTeamSelection | null } {
  const { explicitChoice, selection, team } = input
  if (explicitChoice && selection?.mode === 'template' && !team) {
    return { kind: 'refuse' }
  }
  if (team && selection) {
    return { kind: 'launch', teamSelection: selection }
  }
  // A default that resolves no team still launches an ordinary chat, frozen to no team.
  return { kind: 'launch', teamSelection: selection ? { mode: 'none' } : null }
}
