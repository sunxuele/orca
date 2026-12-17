import type { ZcodeSessionControl } from './zcode-protocol'

export function isControlBusy(
  active: { commandId: string } | null,
  control: ZcodeSessionControl | undefined
): boolean {
  return Boolean(
    active ||
    control?.canStop ||
    control?.stopState === 'stoppable' ||
    control?.stopState === 'stopping' ||
    control?.phase === 'running' ||
    control?.phase === 'prewarming'
  )
}

export function expectedExecutionId(
  active: { commandId: string } | null,
  control: ZcodeSessionControl | undefined
): string | undefined {
  if (!active) {
    return undefined
  }
  return control?.activeWorks?.find(
    (work) =>
      work.sourceCommandId === active.commandId &&
      typeof work.foregroundExecutionId === 'string' &&
      work.foregroundExecutionId.length > 0
  )?.foregroundExecutionId
}
