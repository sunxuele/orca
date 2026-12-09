import { join } from 'node:path'
import { GENERIC_ACP_DIALECT } from '../acp/acp-dialects/acp-dialect'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { deliverDshInstructions } from '../acp/launch/acp-instructions'
import type { StructuredAgentSessionHistory } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'
import { discardDshAcpListingSession } from './dsh-acp-listing-session'

const DSH_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: ['dsh'],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: () => null
}

/** DSH exposes native-chat controls through its dedicated ACP profile. */
export const DSH_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'dsh',
  command: 'dsh',
  args: () => ['--profile', 'acp'],
  env: {},
  dialect: GENERIC_ACP_DIALECT,
  instructions: deliverDshInstructions,
  loginCommand: ['dsh-tui'],
  account: directoryAccountBinding('DSH_HOME', (homePath) => join(homePath, '.dsh')),
  installDirectories: () => [],
  modelDiscovery: {
    kind: 'session',
    listingNamesConfiguredModel: false,
    // DSH exposes its composed provider/model choices as configOptions on session/new.
    probesModelEfforts: true,
    discardSession: discardDshAcpListingSession
  },
  transcriptImport: null,
  sessionHistory: DSH_SESSION_HISTORY,
  keepsEverySession: true
}
