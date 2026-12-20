import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { ZCODE_ACP_DIALECT } from './zcode-acp-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  resumeInvocationFromOptions,
  type StructuredAgentSessionHistory
} from '../native-chat/conversation-adoption/structured-agent-cli-conversations'
import {
  readZcodeModelCatalog,
  zcodeAgentModelOptions,
  zcodeModelConfigFiles
} from './zcode-model-catalog'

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
  // ZCode app-server 不暴露列出模型的 RPC；从内置发行包与用户 v2 配置解析可用模型。
  modelDiscovery: {
    kind: 'config',
    listingNamesConfiguredModel: true,
    read: async ({ env, homePath, command }) =>
      zcodeAgentModelOptions(await readZcodeModelCatalog({ env, homePath, command }))
  },
  modelConfigFiles: ({ env, homePath }) => zcodeModelConfigFiles({ env, homePath }),
  compaction: true,
  transcriptImport: null,
  sessionHistory: ZCODE_SESSION_HISTORY,
  // 不支持 session/delete，命名会话会留在用户 ZCode 历史中。
  keepsEverySession: true
}
