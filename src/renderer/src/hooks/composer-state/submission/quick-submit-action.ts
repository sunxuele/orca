/* eslint-disable max-lines -- Why: team launch routing and upstream quick-submit guards share one submission transaction. */
import {
  getRepoWorkspaceCreationTargetHint,
  type WorkspaceCreationTargetHint
} from '@/lib/workspace/creation/project-host-workspace-target'
import { canPinProjectHostSetup } from '@/lib/workspace/creation/project-host-workspace-target-legacy'
import { useCallback } from 'react'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import type { QuickSubmitOptions } from './quick-creation-request'
import { findPendingLinkedWorkItemCreationId } from '@/lib/workspace/creation/pending-worktree-creation'
import { useAppStore } from '@/store/index'
import { getWorkspaceSeedName } from '@/lib/workspace/creation/new-workspace'
import { settleComposerSubmit } from '@/lib/workspace/creation/composer-submit-cancellation'
import {
  formatWorkspaceCreateError,
  getWorkspaceCreateErrorToastMessage
} from '@/lib/workspace/creation/workspace-create-error-format'
import { toast } from 'sonner'
import {
  projectCoordinatorLaunchOptions,
  resolveAgentTeamLaunchForProject,
  worktreeAgentTeamSetting
} from '@/lib/project-agent-team'
import { resolveRemoteTeamLaunch } from '@/lib/agent-session/launch/remote-team-launch'
import { composeWorktreeId } from '../../../../../shared/worktree/id'
import type { AgentTeamTemplate } from '../../../../../shared/repository/agent-team-template'
import { scheduleComposerCreateHandoff } from '@/lib/workspace/creation/composer-create-handoff'
import { getComposerMemberBaseBranches } from '@/components/new-workspace/branch-selection/composer-member-base-branches-draft'

import type { ComposerModel } from '../composer-model'

type QuickSubmitActionInput = Pick<
  ComposerModel,
  | 'effectiveLinkedPR'
  | 'executeQuickCreation'
  | 'fallbackCreatureName'
  | 'isProjectGroupTarget'
  | 'isSubmissionCancelled'
  | 'linkedPR'
  | 'linkedWorkItem'
  | 'name'
  | 'onCreated'
  | 'parsedLinkedIssueNumber'
  | 'repoId'
  | 'requiresExplicitSetupChoice'
  | 'resolvePendingSmartGitHubSubmit'
  | 'selectedRepo'
  | 'selectedRepoTarget'
  | 'selectedRepoRequiresConnection'
  | 'selectedTargetNeedsVisibleHost'
  | 'selectedWorkspaceTarget'
  | 'revealSetupChoice'
  | 'setCreateError'
  | 'setCreating'
  | 'setupDecision'
  | 'showProjectRequiredError'
  | 'sourceIntentBlocksCreate'
  | 'sparseError'
  | 'submitFolderTarget'
  | 'taskSourceContext'
  | 'telemetrySource'
>

export function useQuickSubmitAction(input: QuickSubmitActionInput) {
  const {
    effectiveLinkedPR,
    executeQuickCreation,
    fallbackCreatureName,
    isProjectGroupTarget,
    isSubmissionCancelled,
    linkedPR,
    linkedWorkItem,
    name,
    onCreated,
    parsedLinkedIssueNumber,
    repoId,
    requiresExplicitSetupChoice,
    resolvePendingSmartGitHubSubmit,
    selectedRepo,
    selectedRepoTarget,
    selectedRepoRequiresConnection,
    selectedTargetNeedsVisibleHost,
    selectedWorkspaceTarget,
    revealSetupChoice,
    setCreateError,
    setCreating,
    setupDecision,
    showProjectRequiredError,
    sourceIntentBlocksCreate,
    sparseError,
    submitFolderTarget,
    taskSourceContext,
    telemetrySource
  } = input

  const submitQuick = useCallback(
    async (requestedAgent: TuiAgent | null, options?: QuickSubmitOptions): Promise<void> => {
      const teamSelection = options?.agentTeamSelection ?? { mode: 'inherit' as const }
      if (isProjectGroupTarget) {
        // A project group has no project team, so only an explicit template can start one.
        const folderTeam = options?.launchProjectTeam
          ? (resolveAgentTeamLaunchForProject(useAppStore.getState(), null, teamSelection)?.team ??
            null)
          : null
        if (options?.launchProjectTeam && !folderTeam) {
          return
        }
        await submitFolderTarget(requestedAgent, {
          ...options,
          ...(folderTeam
            ? { agentTeam: folderTeam, launchInputs: projectCoordinatorLaunchOptions(folderTeam) }
            : {})
        })
        return
      }

      const workspaceNameSeed = getWorkspaceSeedName({
        explicitName: name,
        prompt: '',
        linkedIssueNumber: parsedLinkedIssueNumber,
        linkedPR,
        fallbackName: fallbackCreatureName
      })

      if (!repoId || !selectedRepo) {
        showProjectRequiredError()
        return
      }
      const baseTeamLaunch = options?.launchProjectTeam
        ? resolveAgentTeamLaunchForProject(useAppStore.getState(), selectedRepo, teamSelection)
        : null
      const agentTeam = baseTeamLaunch?.team ?? null
      if (options?.launchProjectTeam && !agentTeam) {
        return
      }

      if (
        !workspaceNameSeed ||
        sourceIntentBlocksCreate ||
        selectedRepoRequiresConnection ||
        selectedTargetNeedsVisibleHost ||
        sparseError !== null
      ) {
        return
      }

      const workspaceRunContext: WorktreeCreationRequest['workspaceRunContext'] =
        selectedWorkspaceTarget.status === 'ready'
          ? {
              kind: 'workspace-run',
              projectId: selectedWorkspaceTarget.target.projectId,
              hostId: selectedWorkspaceTarget.target.hostId,
              projectHostSetupId: selectedWorkspaceTarget.target.projectHostSetupId,
              repoId: selectedWorkspaceTarget.target.repoId,
              path: selectedWorkspaceTarget.target.repo.path
            }
          : null

      const liveStore = useAppStore.getState()

      const pendingCreationId = findPendingLinkedWorkItemCreationId(
        liveStore.pendingWorktreeCreations,
        {
          repoId,
          ...(parsedLinkedIssueNumber != null ? { linkedIssue: parsedLinkedIssueNumber } : {}),
          ...(effectiveLinkedPR != null ? { linkedPR: effectiveLinkedPR } : {}),
          workspaceRunContext
        }
      )

      if (pendingCreationId) {
        liveStore.updatePendingWorktreeCreation(pendingCreationId, { loaderVisible: true })
        liveStore.setActivePendingWorktreeCreation(pendingCreationId)
        liveStore.setActiveView('terminal')
        liveStore.setSidebarOpen(true)
        onCreated?.()
        return
      }

      if (requiresExplicitSetupChoice && !setupDecision) {
        // The Run/Skip choice lives in Advanced; reveal it rather than refuse silently.
        revealSetupChoice()
        return
      }

      setCreateError(null)

      let launchTeam = agentTeam
      let launchTeamSelection = teamSelection
      let launchTeamTemplate: AgentTeamTemplate | undefined
      if (agentTeam && selectedRepoTarget?.kind === 'environment') {
        try {
          const mappedTeam = await resolveRemoteTeamLaunch({
            target: selectedRepoTarget,
            worktreeId: composeWorktreeId(selectedRepo.id, selectedRepo.path),
            team: agentTeam,
            selection: teamSelection,
            template: baseTeamLaunch?.template ?? null
          })
          if (isSubmissionCancelled()) {
            return
          }
          if (!mappedTeam) {
            return
          }
          launchTeam = mappedTeam.team
          launchTeamSelection = mappedTeam.selection
          launchTeamTemplate = mappedTeam.template
        } catch (error) {
          if (isSubmissionCancelled()) {
            return
          }
          const formattedError = formatWorkspaceCreateError(error)
          setCreateError(formattedError)
          toast.error(getWorkspaceCreateErrorToastMessage(formattedError))
          return
        }
      }
      const agentTeamSetting = options?.agentTeamSetting ?? worktreeAgentTeamSetting(teamSelection)
      const launchAgent = launchTeam?.coordinator.agent ?? requestedAgent
      const launchOptions = {
        ...options,
        ...(launchTeam
          ? {
              agentTeam: launchTeam,
              ...(launchTeamSelection !== options?.agentTeamSelection
                ? { agentTeamSelection: launchTeamSelection }
                : {}),
              ...(launchTeamTemplate ? { agentTeamTemplate: launchTeamTemplate } : {}),
              launchInputs: projectCoordinatorLaunchOptions(launchTeam)
            }
          : {}),
        ...(agentTeamSetting ? { agentTeamSetting } : {})
      }

      // Snapshot per-member base-branch overrides synchronously before scheduling the 1.5s handoff,
      // which can close & unmount the composer while resolvePendingSmartGitHubSubmit() is still in flight.
      const activeProjectId =
        workspaceRunContext?.projectId ??
        (selectedWorkspaceTarget.status === 'ready'
          ? selectedWorkspaceTarget.target.projectId
          : null) ??
        useAppStore.getState().projectHostSetups.find((entry) => entry.repoId === repoId)
          ?.projectId ??
        null
      const snapshottedMemberBaseBranches = getComposerMemberBaseBranches(activeProjectId)

      setCreating(true)
      const handoff = scheduleComposerCreateHandoff({
        stagingRequest: {
          repoId,
          workspaceRunContext,
          name: workspaceNameSeed,
          ...(parsedLinkedIssueNumber != null ? { linkedIssue: parsedLinkedIssueNumber } : {}),
          ...(effectiveLinkedPR != null ? { linkedPR: effectiveLinkedPR } : {}),
          setupDecision: setupDecision ?? 'inherit',
          agent: launchAgent,
          pendingFirstAgentMessageRename: false,
          note: '',
          startupPlan: null,
          quickPrompt: '',
          quickTelemetry: null
        },
        // Why: closing (even under "Create more") keeps a later dismiss from cancelling this submit.
        onHandOff: () => onCreated?.(),
        isCancelled: isSubmissionCancelled,
        reopenComposer: () => {
          const liveSetups = useAppStore.getState().projectHostSetups
          let reopenTarget: WorkspaceCreationTargetHint | undefined
          if (workspaceRunContext) {
            if (
              canPinProjectHostSetup(
                liveSetups,
                workspaceRunContext.projectHostSetupId,
                workspaceRunContext.hostId
              )
            ) {
              reopenTarget = {
                projectId: workspaceRunContext.projectId,
                hostId: workspaceRunContext.hostId,
                projectHostSetupId: workspaceRunContext.projectHostSetupId
              }
            }
          } else {
            const hint = getRepoWorkspaceCreationTargetHint(selectedRepo, liveSetups)
            if (liveSetups.length === 0 || hint.projectHostSetupId) {
              reopenTarget = hint
            }
          }
          useAppStore.getState().openModal('new-workspace-composer', {
            prefilledName: name,
            initialRepoId: repoId,
            ...(reopenTarget ? { initialWorkspaceTarget: reopenTarget } : {}),
            linkedWorkItem,
            taskSourceContext,
            telemetrySource
          })
        }
      })
      try {
        const smartGitHubSettlement = await settleComposerSubmit(
          resolvePendingSmartGitHubSubmit(),
          isSubmissionCancelled
        )
        if (smartGitHubSettlement.status === 'cancelled') {
          return
        }
        await executeQuickCreation(
          smartGitHubSettlement.value,
          launchAgent,
          workspaceNameSeed,
          workspaceRunContext,
          repoId,
          launchOptions,
          handoff,
          snapshottedMemberBaseBranches
        )
      } catch (error) {
        if (isSubmissionCancelled()) {
          return
        }
        const formattedError = formatWorkspaceCreateError(error)
        if (handoff.fail(getWorkspaceCreateErrorToastMessage(formattedError))) {
          return
        }
        setCreateError(formattedError)
        toast.error(getWorkspaceCreateErrorToastMessage(formattedError))
      } finally {
        handoff.dispose()
        setCreating(false)
      }
    },
    [
      effectiveLinkedPR,
      executeQuickCreation,
      fallbackCreatureName,
      isProjectGroupTarget,
      isSubmissionCancelled,
      linkedPR,
      linkedWorkItem,
      name,
      onCreated,
      parsedLinkedIssueNumber,
      repoId,
      requiresExplicitSetupChoice,
      resolvePendingSmartGitHubSubmit,
      selectedRepo,
      selectedRepoTarget,
      selectedRepoRequiresConnection,
      selectedTargetNeedsVisibleHost,
      selectedWorkspaceTarget,
      revealSetupChoice,
      setCreateError,
      setCreating,
      setupDecision,
      showProjectRequiredError,
      sourceIntentBlocksCreate,
      sparseError,
      submitFolderTarget,
      taskSourceContext,
      telemetrySource
    ]
  )

  return { submitQuick }
}
