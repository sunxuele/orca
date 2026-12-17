import type { McpServer } from '../../acp/generated/acp-protocol.generated'
import { AcpAgentError } from '../../acp/transport/acp-errors'
import { isRecord } from './zcode-protocol'

function normalizeEntries(value: unknown): { name: string; value: string }[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.name !== 'string') {
      return []
    }
    return [{ name: entry.name, value: typeof entry.value === 'string' ? entry.value : '' }]
  })
}

function mapHttpOrSseServer(
  typed: Record<string, unknown>,
  name: string,
  type: 'http' | 'sse'
): Record<string, unknown> {
  const url = typed.url
  if (typeof url !== 'string' || url.length === 0) {
    throw new AcpAgentError(-32602, `ZCode ${type} MCP server "${name}" requires a URL`)
  }
  return { name, type, url, headers: normalizeEntries(typed.headers) }
}

function mapStdioServer(typed: Record<string, unknown>, name: string): Record<string, unknown> {
  const command = typed.command
  if (typeof command !== 'string' || command.length === 0) {
    throw new AcpAgentError(-32602, `ZCode stdio MCP server "${name}" requires a command`)
  }
  const args = Array.isArray(typed.args)
    ? typed.args.filter((arg): arg is string => typeof arg === 'string')
    : []
  // ZCode stdio 不接受 ACP 的 type/_meta 字段。
  return { name, command, args, env: normalizeEntries(typed.env) }
}

export function mapMcpServers(servers: readonly McpServer[]): Record<string, unknown>[] {
  return servers.map((server) => {
    const name = typeof server.name === 'string' ? server.name.trim() : ''
    if (!name) {
      throw new AcpAgentError(-32602, 'ZCode MCP server requires a non-empty name')
    }
    if (!isRecord(server)) {
      throw new AcpAgentError(-32602, 'ZCode MCP server must be an object')
    }
    const type = server.type
    if (type === 'acp') {
      throw new AcpAgentError(
        -32602,
        `ZCode cannot take ACP MCP server "${name}"; only stdio, http and sse servers are supported`
      )
    }
    if (type === 'http' || type === 'sse') {
      return mapHttpOrSseServer(server, name, type)
    }
    return mapStdioServer(server, name)
  })
}
