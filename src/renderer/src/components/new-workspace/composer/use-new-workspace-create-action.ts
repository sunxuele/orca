import { useCallback } from 'react'
import type { ComposerModalData } from './composer-modal-data'
import { showWorkspaceCreateRecovery } from './workspace-create-recovery-toast'
import { quickWorkspacePickerInputs } from '@/lib/workspace/creation/quick-workspace-agent-selection'
import type { ComposerCardSourceProps } from '@/hooks/composer-state/card-projection/composer-card-contract'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentLaunchChoice } from '@/lib/agent-session/launch/routing/agent-menu-selection'
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'
import type {
  AgentTeamSelection,
  WorktreeAgentTeamSetting
} from '../../../../../shared/repository/agent-team-template'
import type { QuickSubmitOptions } from '@/hooks/composer-state/submission/quick-creation-request'

type RecoveryPick = Omit<NonNullable<ComposerModalData['recovery']>, 'note'>
/** Create handler for the primary button and shortcut; a resolved team launches its coordinator. */
export function useNewWorkspaceCreateAction(input: {
  submitQuick: (agent: TuiAgent | null, options?: QuickSubmitOptions) => Promise<void>
  quickAgent: TuiAgent | null
  quickAgentPick: RecoveryPick
  pickerDraft: AgentPickerDraft | undefined
  pickerEntry: AgentPickerEntry | undefined
  launchChoice: AgentLaunchChoice | undefined
  launchExecutionHostId: ExecutionHostId | undefined
  launchTeam: boolean
  team: RepoAgentTeam | null
  teamSelection: AgentTeamSelection
  teamSelectionForSubmit: WorktreeAgentTeamSetting | undefined
  teamCoordinatorSelection: { ready: boolean; choice?: AgentLaunchChoice } | null
  createDisabled: boolean
  isSubmissionCancelled: () => boolean
  modalData: ComposerModalData
  cardProps: ComposerCardSourceProps
}): () => Promise<void> {
  const {
    submitQuick,
    quickAgent,
    quickAgentPick,
    pickerDraft,
    pickerEntry,
    launchChoice,
    launchExecutionHostId,
    launchTeam,
    team,
    teamSelection,
    teamSelectionForSubmit,
    teamCoordinatorSelection,
    createDisabled,
    isSubmissionCancelled,
    modalData,
    cardProps
  } = input
  return useCallback(async (): Promise<void> => {
    if (createDisabled) {
      return
    }
    const agent = launchTeam ? (team?.coordinator.agent ?? null) : quickAgent
    await submitQuick(agent ?? null, {
      // Blank Terminal is the setup-only create: no agent, and no extra shell beside setup.
      setupOnly: agent === null,
      ...(launchTeam ? { launchProjectTeam: true as const } : {}),
      ...(teamSelectionForSubmit ? { agentTeamSetting: teamSelectionForSubmit } : {}),
      ...(launchTeam ? { agentTeamSelection: teamSelection } : {}),
      launchChoice: launchTeam ? teamCoordinatorSelection?.choice : launchChoice,
      onLegacyPreparationFailure: (error) => {
        if (isSubmissionCancelled()) {
          return
        }
        const snapshot = {
          ...modalData,
          prefilledName: cardProps.name,
          initialRepoId: cardProps.repoId,
          initialBaseBranch: cardProps.baseBranch,
          initialWorkspaceTarget:
            cardProps.selectedProjectId && cardProps.selectedRepoExecutionHostId
              ? {
                  projectId: cardProps.selectedProjectId,
                  hostId: cardProps.selectedRepoExecutionHostId,
                  projectHostSetupId: cardProps.selectedProjectHostSetupId ?? null
                }
              : modalData.initialWorkspaceTarget,
          linkedWorkItem: cardProps.linkedWorkItem,
          recovery: { ...quickAgentPick, agent: quickAgent, note: cardProps.note }
        }
        showWorkspaceCreateRecovery(error, snapshot, isSubmissionCancelled)
      },
      ...(!launchTeam
        ? quickWorkspacePickerInputs(pickerDraft, pickerEntry, launchExecutionHostId)
        : {})
    })
  }, [
    submitQuick,
    quickAgent,
    quickAgentPick,
    pickerDraft,
    pickerEntry,
    launchChoice,
    launchExecutionHostId,
    launchTeam,
    team,
    teamSelection,
    teamSelectionForSubmit,
    teamCoordinatorSelection,
    createDisabled,
    isSubmissionCancelled,
    modalData,
    cardProps
  ])
}
