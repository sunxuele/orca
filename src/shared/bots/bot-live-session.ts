export type BotLiveSessionRole = 'coordinator' | 'worker' | 'bot' | 'chat'

export type BotLiveSessionRow = {
  sessionId: string
  title: string
  workspaceId: string
  workspaceName: string
  projectName?: string
  projectId?: string
  status: string
  provider?: string
  activityAt?: number
  role?: BotLiveSessionRole
  teamName?: string
}

export type BotLiveSessionPreview = {
  session: BotLiveSessionRow
  lastUser?: string
  lastAssistant?: string
}
