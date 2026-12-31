import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSearchHit } from '../../../../../../shared/ai-vault/search/ai-vault-search-types'
import { AI_VAULT_DELETE_SESSION_RUNTIME_CAPABILITY } from '../../../../../../shared/ai-vault/contracts/ai-vault-runtime-capabilities'
import { AGENT_SESSION_DELETE_RUNTIME_CAPABILITY } from '../../../../../../shared/agent-session/chat-deletion/orca-chat-delete'
import { lastVerifiedRuntimeStatus } from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import {
  ALL_EXECUTION_HOSTS_SCOPE,
  type ExecutionHostScope
} from '../../../../../../shared/execution-host/execution-host'
import { orcaChatGroupDeleteReason } from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import type { Translate } from '@/i18n/use-translate'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { useAppStore } from '@/store'
import {
  runtimeHostStatusEntry,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import { hasAiVaultSearchHitPath } from '../search/ai-vault-search-session'
import {
  aiVaultSessionDeleteBlockedReason,
  aiVaultSessionRuntimeEnvironmentId
} from '../session-actions/ai-vault-session-deletability'

/** 共用单行菜单和批量选择的禁删规则。 */
export function aiVaultRowDeleteBlockedReason(
  session: AiVaultSession,
  sourceAvailable: boolean,
  capabilities: readonly string[] | undefined,
  hostLabel: () => string,
  t: Translate
): string | null {
  if (!sourceAvailable) {
    return t(
      'auto.components.right.sidebar.AiVaultSearchEvidence.sourceActionsUnavailable',
      'The transcript source is unavailable.'
    )
  }
  if (session.structuredSession) {
    if (isBotGroupMemberSession(session.structuredSession.sessionId)) {
      return orcaChatGroupDeleteReason(t)
    }
    return capabilities && !capabilities.includes(AGENT_SESSION_DELETE_RUNTIME_CAPABILITY)
      ? t('chats.delete.updateHost', 'Update {{host}} to delete chats', { host: hostLabel() })
      : null
  }
  const supported = capabilities?.includes(AI_VAULT_DELETE_SESSION_RUNTIME_CAPABILITY) ?? null
  return aiVaultSessionDeleteBlockedReason(
    session,
    { label: supported === false ? hostLabel() : '', deleteSupported: supported },
    t
  )
}

/** 从完整筛选结果中取可删除的会话，按列表行标识去重。 */
export function getAiVaultBatchDeleteCandidates(
  sessions: readonly AiVaultSession[],
  searchHits: ReadonlyMap<string, AiVaultSearchHit> | undefined,
  hostScope: ExecutionHostScope,
  statuses: RuntimeStatuses,
  t: Translate
): ReadonlyMap<string, AiVaultSession> {
  const candidates = new Map<string, AiVaultSession>()
  for (const session of sessions) {
    if (hostScope !== ALL_EXECUTION_HOSTS_SCOPE && session.executionHostId !== hostScope) {
      continue
    }
    const hit = searchHits?.get(session.id)
    const environmentId = aiVaultSessionRuntimeEnvironmentId(session)
    const capabilities = environmentId
      ? lastVerifiedRuntimeStatus(runtimeHostStatusEntry(statuses, environmentId))?.capabilities
      : undefined
    if (
      !aiVaultRowDeleteBlockedReason(
        session,
        !hit || hasAiVaultSearchHitPath(hit),
        capabilities,
        () => selectExecutionHostDisplayLabel(useAppStore.getState(), session.executionHostId),
        t
      )
    ) {
      candidates.set(session.id, session)
    }
  }
  return candidates
}
