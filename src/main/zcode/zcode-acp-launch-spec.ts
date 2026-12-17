import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { ZCODE_ACP_DIALECT } from './zcode-acp-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  resumeInvocationFromOptions,
  type StructuredAgentSessionHistory
} from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

// 对话与终端共用 ZCode 会话库：--continue 续最近会话，--resume <id> 续指定会话。
const ZCODE_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: ['zcode'],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: (args) =>
    resumeInvocationFromOptions(args, {
      targetless: ['-c', '--continue'],
      markers: ['--resume']
    })
}

export const ZCODE_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'zcode',
  command: 'zcode',
  args: () => ['app-server', '--stdio'],
  env: {},
  dialect: ZCODE_ACP_DIALECT,
  loginCommand: agentSessionSetupFor('zcode')?.loginCommand ?? [],
  account: directoryAccountBinding('ZCODE_DATA_BASE_DIR', (homePath) => homePath),
  installDirectories: () => [],
  // 模型仅在已登录会话内列出。
  modelDiscovery: {
    kind: 'unavailable',
    reason: 'ZCode lists its models only inside a signed-in conversation'
  },
  compaction: true,
  transcriptImport: null,
  sessionHistory: ZCODE_SESSION_HISTORY,
  // 不支持 session/delete，命名会话会留在用户 ZCode 历史中。
  keepsEverySession: true
}
