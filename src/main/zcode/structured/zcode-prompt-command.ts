import type { ContentBlock } from '../../acp/generated/acp-protocol.generated'
import { AcpAgentError } from '../../acp/transport/acp-errors'
import { extractPromptText } from './zcode-prompt-input'

export function preparePrompt(prompt: ContentBlock[]): {
  text: string
  kind: 'prompt' | 'compact'
} {
  const text = extractPromptText(prompt)
  const trimmed = text.trim()
  const compactMatch = /^\/(?:compact|compress)(?:\s+([\s\S]*))?$/u.exec(trimmed)
  if (compactMatch && compactMatch[1]?.trim()) {
    throw new AcpAgentError(
      -32602,
      'ZCode native compact does not accept instructions; use /compact without arguments'
    )
  }
  return { text, kind: compactMatch ? 'compact' : 'prompt' }
}
