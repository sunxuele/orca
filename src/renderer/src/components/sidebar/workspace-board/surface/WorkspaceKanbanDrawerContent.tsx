import React, { useCallback, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { selectWorkspaceListOpen } from '@/components/app-rail/app-rail-layout'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useRepoMap } from '@/store/repos/use-repository-catalog'
import { useWorkspaceStatusDocumentDrop } from '../../worktree-list/drag/use-workspace-status-drop'
import { useWorkspaceKanbanAreaSelection } from '../selection/use-workspace-kanban-area-selection'
import { useWorkspaceKanbanCardPointerDrag } from '../drag/use-workspace-kanban-card-pointer-drag'
import { useWorkspaceKanbanColumnResize } from '../viewport/use-workspace-kanban-column-resize'
import { useWorkspaceKanbanCreateWorktree } from './use-workspace-kanban-create-worktree'
import { useWorkspaceKanbanSelection } from '../selection/use-workspace-kanban-selection'
import { useWorkspaceKanbanShiftWheelScroll } from '../viewport/use-workspace-kanban-shift-wheel-scroll'
import { useWorkspaceKanbanOutsideDismiss } from './use-workspace-kanban-outside-dismiss'
import { useWorkspaceBoardTaskStatusSync } from '../projection/use-workspace-board-task-status-sync'
import { useWorkspaceKanbanStatusActions } from './use-workspace-kanban-status-actions'
import { useWorkspaceKanbanWorktreeActions } from './use-workspace-kanban-worktree-actions'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { useContextualTour } from '@/components/contextual-tours/use-contextual-tour'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import WorkspaceKanbanDrawerView from './WorkspaceKanbanDrawerView'
import { useWorkspaceKanbanBoardProjection } from '../projection/use-workspace-kanban-board-projection'
import { useWorkspaceKanbanNativeDrag } from '../drag/use-workspace-kanban-native-drag'
import { useWorkspaceKanbanRenderLifecycle } from './use-workspace-kanban-render-lifecycle'
import { buildWorktreeManualOrderCatalog } from '../../worktree-list/drag/worktree-manual-order-catalog'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { getFolderWorkspaceWorktree } from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { RepoIcon } from '../../../../../../shared/repository/appearance/repo-icon'
import type { TeamDashboardRevealArgs } from '../../../../../../shared/orchestration/team-dashboard-plans'
import type { TeamBoardWorkspaceInfo } from '../../../dashboard/team/team-task-grouping'
import { revealTeamSession } from '../../../dashboard/navigation/reveal-team-session'
import WorkspaceBoardTeamTasksPane from './WorkspaceBoardTeamTasksPane'
import type { WorkspaceBoardView } from './workspace-board-view'
import {
  useAllOfferedWorkspaceStatuses,
  useWorkspaceBoardStatuses
} from '../../workspace-status/presentation/use-workspace-board-statuses'
import type { WorkspaceKanbanDrawerProps } from './WorkspaceKanbanDrawer'

export default function WorkspaceKanbanDrawerContent({
  leftSidebarStyle,
  open,
  statusBarVisible,
  dragPreview,
  preserveOpenForMenu,
  onOpenChange,
  onMenuOpenChange
}: WorkspaceKanbanDrawerProps): React.JSX.Element {
  const allWorktrees = useAllWorktrees()
  const folderWorkspaces = useAppStore((s) => selectFolderWorkspaces(s))
  const repoMap = useRepoMap()
  const projectGroups = useAppStore((s) => s.projectGroups)
  const [activeView, setActiveView] = useState<WorkspaceBoardView>('workspaces')
  const [teamQuery, setTeamQuery] = useState('')
  const clearTeamQuery = useCallback(() => setTeamQuery(''), [])
  const teamWorkspaces = useMemo<TeamBoardWorkspaceInfo[]>(() => {
    const projectGroupNameById = new Map(projectGroups.map((group) => [group.id, group.name]))
    const worktreeEntries = allWorktrees.map((worktree) => ({
      worktreeId: worktree.id,
      repoId: worktree.repoId,
      repoName: repoMap.get(worktree.repoId)?.displayName ?? worktree.repoId,
      worktreeName: worktree.displayName
    }))
    // Folder workspaces are not in allWorktrees, so the team board needs their synthetic rows too.
    const folderEntries = (folderWorkspaces ?? []).map((folderWorkspace) => {
      const worktree = getFolderWorkspaceWorktree(folderWorkspace)
      return {
        worktreeId: worktree.id,
        repoId: worktree.repoId,
        repoName: projectGroupNameById.get(folderWorkspace.projectGroupId) ?? folderWorkspace.name,
        worktreeName: worktree.displayName
      }
    })
    return [...worktreeEntries, ...folderEntries]
  }, [allWorktrees, folderWorkspaces, projectGroups, repoMap])
  const repoIconsByRepoId = useMemo(() => {
    const icons: Record<string, RepoIcon | null> = {}
    for (const [repoId, repo] of repoMap) {
      icons[repoId] = repo.repoIcon ?? null
    }
    return icons
  }, [repoMap])
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorkspaceExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const updateWorktreeMeta = useAppStore((s) => s.updateWorktreeMeta)
  const updateWorktreesMeta = useAppStore((s) => s.updateWorktreesMeta)
  const localWorkspaceStatuses = useAppStore((s) => s.workspaceStatuses)
  const boardStatuses = useWorkspaceBoardStatuses()
  const offeredStatuses = useAllOfferedWorkspaceStatuses()
  const setWorkspaceStatuses = useAppStore((s) => s.setWorkspaceStatuses)
  const syncTaskStatusFromWorkspaceBoard = useAppStore((s) => s.syncTaskStatusFromWorkspaceBoard)
  const setSyncTaskStatusFromWorkspaceBoard = useAppStore(
    (s) => s.setSyncTaskStatusFromWorkspaceBoard
  )
  const workspaceBoardColumnWidth = useAppStore((s) => s.workspaceBoardColumnWidth)
  const setWorkspaceBoardColumnWidth = useAppStore((s) => s.setWorkspaceBoardColumnWidth)
  const sortBy = useAppStore((s) => s.sortBy)
  const sidebarOpen = useAppStore(selectWorkspaceListOpen)
  const sidebarWidth = useAppStore((s) => s.sidebarWidth)
  const boardRef = useRef<HTMLDivElement>(null)
  const laneScrollerRef = useRef<HTMLDivElement>(null)
  const areaSelectionOverlayRef = useRef<HTMLDivElement>(null)
  const { createWorktreeForStatus } = useWorkspaceKanbanCreateWorktree()
  const manualOrderCatalog = useMemo(
    () => buildWorktreeManualOrderCatalog({ worktrees: allWorktrees, folderWorkspaces }),
    [allWorktrees, folderWorkspaces]
  )
  const {
    activeWorktreeIdentity,
    boardDragGroups,
    boardWorktrees,
    laneFullWorktreeIds,
    laneViews,
    renderedBoardWorktrees,
    search: { query, setQuery, clearQuery, matchingWorktreeIds, hasQuery, isQueryTooLarge },
    worktreeById,
    worktreeByKey,
    worktreesByStatus
  } = useWorkspaceKanbanBoardProjection({
    activeWorktreeId,
    activeWorkspaceExecutionHostId,
    allWorktrees,
    open,
    repoMap,
    sortBy,
    workspaceStatuses: boardStatuses
  })
  const {
    selectedWorktreeIds,
    selectedWorktrees,
    selectionAnchorId,
    updateSelectionForGesture,
    updateSelectionForArea,
    clearSelection,
    selectForContextMenu
  } = useWorkspaceKanbanSelection(open, boardWorktrees, renderedBoardWorktrees)
  const { handleAreaSelectionPointerDown } = useWorkspaceKanbanAreaSelection({
    open,
    boardRef,
    overlayRef: areaSelectionOverlayRef,
    selectedWorktreeIds,
    selectionAnchorId,
    updateSelectionForArea
  })
  const { columnWidth, isResizingColumn, onColumnResizeStart, onColumnResizeKeyDown } =
    useWorkspaceKanbanColumnResize(workspaceBoardColumnWidth, setWorkspaceBoardColumnWidth)
  const maybeSyncWorkspaceBoardTaskStatuses = useWorkspaceBoardTaskStatusSync({
    enabled: syncTaskStatusFromWorkspaceBoard,
    worktreesByKey: worktreeByKey,
    workspaceStatuses: offeredStatuses
  })
  const {
    dropPointerDraggedWorktreesInStatus,
    dropWorktreesAtEndOfStatus,
    moveWorktreeToStatus,
    moveWorktreesToStatus,
    pinWorktree,
    pinWorktrees,
    shouldWriteDropManualOrder
  } = useWorkspaceKanbanWorktreeActions({
    boardDragGroups,
    laneFullWorktreeIds,
    laneViews,
    maybeSyncTaskStatuses: maybeSyncWorkspaceBoardTaskStatuses,
    sortBy,
    updateWorktreeMeta,
    updateWorktreesMeta,
    workspaceStatuses: boardStatuses,
    worktreeById,
    worktreeByKey,
    manualOrderCatalog,
    worktreesByStatus
  })
  // Drag/context actions must exclude hidden selected cards while selection anchoring still retains the full set.
  const renderedSelectedWorktrees = useMemo(
    () =>
      matchingWorktreeIds
        ? selectedWorktrees.filter((worktree) =>
            matchingWorktreeIds.has(getWorktreeHostIdentity(worktree))
          )
        : selectedWorktrees,
    [matchingWorktreeIds, selectedWorktrees]
  )
  // Narrow the context-menu payload because its selection callback closes over unfiltered cards.
  const selectRenderedForContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>, worktree: Worktree): readonly Worktree[] => {
      const selection = selectForContextMenu(event, worktree)
      return matchingWorktreeIds
        ? selection.filter((item) => matchingWorktreeIds.has(getWorktreeHostIdentity(item)))
        : selection
    },
    [matchingWorktreeIds, selectForContextMenu]
  )
  const {
    dragOverStatus,
    handleDragFinish,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handlePinDragLeave,
    handlePinDragOver,
    pinDragOver,
    setDragOverStatus,
    setPinDragOver
  } = useWorkspaceKanbanNativeDrag(dropWorktreesAtEndOfStatus)
  const { isPointerDragActiveRef, onCardPointerDownCapture } = useWorkspaceKanbanCardPointerDrag({
    open,
    boardRef,
    selectedWorktreeIds,
    selectedWorktrees: renderedSelectedWorktrees,
    onDropWorktreesInStatus: dropPointerDraggedWorktreesInStatus,
    onPinWorktrees: pinWorktrees,
    onDragTargetChange: setDragOverStatus,
    onShouldShowDropIndicator: shouldWriteDropManualOrder,
    onPinDragTargetChange: setPinDragOver
  })
  const handleWorktreeActivate = useCallback(() => {
    onOpenChange(false)
  }, [onOpenChange])
  const handleHeaderClose = useCallback(() => {
    // Only the board’s own close paths bypass its explicit drag/outside-dismiss rules.
    onOpenChange(false)
  }, [onOpenChange])
  const handleOpenTeamSession = useCallback(
    (args: TeamDashboardRevealArgs) => {
      // Stay open when the session is gone so the card is not dismissed without a destination.
      if (revealTeamSession(args)) {
        onOpenChange(false)
      }
    },
    [onOpenChange]
  )
  const {
    handleRenameStatus,
    handleChangeStatusColor,
    handleChangeStatusIcon,
    handleMoveStatus,
    handleAddStatus,
    handleRemoveStatus
  } = useWorkspaceKanbanStatusActions({
    allWorktrees,
    workspaceStatuses: localWorkspaceStatuses,
    boardStatuses,
    setWorkspaceStatuses,
    updateWorktreeMeta
  })

  useWorkspaceStatusDocumentDrop(
    boardRef,
    moveWorktreeToStatus,
    pinWorktree,
    handleDragFinish,
    open,
    {
      onMoveWorktreesToStatus: dropWorktreesAtEndOfStatus,
      onPinWorktrees: pinWorktrees
    }
  )

  const renderCards = useWorkspaceKanbanRenderLifecycle({
    boardRef,
    clearSelection,
    open,
    selectedCount: selectedWorktreeIds.size
  })

  useWorkspaceKanbanShiftWheelScroll(boardRef, laneScrollerRef, open, isPointerDragActiveRef)
  useWorkspaceKanbanOutsideDismiss({ open, boardRef, preserveOpenForMenu, onOpenChange })
  useContextualTour('workspace-board', open && !dragPreview, 'workspace_board_visible')

  return (
    <WorkspaceKanbanDrawerView
      activeView={activeView}
      areaSelectionOverlayRef={areaSelectionOverlayRef}
      boardRef={boardRef}
      dragPreview={dragPreview}
      leftSidebarStyle={leftSidebarStyle}
      onAreaSelectionPointerDown={handleAreaSelectionPointerDown}
      onCardPointerDownCapture={onCardPointerDownCapture}
      onOpenChange={onOpenChange}
      onPinDragLeave={handlePinDragLeave}
      onPinDragOver={handlePinDragOver}
      open={open}
      pinDragOver={pinDragOver}
      preserveOpenForMenu={preserveOpenForMenu}
      sidebarOpen={sidebarOpen}
      sidebarWidth={sidebarWidth}
      statusBarVisible={statusBarVisible}
      teamTasksPane={
        activeView === 'teamTasks' ? (
          <WorkspaceBoardTeamTasksPane
            workspaces={teamWorkspaces}
            repoIconsByRepoId={repoIconsByRepoId}
            query={teamQuery}
            onClearQuery={clearTeamQuery}
            onOpenSession={handleOpenTeamSession}
            onProjectMenuOpenChange={onMenuOpenChange}
          />
        ) : null
      }
      headerProps={{
        activeView,
        onActiveViewChange: setActiveView,
        teamQuery,
        onTeamQueryChange: setTeamQuery,
        onClearTeamQuery: clearTeamQuery,
        selectedCount: renderedSelectedWorktrees.length,
        query,
        isFiltering: hasQuery,
        isTooLarge: isQueryTooLarge,
        matchCount: matchingWorktreeIds?.size ?? boardWorktrees.length,
        totalCount: boardWorktrees.length,
        onQueryChange: setQuery,
        onClearQuery: clearQuery,
        workspaceStatuses: localWorkspaceStatuses,
        syncTaskStatusFromWorkspaceBoard,
        onSyncTaskStatusFromWorkspaceBoardChange: setSyncTaskStatusFromWorkspaceBoard,
        onRenameStatus: handleRenameStatus,
        onChangeStatusColor: handleChangeStatusColor,
        onChangeStatusIcon: handleChangeStatusIcon,
        onMoveStatus: handleMoveStatus,
        onRemoveStatus: handleRemoveStatus,
        onAddStatus: handleAddStatus,
        onFilterMenuOpenChange: onMenuOpenChange,
        onClose: handleHeaderClose
      }}
      laneGridProps={{
        laneScrollerRef,
        statuses: boardStatuses,
        laneViews,
        laneFullWorktreeIds,
        hasQuery,
        repoMap,
        activeWorktreeIdentity,
        columnWidth,
        isResizingColumn,
        dragOverStatus,
        renderCards,
        selectedWorktreeIds,
        selectedWorktrees: renderedSelectedWorktrees,
        onDragOver: handleDragOver,
        onDragLeave: handleDragLeave,
        onDrop: handleDrop,
        onActivate: handleWorktreeActivate,
        onSelectionGesture: updateSelectionForGesture,
        onContextMenuSelect: selectRenderedForContextMenu,
        onAssignWorkspaceStatus: moveWorktreesToStatus,
        onCreateWorktree: createWorktreeForStatus,
        onColumnResizeStart,
        onColumnResizeKeyDown
      }}
    />
  )
}
