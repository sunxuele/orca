import type { AcpModelDiscovery } from './acp-model-discovery-policy'

/** Reads a config-file listing without spawning the agent; the spec owns its config format. */
export function readAcpConfigModelListing(
  listing: Extract<AcpModelDiscovery, { kind: 'config' }>,
  input: {
    env: Readonly<Record<string, string>>
    homePath: string
    directory: string
    command: string
  }
) {
  return listing.read(input)
}
