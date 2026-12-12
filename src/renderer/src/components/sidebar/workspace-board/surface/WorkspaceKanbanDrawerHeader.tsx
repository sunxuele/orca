import React from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { WorkspaceStatusDefinition } from '../../../../../../shared/worktree/types'
import SidebarFilter from '../../worktree-list/controls/SidebarFilter'
import WorkspaceBoardTeamTasksSearchField from '../search/WorkspaceBoardTeamTasksSearchField'
import WorkspaceKanbanSearchField from '../search/WorkspaceKanbanSearchField'
import WorkspaceKanbanSettingsMenu from './WorkspaceKanbanSettingsMenu'
import { isWorkspaceBoardView, type WorkspaceBoardView } from './workspace-board-view'
import { useTranslate } from '@/i18n/use-translate'

type WorkspaceKanbanDrawerHeaderProps = {
  activeView: WorkspaceBoardView
  onActiveViewChange: (view: WorkspaceBoardView) => void
  teamQuery: string
  onTeamQueryChange: (query: string) => void
  onClearTeamQuery: () => void
  selectedCount: number
  query: string
  isFiltering: boolean
  isTooLarge: boolean
  matchCount: number
  totalCount: number
  onQueryChange: (query: string) => void
  onClearQuery: () => void
  workspaceStatuses: readonly WorkspaceStatusDefinition[]
  syncTaskStatusFromWorkspaceBoard: boolean
  onSyncTaskStatusFromWorkspaceBoardChange: (enabled: boolean) => void
  onRenameStatus: (statusId: string, label: string) => void
  onChangeStatusColor: (statusId: string, color: string) => void
  onChangeStatusIcon: (statusId: string, icon: string) => void
  onMoveStatus: (statusId: string, direction: -1 | 1) => void
  onRemoveStatus: (statusId: string) => void
  onAddStatus: () => void
  onFilterMenuOpenChange: (open: boolean) => void
  onClose: () => void
}

export default function WorkspaceKanbanDrawerHeader({
  activeView,
  onActiveViewChange,
  teamQuery,
  onTeamQueryChange,
  onClearTeamQuery,
  selectedCount,
  query,
  isFiltering,
  isTooLarge,
  matchCount,
  totalCount,
  onQueryChange,
  onClearQuery,
  workspaceStatuses,
  syncTaskStatusFromWorkspaceBoard,
  onSyncTaskStatusFromWorkspaceBoardChange,
  onRenameStatus,
  onChangeStatusColor,
  onChangeStatusIcon,
  onMoveStatus,
  onRemoveStatus,
  onAddStatus,
  onFilterMenuOpenChange,
  onClose
}: WorkspaceKanbanDrawerHeaderProps): React.JSX.Element {
  const t = useTranslate()
  const showingTeamTasks = activeView === 'teamTasks'

  return (
    <>
      <SheetHeader className="border-b border-worktree-sidebar-border px-4 py-3 pr-32">
        {/* SheetTitle renders the aria-labelledby h2; the input must be its sibling for valid markup. */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SheetTitle className="flex shrink-0 items-center gap-2 text-sm">
            <span>
              {t(
                'auto.components.sidebar.WorkspaceKanbanDrawerHeader.c6a77ab0f4',
                'Workspace board'
              )}
            </span>
            {!showingTeamTasks && selectedCount > 1 ? (
              <span className="rounded-full bg-worktree-sidebar-accent px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {t(
                  'auto.components.sidebar.WorkspaceKanbanDrawerHeader.selectedCount',
                  '{{count}} selected',
                  { count: selectedCount, defaultValue_one: '{{count}} selected' }
                )}
              </span>
            ) : null}
          </SheetTitle>
          <ToggleGroup
            type="single"
            value={activeView}
            onValueChange={(value) => {
              if (isWorkspaceBoardView(value)) {
                onActiveViewChange(value)
              }
            }}
            variant="segmented"
            size="xs"
            density="compact"
            className="shrink-0"
            aria-label={t('workspaceBoard.views.label', 'Workspace board view')}
          >
            <ToggleGroupItem value="workspaces">
              {t('workspaceBoard.views.workspaces', 'Workspaces')}
            </ToggleGroupItem>
            <ToggleGroupItem value="teamTasks">
              {t('workspaceBoard.views.teamTasks', 'Team tasks')}
            </ToggleGroupItem>
          </ToggleGroup>
          {showingTeamTasks ? (
            <WorkspaceBoardTeamTasksSearchField
              query={teamQuery}
              onQueryChange={onTeamQueryChange}
              onClear={onClearTeamQuery}
              onClose={onClose}
            />
          ) : (
            <WorkspaceKanbanSearchField
              query={query}
              isFiltering={isFiltering}
              isTooLarge={isTooLarge}
              matchCount={matchCount}
              totalCount={totalCount}
              onQueryChange={onQueryChange}
              onClear={onClearQuery}
              onClose={onClose}
            />
          )}
        </div>
        <SheetDescription className="sr-only">
          {t(
            'auto.components.sidebar.WorkspaceKanbanDrawerHeader.e1a34450fc',
            'Organize workspaces by status and open workspace cards.'
          )}
        </SheetDescription>
      </SheetHeader>

      <div className="absolute right-3 top-2.5 flex items-center gap-1">
        {!showingTeamTasks ? (
          <>
            <SidebarFilter
              preserveWorkspaceBoardOpen
              tooltipSide="top"
              contentSide="bottom"
              onMenuOpenChange={onFilterMenuOpenChange}
            />
            <WorkspaceKanbanSettingsMenu
              workspaceStatuses={workspaceStatuses}
              syncTaskStatusFromWorkspaceBoard={syncTaskStatusFromWorkspaceBoard}
              onSyncTaskStatusFromWorkspaceBoardChange={onSyncTaskStatusFromWorkspaceBoardChange}
              onRenameStatus={onRenameStatus}
              onChangeStatusColor={onChangeStatusColor}
              onChangeStatusIcon={onChangeStatusIcon}
              onMoveStatus={onMoveStatus}
              onRemoveStatus={onRemoveStatus}
              onAddStatus={onAddStatus}
            />
          </>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('auto.components.sidebar.WorkspaceKanbanDrawerHeader.f369f5c5a3', 'Close')}
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </>
  )
}
