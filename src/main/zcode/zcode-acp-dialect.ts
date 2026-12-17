import type { AcpDialect } from '../acp/acp-dialects/acp-dialect'

// 将 ACP 形态宿主映射到 ZCode 原生 V4 NDJSON 协议。
export const ZCODE_ACP_DIALECT: AcpDialect = {
  // 客户端声明该能力后，压缩完成才会写入会话记录。
  clientCapabilities: { session: { compaction: {} } },
  // 将 Orca 的 /compact 转为原生 compact。
  compactCommand: '/compact',
  // Orca 接管 /compact，隐藏代理自报的副本以免绕过完成确认。
  withheldCommands: ['compact']
}
