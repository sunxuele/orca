import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  rememberRemoteTeamModelSelections,
  resolveRemoteTeamModels
} from '@/lib/remote-team-models'
import {
  buildRemoteTeamSessionRemapParams,
  teamHasModelBearingMember,
  type RemoteTeamSessionBinding
} from '@/lib/remote-team-session-remap'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { TeamSessionRemapResult } from '../../../../shared/rpc-contract/orchestration/team-params'

export function ProjectAgentTeamRematch({
  sessionId,
  target,
  binding,
  onRemapped
}: {
  sessionId: string
  target: RuntimeClientTarget
  binding: RemoteTeamSessionBinding | null
  onRemapped: (result: TeamSessionRemapResult) => void
}) {
  const t = useTranslate()
  const [rematching, setRematching] = useState(false)
  const [rematchError, setRematchError] = useState<string | null>(null)
  const [rematchNotice, setRematchNotice] = useState<'applied' | 'unchanged' | null>(null)
  const environmentTarget = target.kind === 'environment' ? target : null
  const canRematch =
    environmentTarget !== null && binding !== null && teamHasModelBearingMember(binding.team)
  if (!canRematch) {
    return null
  }
  async function rematch() {
    const currentBinding = binding
    if (!environmentTarget || !currentBinding || rematching) {
      return
    }
    setRematching(true)
    setRematchError(null)
    setRematchNotice(null)
    try {
      const resolvedTeam = await resolveRemoteTeamModels({
        target: environmentTarget,
        worktreeId: currentBinding.workspaceId,
        team: currentBinding.team,
        force: true
      })
      if (resolvedTeam === null) {
        return
      }
      const requestId = createBrowserUuid()
      const result = await callRuntimeRpc<TeamSessionRemapResult>(
        environmentTarget,
        'orchestration.teamSessionRemap',
        buildRemoteTeamSessionRemapParams({
          sessionId,
          binding: currentBinding,
          resolvedTeam,
          requestId
        }),
        { orchestrationRequestId: requestId }
      )
      rememberRemoteTeamModelSelections({
        target: environmentTarget,
        team: currentBinding.team,
        resolvedTeam
      })
      onRemapped(result)
      setRematchNotice(result.changed ? 'applied' : 'unchanged')
    } catch (error) {
      setRematchError(error instanceof Error ? error.message : String(error))
    } finally {
      setRematching(false)
    }
  }
  return (
    <div className="space-y-1 border-b pb-2">
      <Button size="sm" variant="outline" disabled={rematching} onClick={() => void rematch()}>
        {rematching
          ? t('project.agentTeam.rematchPending', 'Rematching…')
          : t('project.agentTeam.rematch', 'Rematch models')}
      </Button>
      <p className="text-xs text-muted-foreground">
        {t(
          'project.agentTeam.rematchDescription',
          'Choose models on the execution host for this team. Running work continues; failed steps are not rerun automatically. Review the plan and use Rerun step to retry them.'
        )}
      </p>
      {rematchError && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'project.agentTeam.rematchFailed',
            'Could not rematch the team. The team may have changed; check its current models before retrying.'
          )}
          {rematchError ? ` ${rematchError}` : ''}
        </p>
      )}
      {rematchNotice === 'applied' && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('project.agentTeam.rematchApplied', 'Models updated for future turns and dispatches.')}
        </p>
      )}
      {rematchNotice === 'unchanged' && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('project.agentTeam.rematchNoChange', 'No changes: those models are already selected.')}
        </p>
      )}
    </div>
  )
}
