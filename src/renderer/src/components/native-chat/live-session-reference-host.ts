// 聊天/群上下文只提供真实主机；缺失时保持未知，绝不擅自落到本机。
import { createContext, useContext } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'

export const LiveSessionReferenceHostContext = createContext<ExecutionHostId | null | undefined>(
  undefined
)

export function useLiveSessionReferenceHost(
  hostId?: ExecutionHostId | null
): ExecutionHostId | null {
  const contextHostId = useContext(LiveSessionReferenceHostContext)
  return hostId !== undefined ? hostId : (contextHostId ?? null)
}

export function liveSessionHostIdForTarget(
  target: RuntimeClientTarget | null | undefined
): ExecutionHostId | null {
  return target ? getRuntimeTargetHostId(target) : null
}
