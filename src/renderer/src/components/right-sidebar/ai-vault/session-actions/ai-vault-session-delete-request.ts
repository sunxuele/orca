import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { AI_VAULT_DELETE_SESSION_RUNTIME_CAPABILITY } from '../../../../../../shared/ai-vault/contracts/ai-vault-runtime-capabilities'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { resolveContinuedRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import {
  orcaChatHostSupportsDelete,
  requestOrcaChatDelete
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  aiVaultSessionDeleteBlockedReason,
  aiVaultSessionRuntimeEnvironmentId
} from './ai-vault-session-deletability'
import { canUseLocalAiVaultSessionPathActions } from './ai-vault-session-path-actions'

/** 下发原始记录删除请求，交由记录所属主机重新验证。 */
export function requestAiVaultSessionDelete(
  session: AiVaultSession,
  pairingRevision: number | undefined
) {
  return window.api.aiVault.deleteSession({
    agent: session.agent,
    sessionId: session.sessionId,
    filePath: session.filePath,
    executionHostId: session.executionHostId,
    ...(pairingRevision !== undefined
      ? { expectedEnvironmentPairingRevision: pairingRevision }
      : {})
  })
}

/** 批量删除前固定所有远程目标，避免确认期间重配后写入另一台机器。 */
export function prepareBatchDelete(session: AiVaultSession) {
  const environmentId = aiVaultSessionRuntimeEnvironmentId(session)
  const pairingRevision = environmentId
    ? resolveContinuedRuntimeEnvironmentRevision(environmentId, session.hostPairingRevision)
    : undefined
  return { session, environmentId, pairingRevision }
}

/** 单项删除沿用所属主机的校验，批量操作的关闭和清理在成功后统一处理。 */
export async function executeBatchDelete({
  session,
  environmentId,
  pairingRevision
}: ReturnType<typeof prepareBatchDelete>): Promise<boolean> {
  if (environmentId && pairingRevision === undefined) {
    return false
  }
  const chat = session.structuredSession
  if (chat) {
    if (
      isBotGroupMemberSession(chat.sessionId) ||
      (!environmentId && !canUseLocalAiVaultSessionPathActions(session.executionHostId))
    ) {
      return false
    }
    const target = ipcOrRuntimeTargetForHostId(session.executionHostId)
    if (!target || (environmentId && !(await orcaChatHostSupportsDelete(environmentId)))) {
      return false
    }
    const result = await requestOrcaChatDelete(target, chat.sessionId, pairingRevision)
    return result.outcome === 'deleted' || result.reason === 'not-found'
  }
  if (aiVaultSessionDeleteBlockedReason(session, { label: '', deleteSupported: null })) {
    return false
  }
  if (
    environmentId &&
    !(await runtimeEnvironmentSupportsCapability(
      environmentId,
      AI_VAULT_DELETE_SESSION_RUNTIME_CAPABILITY
    ).catch(() => true))
  ) {
    return false
  }
  return (await requestAiVaultSessionDelete(session, pairingRevision)).outcome === 'deleted'
}
