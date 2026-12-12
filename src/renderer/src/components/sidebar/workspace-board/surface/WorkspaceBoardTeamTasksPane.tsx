import type { RepoIcon } from '../../../../../../shared/repository/appearance/repo-icon'
import type { TeamDashboardRevealArgs } from '../../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTasksBoard } from '../../../dashboard/team/TeamTasksBoard'
import { useTeamDashboardPlans } from '../../../dashboard/team/use-team-dashboard-plans'
import type { TeamBoardWorkspaceInfo } from '../../../dashboard/team/team-task-grouping'

type WorkspaceBoardTeamTasksPaneProps = {
  workspaces: readonly TeamBoardWorkspaceInfo[]
  repoIconsByRepoId: Record<string, RepoIcon | null>
  query: string
  onClearQuery: () => void
  onOpenSession: (args: TeamDashboardRevealArgs) => void
  onProjectMenuOpenChange: (open: boolean) => void
}

/** Mounted only while the team view is active so the plan RPC and subscription stay dormant otherwise. */
export default function WorkspaceBoardTeamTasksPane({
  workspaces,
  repoIconsByRepoId,
  query,
  onClearQuery,
  onOpenSession,
  onProjectMenuOpenChange
}: WorkspaceBoardTeamTasksPaneProps): React.JSX.Element {
  const { plans, loading, error, refresh } = useTeamDashboardPlans()

  return (
    <TeamTasksBoard
      plans={plans}
      workspaces={workspaces}
      repoIconsByRepoId={repoIconsByRepoId}
      loading={loading}
      error={error}
      onRefresh={refresh}
      onOpenSession={onOpenSession}
      query={query}
      onClearQuery={onClearQuery}
      onProjectMenuOpenChange={onProjectMenuOpenChange}
    />
  )
}
