import type { OrcaRuntimeService } from '../../../../../orca-runtime'
import { getStructuredAgentSessionHost } from '../../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { resolveStructuredWorkerForDispatch } from '../../structured-workers/orchestration-structured-worker-lifecycle'
import { releaseStructuredWorkerSession } from '../../structured-workers/orchestration-structured-worker-session'
import { bounceStoppedWorkerUnreadMail } from '../../../../../orchestration/workers/reports/unread-worker-mail-bounce'
import { withStoppedHelpers } from '../worker-stop'

/** Abort a kept-open structured worker's turn in place, then settle its Dispatch without closing the user's tab. */
export async function settleKeptOpenWorkerInPlace(
  runtime: OrcaRuntimeService,
  dispatchId: string
): Promise<boolean> {
  const db = runtime.getOrchestrationDb()
  const structured = resolveStructuredWorkerForDispatch(db, dispatchId)
  if (!structured) {
    return false
  }
  const host = await installedStructuredHost(runtime)
  if (!host) {
    return false
  }
  let outcome
  try {
    outcome = await host.mutations.interruptTurn(structured.sessionId, host.currentWork)
  } catch (error) {
    console.warn('[orchestration] kept-open worker turn interrupt failed', dispatchId, error)
    return false
  }
  if (!outcome || (!outcome.cancelled && outcome.refusal?.turnNotRunning !== true)) {
    return false
  }
  try {
    db.settleKeptOpenWorkerStop(dispatchId, runtime.getRuntimeId())
  } catch (error) {
    console.warn('[orchestration] kept-open worker settlement failed', dispatchId, error)
    return false
  }
  try {
    releaseStructuredWorkerSession(structured.sessionId, runtime)
  } catch (error) {
    runtime.forgetStructuredSessionMail?.(structured.sessionId)
    console.warn('[orchestration] kept-open worker session release failed', dispatchId, error)
  }
  bounceStoppedWorkerUnreadMail(runtime, db, dispatchId)
  runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
  await stopHelpersNotKeptOpen(runtime, dispatchId)
  return true
}

async function installedStructuredHost(runtime: OrcaRuntimeService) {
  try {
    await runtime.ensureStructuredAgentSessionHost()
  } catch (error) {
    console.warn('[orchestration] structured host install failed before kept-open stop', error)
    return null
  }
  return getStructuredAgentSessionHost()
}

async function stopHelpersNotKeptOpen(
  runtime: OrcaRuntimeService,
  dispatchId: string
): Promise<void> {
  try {
    await withStoppedHelpers(runtime, dispatchId, undefined, {
      dispatchId,
      state: 'stopped',
      alreadySettled: false,
      processAction: 'none'
    })
  } catch (error) {
    console.warn('[orchestration] kept-open worker helper stop deferred', dispatchId, error)
  }
}
