import {
  AGENT_SESSION_CREATE_TEAM_RUNTIME_CAPABILITY,
  AGENT_SESSION_CREATE_TEAM_TEMPLATE_RUNTIME_CAPABILITY
} from '../../../../../shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import { structuredAgentSessionCreateFingerprint } from '../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionHostSupports } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { abandonStructuredAgentSessionLaunchIntent } from './structured-agent-session-launch-abandon'
import { StructuredAgentSessionCreateRefusalError } from './structured-agent-session-launch-errors'
import type { StructuredAgentSessionLaunchIntent } from './structured-agent-session-launch-intent'

/** Older hosts keep working teamless; only a team this create names needs their support. */
export async function applyStructuredLaunchTeamSupport(
  intent: StructuredAgentSessionLaunchIntent
): Promise<void> {
  if (!intent.params.agentTeam) {
    return
  }
  const supportsTeam = await structuredAgentSessionHostSupports(
    intent.target,
    AGENT_SESSION_CREATE_TEAM_RUNTIME_CAPABILITY
  )
  if (!supportsTeam) {
    if (intent.params.agentTeam.mode === 'template' || intent.params.agentTeamTemplate) {
      abandonStructuredAgentSessionLaunchIntent(intent)
      throw new StructuredAgentSessionCreateRefusalError(
        'This host does not support project teams for new conversations. Update Orca on the workspace host and retry.',
        'structured_agent_session_unsupported'
      )
    }
    delete intent.params.agentTeam
    const { envelope, ...fields } = intent.params
    intent.params = {
      ...intent.params,
      envelope: {
        ...envelope,
        payloadFingerprint: structuredAgentSessionCreateFingerprint({
          sessionId: intent.sessionId,
          ...fields
        })
      }
    }
    return
  }
  if (!intent.params.agentTeamTemplate) {
    return
  }
  const supportsTemplate = await structuredAgentSessionHostSupports(
    intent.target,
    AGENT_SESSION_CREATE_TEAM_TEMPLATE_RUNTIME_CAPABILITY
  )
  if (!supportsTemplate) {
    abandonStructuredAgentSessionLaunchIntent(intent)
    throw new StructuredAgentSessionCreateRefusalError(
      'The workspace host needs a newer Orca before it can use team templates saved on this client. Update Orca on the host and retry.',
      'structured_agent_session_unsupported'
    )
  }
}
