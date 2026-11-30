import { useRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/use-runtime-environment-capability'
import { AGENT_SESSION_CREATE_TEAM_TEMPLATE_RUNTIME_CAPABILITY } from '../../../shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store/index'

/** The host must prove it accepts templates this client resolved; local and SSH panes run this build. */
export function useRuntimeEnvironmentAgentTeamTemplates(
  environmentId: string | null | undefined
): boolean {
  const supported = useRuntimeEnvironmentCapability(
    environmentId,
    AGENT_SESSION_CREATE_TEAM_TEMPLATE_RUNTIME_CAPABILITY
  )
  return environmentId ? supported : true
}

export function useHostAgentTeamTemplates(
  executionHostId: ExecutionHostId | null | undefined
): boolean {
  const parsed = parseExecutionHostId(executionHostId)
  return useRuntimeEnvironmentAgentTeamTemplates(
    parsed?.kind === 'runtime' ? parsed.environmentId : null
  )
}

export function useWorktreeAgentTeamTemplates(worktreeId: string): boolean {
  const executionHostId = useAppStore((state) =>
    getKnownExecutionHostIdForWorktree(state, worktreeId)
  )
  return useHostAgentTeamTemplates(executionHostId)
}
