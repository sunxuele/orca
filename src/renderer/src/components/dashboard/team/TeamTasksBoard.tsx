import { useMemo, useState } from 'react'
import { CircleAlert, FilterX, ListTree, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  TeamDashboardPlan,
  TeamDashboardRevealArgs
} from '../../../../../shared/orchestration/team-dashboard-plans'
import type { RepoIcon } from '../../../../../shared/repository/appearance/repo-icon'
import { TeamCoordinatorGroupCard } from './TeamCoordinatorGroupCard'
import {
  filterTeamPlansByQuery,
  groupTeamPlansByCoordinator,
  type TeamBoardWorkspaceInfo
} from './team-task-grouping'
import {
  TeamTasksToolbar,
  type TeamTaskProjectOption,
  type TeamTaskStatusFilter
} from './TeamTasksToolbar'

type TeamTasksBoardProps = {
  plans: readonly TeamDashboardPlan[]
  workspaces?: readonly TeamBoardWorkspaceInfo[]
  repoIconsByRepoId?: Record<string, RepoIcon | null>
  loading: boolean
  error: boolean
  onRefresh: () => void
  runtimeSelector?: string
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
  query?: string
  /** Clears the externally owned search text, so the no-match state's clear action recovers fully. */
  onClearQuery?: () => void
  onProjectMenuOpenChange?: (open: boolean) => void
}

function projectIdForPlan(
  plan: TeamDashboardPlan,
  workspaceById: ReadonlyMap<string, TeamBoardWorkspaceInfo>
): string {
  return workspaceById.get(plan.workspaceId)?.repoId ?? plan.repoId
}

export function TeamTasksBoard({
  plans,
  workspaces,
  repoIconsByRepoId,
  loading,
  error,
  onRefresh,
  runtimeSelector,
  onOpenSession,
  query,
  onClearQuery,
  onProjectMenuOpenChange
}: TeamTasksBoardProps): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<TeamTaskStatusFilter>('all')
  const [projectId, setProjectId] = useState('all')
  const workspaceById = useMemo(
    () => new Map((workspaces ?? []).map((workspace) => [workspace.worktreeId, workspace])),
    [workspaces]
  )
  const projects = useMemo<TeamTaskProjectOption[]>(() => {
    const byId = new Map<string, TeamTaskProjectOption>()
    for (const plan of plans) {
      const workspace = workspaceById.get(plan.workspaceId)
      const id = projectIdForPlan(plan, workspaceById)
      const existing = byId.get(id)
      if (existing) {
        existing.count += 1
        continue
      }
      byId.set(id, {
        id,
        label: workspace?.repoName ?? plan.repoId,
        count: 1,
        repoIcon: workspace
          ? (repoIconsByRepoId?.[workspace.repoId] ?? null)
          : (repoIconsByRepoId?.[plan.repoId] ?? null)
      })
    }
    return [...byId.values()].sort((left, right) => left.label.localeCompare(right.label))
  }, [plans, repoIconsByRepoId, workspaceById])
  const effectiveProjectId =
    projectId === 'all' || projects.some((project) => project.id === projectId) ? projectId : 'all'
  const statusAndProjectPlans = useMemo(
    () =>
      plans.filter(
        (plan) =>
          (status === 'all' || plan.status === status) &&
          (effectiveProjectId === 'all' ||
            projectIdForPlan(plan, workspaceById) === effectiveProjectId)
      ),
    [effectiveProjectId, plans, status, workspaceById]
  )
  const filteredPlans = useMemo(
    () => filterTeamPlansByQuery(statusAndProjectPlans, query ?? '', workspaceById),
    [query, statusAndProjectPlans, workspaceById]
  )
  const groups = useMemo(
    () => groupTeamPlansByCoordinator(filteredPlans, workspaceById),
    [filteredPlans, workspaceById]
  )

  const clearFilters = (): void => {
    setStatus('all')
    setProjectId('all')
    onClearQuery?.()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TeamTasksToolbar
        status={status}
        onStatusChange={setStatus}
        projectId={effectiveProjectId}
        onProjectChange={setProjectId}
        projects={projects}
        shown={filteredPlans.length}
        total={plans.length}
        groupCount={groups.length}
        loading={loading}
        onRefresh={onRefresh}
        onProjectMenuOpenChange={onProjectMenuOpenChange}
      />
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3">
        {error ? (
          <TeamTasksState
            icon={<CircleAlert className="size-5" />}
            title={t('dashboardPopout.teamTasks.error.title', 'Could not load team tasks')}
            description={t(
              'dashboardPopout.teamTasks.error.description',
              'Check the runtime connection, then try again.'
            )}
            action={
              <Button variant="outline" size="sm" onClick={onRefresh}>
                {t('dashboardPopout.teamTasks.retry', 'Try again')}
              </Button>
            }
          />
        ) : loading && plans.length === 0 ? (
          <TeamTasksState
            icon={<Loader2 className="size-5 animate-spin motion-reduce:animate-none" />}
            title={t('dashboardPopout.teamTasks.loading', 'Loading team tasks…')}
          />
        ) : plans.length === 0 ? (
          <TeamTasksState
            icon={<ListTree className="size-5" />}
            title={t('dashboardPopout.teamTasks.empty.title', 'No team tasks yet')}
            description={t(
              'dashboardPopout.teamTasks.empty.description',
              'Project team plans appear here after a coordinator creates one.'
            )}
          />
        ) : filteredPlans.length === 0 ? (
          <TeamTasksState
            icon={<FilterX className="size-5" />}
            title={t(
              'dashboardPopout.teamTasks.noMatches.title',
              'No team tasks match these filters'
            )}
            action={
              <Button variant="outline" size="sm" onClick={clearFilters}>
                {t('dashboardPopout.teamTasks.filters.clear', 'Clear filters')}
              </Button>
            }
          />
        ) : (
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-3">
            {groups.map((group) => {
              const repoId = group.workspace?.repoId ?? group.repoId
              return (
                <TeamCoordinatorGroupCard
                  key={group.coordinatorSessionId}
                  group={group}
                  repoIcon={repoIconsByRepoId?.[repoId] ?? null}
                  workspaceById={workspaceById}
                  runtimeSelector={runtimeSelector}
                  onOpenSession={onOpenSession}
                />
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function TeamTasksState({
  icon,
  title,
  description,
  action
}: {
  icon: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 px-6 py-10 text-center">
      <div className="text-muted-foreground">{icon}</div>
      <h2 className="text-sm font-medium text-foreground">{title}</h2>
      {description ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
      {action}
    </div>
  )
}
