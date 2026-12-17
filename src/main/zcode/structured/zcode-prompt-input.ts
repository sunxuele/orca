import type { ContentBlock } from '../../acp/generated/acp-protocol.generated'
import { AcpAgentError } from '../../acp/transport/acp-errors'

export function cleanDirectories(directories: readonly string[] | undefined): string[] {
  return (directories ?? [])
    .map((directory) => directory.trim())
    .filter((directory) => directory.length > 0)
}

export function extractPromptText(prompt: ContentBlock[]): string {
  if (prompt.length === 0) {
    throw new AcpAgentError(-32602, 'ZCode requires a text prompt')
  }
  let text = ''
  for (const block of prompt) {
    if (block.type !== 'text' || typeof block.text !== 'string') {
      throw new AcpAgentError(
        -32602,
        'ZCode structured adapter only accepts text prompts; attachments and other content blocks are unsupported'
      )
    }
    text += block.text
  }
  if (text.trim().length === 0) {
    throw new AcpAgentError(-32602, 'ZCode requires a non-empty text prompt')
  }
  return text
}
