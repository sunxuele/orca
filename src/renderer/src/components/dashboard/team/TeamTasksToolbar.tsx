import { ChevronDown, Filter, Loader2, RefreshCw } from 'lucide-react'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { RepoIcon } from '../../../../../shared/repository/appearance/repo-icon'
import type { TeamDashboardPlan } from '../../../../../shared/orchestration/team-dashboard-plans'
import { FilterOptionCount } from '../board/FilterOptionCount'

export type TeamTaskStatusFilter = 'all' | TeamDashboardPlan['status']

export type TeamTaskProjectOption = {
  id: string
  label: string
  count: number
  repoIcon: RepoIcon | null
}

const STATUS_FILTERS: readonly TeamTaskStatusFilter[] = ['all', 'active', 'completed', 'cancelled']

type TeamTasksToolbarProps = {
  status: TeamTaskStatusFilter
  onStatusChange: (status: TeamTaskStatusFilter) => void
  projectId: string
  onProjectChange: (projectId: string) => void
  projects: readonly TeamTaskProjectOption[]
  shown: number
  total: number
  groupCount?: number
  loading: boolean
  onRefresh: () => void
  onProjectMenuOpenChange?: (open: boolean) => void
}

function isTeamTaskStatusFilter(value: string): value is TeamTaskStatusFilter {
  return value === 'all' || value === 'active' || value === 'completed' || value === 'cancelled'
}

function statusFilterLabel(status: TeamTaskStatusFilter, t: Translate): string {
  switch (status) {
    case 'all':
      return t('dashboardPopout.teamTasks.filters.allStatuses', 'All')
    case 'active':
      return t('dashboardPopout.teamTasks.status.active', 'In progress')
    case 'completed':
      return t('dashboardPopout.teamTasks.status.completed', 'Completed')
    case 'cancelled':
      return t('dashboardPopout.teamTasks.status.cancelled', 'Cancelled')
  }
}

export function TeamTasksToolbar({
  status,
  onStatusChange,
  projectId,
  onProjectChange,
  projects,
  shown,
  total,
  groupCount,
  loading,
  onRefresh,
  onProjectMenuOpenChange
}: TeamTasksToolbarProps): React.JSX.Element {
  const t = useTranslate()
  const selectedProject = projects.find((project) => project.id === projectId)
  const projectLabel =
    selectedProject?.label ?? t('dashboardPopout.teamTasks.filters.allProjects', 'All projects')

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <ToggleGroup
        type="single"
        value={status}
        onValueChange={(value) => {
          if (isTeamTaskStatusFilter(value)) {
            onStatusChange(value)
          }
        }}
        variant="segmented"
        size="xs"
        density="compact"
        aria-label={t('dashboardPopout.teamTasks.filters.statusLabel', 'Filter by status')}
      >
        {STATUS_FILTERS.map((filter) => (
          <ToggleGroupItem key={filter} value={filter}>
            {statusFilterLabel(filter, t)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <DropdownMenu onOpenChange={onProjectMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="xs" className="min-w-0">
            <Filter className="size-3" />
            <span className="max-w-40 truncate">{projectLabel}</span>
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64" sideOffset={6}>
          <DropdownMenuLabel>
            {t('dashboardPopout.teamTasks.filters.project', 'Project')}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup value={projectId} onValueChange={onProjectChange}>
            <DropdownMenuRadioItem value="all">
              <span className="truncate">
                {t('dashboardPopout.teamTasks.filters.allProjects', 'All projects')}
              </span>
              <FilterOptionCount count={total} />
            </DropdownMenuRadioItem>
            {projects.map((project) => (
              <DropdownMenuRadioItem key={project.id} value={project.id}>
                <RepoIconGlyph
                  repoIcon={project.repoIcon}
                  className="size-3.5 shrink-0"
                  iconClassName="size-3.5"
                />
                <span className="truncate">{project.label}</span>
                <FilterOptionCount count={project.count} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <span className="text-2xs tabular-nums text-muted-foreground">
        {t('dashboardPopout.teamTasks.filters.results', '{{shown}} of {{total}}', {
          shown,
          total
        })}
      </span>
      {groupCount !== undefined ? (
        <span className="text-2xs tabular-nums text-muted-foreground">
          {t('dashboardPopout.teamTasks.filters.coordinators', 'Coordinators: {{count}}', {
            count: groupCount
          })}
        </span>
      ) : null}

      <Button
        variant="outline"
        size="xs"
        onClick={onRefresh}
        disabled={loading}
        className="ml-auto"
      >
        {loading ? (
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
        ) : (
          <RefreshCw className="size-3" />
        )}
        {loading
          ? t('dashboardPopout.teamTasks.refreshing', 'Refreshing…')
          : t('dashboardPopout.teamTasks.refresh', 'Refresh')}
      </Button>
    </div>
  )
}
