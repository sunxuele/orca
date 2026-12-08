import { expect, it } from 'vitest'
import { resolveAgentMenuTeamLaunch } from './project-agent-team'
import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'
import type { AppState } from '@/store/types'

const team: RepoAgentTeam = {
  coordinator: { agent: 'claude', responsibility: 'review' },
  workers: [{ id: '11111111-1111-4111-8111-111111111111', agent: 'codex', responsibility: 'code' }]
}
const worktreeId = 'repo-1::/repo'
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this resolver reads only the repos, worktrees, folder rows and templates supplied here.
const state = {
  activeWorktreeId: worktreeId,
  repos: [{ id: 'repo-1', path: '/repo', executionHostId: 'local', agentTeam: team }],
  worktreesByRepo: {
    'repo-1': [{ id: worktreeId, repoId: 'repo-1', hostId: 'local' }]
  },
  folderWorkspaces: [],
  projectGroups: [],
  detectedWorktreesByRepo: {},
  settings: { agentTeamTemplates: [] }
} as unknown as AppState

it('freezes an explicitly selected ordinary chat to no team', () => {
  expect(
    resolveAgentMenuTeamLaunch({
      state,
      worktreeId,
      rowKind: 'chat',
      supportsTemplates: true,
      teamSelection: false
    })
  ).toEqual({ team: null, launchTeam: { mode: 'none' } })
})

it('still resolves an explicit team entry', () => {
  expect(
    resolveAgentMenuTeamLaunch({
      state,
      worktreeId,
      rowKind: 'chat',
      supportsTemplates: true,
      teamSelection: { mode: 'inherit' }
    })
  ).toEqual({ team, launchTeam: { mode: 'inherit' } })
})
