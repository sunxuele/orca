import type { SessionUpdate } from '../../acp/generated/acp-protocol.generated'
import { ZcodeProtocolError, isRecord, type ZcodeRow } from './zcode-protocol'

export function mapToolStatus(status: unknown): string {
  switch (status) {
    case 'inputStreaming':
    case 'pendingApproval':
      return 'pending'
    case 'running':
      return 'in_progress'
    case 'success':
      return 'completed'
    case 'error':
    case 'cancelled':
      return 'failed'
    default:
      return 'pending'
  }
}

function mapToolKind(toolName: string): string {
  if (/bash|shell|exec|command|terminal/iu.test(toolName)) {
    return 'execute'
  }
  if (/delete|remove/iu.test(toolName)) {
    return 'delete'
  }
  if (/write|edit|patch|apply/iu.test(toolName)) {
    return 'edit'
  }
  if (/grep|search|find/iu.test(toolName)) {
    return 'search'
  }
  if (/read|view|cat|open/iu.test(toolName)) {
    return 'read'
  }
  if (/fetch|http|curl|web/iu.test(toolName)) {
    return 'fetch'
  }
  return 'other'
}

export function validateToolRow(row: ZcodeRow): void {
  if (
    typeof row.toolCallId !== 'string' ||
    typeof row.toolName !== 'string' ||
    typeof row.status !== 'string' ||
    typeof row.inputText !== 'string'
  ) {
    throw new ZcodeProtocolError('toolCall row is missing required fields')
  }
}

function toolRawInput(row: ZcodeRow): unknown {
  if (row.input !== undefined) {
    return row.input
  }
  const inputText = typeof row.inputText === 'string' ? row.inputText : ''
  return inputText.length > 0 ? inputText : undefined
}

function toolRawOutput(row: ZcodeRow): unknown {
  const output = row.output
  if (isRecord(output) && typeof output.text === 'string' && output.text.length > 0) {
    return output.text
  }
  const error = row.error
  if (isRecord(error) && typeof error.message === 'string' && error.message.length > 0) {
    return error.message
  }
  return undefined
}

function toolChanged(previous: ZcodeRow, row: ZcodeRow, status: string): boolean {
  if (mapToolStatus(previous.status) !== status) {
    return true
  }
  if (previous.toolName !== row.toolName) {
    return true
  }
  if (
    JSON.stringify(previous.input ?? previous.inputText) !==
    JSON.stringify(row.input ?? row.inputText)
  ) {
    return true
  }
  return (
    JSON.stringify(previous.output ?? previous.error) !== JSON.stringify(row.output ?? row.error)
  )
}

export function buildToolUpdate(
  row: ZcodeRow,
  previous: ZcodeRow | undefined
): SessionUpdate | null {
  validateToolRow(row)
  const toolCallId = String(row.toolCallId)
  const toolName = String(row.toolName)
  const status = mapToolStatus(row.status)
  const title = toolName || toolCallId
  const rawInput = toolRawInput(row)
  const rawOutput = toolRawOutput(row)
  const common = {
    toolCallId,
    title,
    name: toolName || title,
    ...(rawInput === undefined ? {} : { rawInput }),
    ...(rawOutput === undefined ? {} : { rawOutput })
  }
  if (!previous) {
    const update: SessionUpdate = {
      sessionUpdate: 'tool_call',
      ...common,
      kind: mapToolKind(toolName),
      status
    }
    return update
  }
  if (!toolChanged(previous, row, status)) {
    return null
  }
  const update: SessionUpdate = {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status,
    title,
    name: toolName || title,
    ...(rawInput === undefined ? {} : { rawInput }),
    ...(rawOutput === undefined ? {} : { rawOutput })
  }
  return update
}
