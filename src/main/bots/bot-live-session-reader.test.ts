import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionExecutionLocation } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionStatusSummary } from '../../shared/agent-session/agent-session-wire'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  hostTestAttachParams,
  hostTestOperationId
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { registerTeamTask } from '../runtime/orchestration/team/team-store'
import {
  writeTeamPlanInWorker,
  writeTeamSessionBindingInWorker
} from '../runtime/orchestration/team/team-store-writes'
import type { RepoAgentTeam } from '../../shared/repository/repo-agent-team'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  listBotLiveSessions,
  readBotLiveSession,
  readBotLiveSessionPreview
} from './bot-live-session-reader'

const GIT_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2200')
const FOLDER_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2201')
const IDLE_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2202')
const COORDINATOR_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2203')
const WORKER_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2204')
const BOT_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2205')
const GIT_WORKSPACE = 'repo-1::/work/task-one'
const FOLDER_ID = 'fw-live-1'
const FOLDER_WORKSPACE = folderWorkspaceKey(FOLDER_ID)
const BOT_FOLDER_ID = 'fw-live-bot'
const BOT_WORKSPACE = folderWorkspaceKey(BOT_FOLDER_ID)
const TEMPLATE_ID = '0c854d0e-0f5f-49bb-8cc5-3f4b2f7a9e11'
const TEAM: RepoAgentTeam = {
  coordinator: { agent: 'codex', responsibility: 'coordinate' },
  workers: [
    {
      id: 'aa8fd8a0-b1ee-43a0-9f85-4478957ccfe2',
      agent: 'claude',
      responsibility: 'build'
    }
  ]
}

let rig: QueuedMessageTestRig | undefined
let db: OrchestrationDb | undefined

afterEach(async () => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  db?.close()
  db = undefined
  await rig?.dispose()
  rig = undefined
})

function summary(
  sessionId: string,
  workspaceId: string,
  status: AgentSessionStatusSummary['status'],
  statusStartedAt: number
): AgentSessionStatusSummary {
  return {
    sessionId,
    workspaceId,
    agent: 'codex',
    status,
    statusStartedAt,
    latestPrompt: '',
    updatedAt: 1
  }
}

async function attach(
  current: QueuedMessageTestRig,
  sessionId: string,
  threadId: string,
  location: AgentSessionExecutionLocation
) {
  expect(
    await current.host.attach(
      QUEUED_RIG_CALLER,
      hostTestAttachParams(null, {
        envelope: {
          sessionId,
          clientOperationId: hostTestOperationId(),
          expectedRuntimeFence: null,
          payloadFingerprint: ''
        },
        providerHandle: { kind: 'codex', threadId },
        location
      })
    )
  ).toMatchObject({ ok: true })
}

async function append(
  current: QueuedMessageTestRig,
  sessionId: string,
  threadId: string,
  ordinal: number,
  body: AgentJournalItemBody
) {
  const journal = current.host.collaboratorsForTests().sessions.get(sessionId)!.journal
  await journal.appendItem(
    { provider: 'codex', threadId, turnId: `turn-${sessionId}`, ordinal },
    body,
    {
      fence: current.store.getConversation(sessionId)!.currentFence,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    }
  )
}

describe('bot live session reader', () => {
  it('lists only visible same-host chats across projects and reads updated visible records', async () => {
    rig = await createQueuedMessageTestRig({
      sessionId: GIT_SESSION,
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: GIT_WORKSPACE,
        workspaceKind: 'git-worktree'
      }
    })
    setStructuredAgentSessionHost(rig.host)
    await rig.host.setSessionTabVisibility(GIT_SESSION, true)
    await rig.store.setConversationName(GIT_SESSION, 'Git live chat')
    await attach(rig, FOLDER_SESSION, '019fd532-7c11-7a90-b6de-4e1a2c3d5f61', {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: FOLDER_WORKSPACE,
      workspaceKind: 'folder'
    })
    await rig.host.setSessionTabVisibility(FOLDER_SESSION, true)
    await rig.store.setConversationName(FOLDER_SESSION, 'Folder live chat')
    await attach(rig, IDLE_SESSION, '019fd532-7c11-7a90-b6de-4e1a2c3d5f62', {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: GIT_WORKSPACE,
      workspaceKind: 'git-worktree'
    })
    await rig.host.setSessionTabVisibility(IDLE_SESSION, true)
    await attach(rig, COORDINATOR_SESSION, '019fd532-7c11-7a90-b6de-4e1a2c3d5f63', {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: GIT_WORKSPACE,
      workspaceKind: 'git-worktree'
    })
    await rig.host.setSessionTabVisibility(COORDINATOR_SESSION, true)
    await attach(rig, WORKER_SESSION, '019fd532-7c11-7a90-b6de-4e1a2c3d5f64', {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: GIT_WORKSPACE,
      workspaceKind: 'git-worktree'
    })
    await rig.host.setSessionTabVisibility(WORKER_SESSION, true)
    await attach(rig, BOT_SESSION, '019fd532-7c11-7a90-b6de-4e1a2c3d5f65', {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: BOT_WORKSPACE,
      workspaceKind: 'folder'
    })
    await rig.host.setSessionTabVisibility(BOT_SESSION, true)

    db = new OrchestrationDb(':memory:')
    const run = db.createRun({
      objective: 'team work',
      coordinatorHandle: null,
      coordinatorPaneKey: null
    })
    const task = db.createTask({ runId: run.id, spec: 'worker task' })
    const dispatch = db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: `term_${task.id}`,
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER
    })
    db.db
      .prepare(
        `UPDATE dispatch_contexts
           SET status = 'completed', assignee_orca_session_id = ?, process_incarnation = ?
         WHERE id = ?`
      )
      .run(WORKER_SESSION, `structured:${WORKER_SESSION}`, dispatch.id)
    writeTeamSessionBindingInWorker(db, {
      sessionId: COORDINATOR_SESSION,
      workspaceId: GIT_WORKSPACE,
      repoId: 'repo-1',
      provider: 'codex',
      mode: 'team',
      team: TEAM,
      templateId: TEMPLATE_ID
    })
    writeTeamPlanInWorker(
      db,
      {
        id: 'team-plan-1',
        sessionId: COORDINATOR_SESSION,
        workspaceId: GIT_WORKSPACE,
        runId: run.id,
        objective: 'team work',
        revision: 0,
        status: 'active',
        team: TEAM,
        steps: [
          {
            key: 'build',
            memberId: TEAM.workers[0]!.id,
            execution: 'fresh',
            objective: 'build',
            acceptance: ['ok'],
            dependsOn: [],
            taskId: task.id,
            attempt: 1,
            status: 'running',
            history: []
          }
        ]
      },
      'created'
    )
    registerTeamTask(db, task.id, 'team-plan-1')
    db.db
      .prepare('INSERT INTO team_plans(id, session_id, state) VALUES(?,?,?)')
      .run('old-plan', 'unrelated-session', 'not-json')

    const repo = { id: 'repo-1', displayName: 'Repo One', path: '/work/task-one' }
    const projects = [
      { id: 'project-a', displayName: 'Repo One', sourceRepoIds: ['repo-1'] },
      { id: 'project-b', displayName: 'Group Project', sourceRepoIds: [] }
    ]
    const folders = [
      {
        id: FOLDER_ID,
        name: 'Folder Workspace',
        projectId: 'project-b',
        projectGroupId: 'group-1',
        folderPath: '/work/folder'
      },
      {
        id: BOT_FOLDER_ID,
        name: 'Bot Home',
        projectGroupId: 'group-bot',
        folderPath: '/work/bot'
      }
    ]
    const groups = [
      { id: 'group-1', name: 'Group Project' },
      { id: 'group-bot', name: 'Bots' }
    ]
    const templates = [{ id: TEMPLATE_ID, name: 'Team Alpha', team: TEAM }]
    const store = {
      getSettings: () => ({ agentTeamTemplates: templates }),
      getProjects: () => projects,
      getRepos: () => [repo],
      getRepo: (id: string) => (id === 'repo-1' ? repo : undefined),
      getWorktreeMeta: (id: string) =>
        id === GIT_WORKSPACE ? { displayName: 'Task One', projectId: 'project-a' } : undefined,
      getWorktreeMetaForHost: (id: string) =>
        id === GIT_WORKSPACE ? { displayName: 'Task One', projectId: 'project-a' } : undefined,
      getFolderWorkspace: (id: string) => folders.find((entry) => entry.id === id),
      getFolderWorkspaces: () => folders,
      getProjectGroup: (id: string) => groups.find((entry) => entry.id === id),
      getProjectGroups: () => groups,
      getBots: () => [{ folderWorkspaceId: BOT_FOLDER_ID }]
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reader reads only these store lookups and installs no host.
    const runtime = {
      ensureStructuredAgentSessionHost: async () => {},
      requireStore: () => store,
      getExistingOrchestrationDb: () => db ?? null
    } as unknown as OrcaRuntimeService

    const readStatus = vi.spyOn(rig.host, 'readStatusSummary').mockImplementation((id) => {
      if (id === GIT_SESSION) {
        return summary(id, GIT_WORKSPACE, 'working', 300)
      }
      if (id === FOLDER_SESSION) {
        return summary(id, FOLDER_WORKSPACE, 'attention', 200)
      }
      if (id === IDLE_SESSION) {
        return summary(id, GIT_WORKSPACE, 'idle', 100)
      }
      return undefined
    })

    const listVisible = vi.spyOn(rig.store, 'listVisibleSessionIds')
    const listed = await listBotLiveSessions(runtime)
    expect(listVisible).toHaveBeenCalledTimes(1)
    listVisible.mockClear()
    expect(listed.map(({ sessionId, status }) => [sessionId, status])).toEqual(
      expect.arrayContaining([
        [GIT_SESSION, 'working'],
        [FOLDER_SESSION, 'waiting'],
        [IDLE_SESSION, 'idle']
      ])
    )
    expect(listed.find(({ sessionId }) => sessionId === GIT_SESSION)).toMatchObject({
      title: 'Git live chat',
      workspaceId: GIT_WORKSPACE,
      workspaceName: 'Task One',
      projectName: 'Repo One',
      projectId: 'project-a',
      provider: 'codex',
      activityAt: 300,
      role: 'chat'
    })
    expect(listed.find(({ sessionId }) => sessionId === FOLDER_SESSION)).toMatchObject({
      title: 'Folder live chat',
      workspaceId: FOLDER_WORKSPACE,
      workspaceName: 'Folder Workspace',
      projectName: 'Group Project',
      projectId: 'project-b',
      provider: 'codex',
      activityAt: 200,
      role: 'chat'
    })
    expect(listed.find(({ sessionId }) => sessionId === COORDINATOR_SESSION)).toMatchObject({
      provider: 'codex',
      role: 'coordinator',
      teamName: 'Team Alpha'
    })
    expect(listed.find(({ sessionId }) => sessionId === WORKER_SESSION)).toMatchObject({
      provider: 'codex',
      role: 'worker',
      teamName: 'Team Alpha'
    })
    expect(listed.find(({ sessionId }) => sessionId === BOT_SESSION)).toMatchObject({
      provider: 'codex',
      role: 'bot'
    })

    const thread = '019fd532-7c11-7a90-b6de-4e1a2c3d5f61'
    await append(rig, FOLDER_SESSION, thread, 0, {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'Inspect the live session' }]
    })
    await append(rig, FOLDER_SESSION, thread, 1, {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Latest visible answer' }]
    })
    await append(rig, FOLDER_SESSION, thread, 2, {
      kind: 'message',
      role: 'reasoning',
      blocks: [{ type: 'text', text: 'hidden reasoning' }]
    })
    await append(rig, FOLDER_SESSION, thread, 3, {
      kind: 'message',
      role: 'system',
      blocks: [{ type: 'text', text: 'internal system notice' }]
    })
    const output = 'visible tool result\nAPI_KEY=sk-live-secret1234567890'
    await append(rig, FOLDER_SESSION, thread, 4, {
      kind: 'tool-call',
      name: 'shell',
      input: { command: 'echo ok' },
      state: 'completed',
      callId: 'call-1',
      output: {
        head: output,
        byteLength: Buffer.byteLength(output, 'utf8'),
        digest: '0'.repeat(64),
        truncated: false
      }
    })

    const allItems: { role: string; text: string }[] = []
    let before: string | undefined
    let pages = 0
    do {
      const page = await readBotLiveSession(runtime, FOLDER_SESSION, {
        limit: 2,
        ...(before ? { before } : {})
      })
      allItems.push(...page.items)
      before = page.nextBefore
      pages += 1
    } while (before && pages < 10)
    expect(pages).toBeGreaterThan(1)
    expect(allItems.map(({ role }) => role)).toEqual(
      expect.arrayContaining(['user', 'assistant', 'tool'])
    )
    expect(allItems.some(({ text }) => text.includes('Latest visible answer'))).toBe(true)
    expect(allItems.some(({ text }) => text.includes('Inspect the live session'))).toBe(true)
    expect(allItems.some(({ text }) => text.includes('visible tool result'))).toBe(true)
    expect(allItems.some(({ text }) => text.includes('sk-live-secret1234567890'))).toBe(false)
    expect(allItems.some(({ text }) => text.includes('hidden reasoning'))).toBe(false)
    expect(allItems.some(({ text }) => text.includes('internal system notice'))).toBe(false)

    const preview = await readBotLiveSessionPreview(runtime, FOLDER_SESSION)
    expect(preview.session).toMatchObject({
      sessionId: FOLDER_SESSION,
      role: 'chat',
      projectId: 'project-b'
    })
    expect(preview.lastUser).toBe('Inspect the live session')
    expect(preview.lastAssistant).toBe('Latest visible answer')
    expect(preview.lastUser).not.toContain('hidden reasoning')
    expect(preview.lastAssistant).not.toContain('visible tool result')
    expect(preview.lastAssistant).not.toContain('internal system notice')
    expect(listVisible).not.toHaveBeenCalled()

    await append(rig, FOLDER_SESSION, thread, 5, {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Updated after the first read' }]
    })
    readStatus.mockClear()
    const updated = await readBotLiveSession(runtime, FOLDER_SESSION, { limit: 2 })
    expect(updated.items.some(({ text }) => text.includes('Updated after the first read'))).toBe(
      true
    )
    expect(readStatus).toHaveBeenCalledTimes(1)
    expect(readStatus).toHaveBeenCalledWith(FOLDER_SESSION)

    const longAssistant = `Start ${'word '.repeat(120)}`
    await append(rig, FOLDER_SESSION, thread, 6, {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: longAssistant }]
    })
    const longPreview = await readBotLiveSessionPreview(runtime, FOLDER_SESSION)
    expect(longPreview.lastUser).toBe('Inspect the live session')
    expect(longPreview.lastAssistant?.length).toBeLessThanOrEqual(240)
    expect(longPreview.lastAssistant?.length).toBeLessThan(longAssistant.length)

    await append(rig, FOLDER_SESSION, thread, 7, {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'Use API_KEY=sk-live-preview1234567890' }]
    })
    const redactedPreview = await readBotLiveSessionPreview(runtime, FOLDER_SESSION)
    expect(redactedPreview.lastUser).not.toContain('sk-live-preview1234567890')
    expect(redactedPreview.lastUser).toContain('line left out')

    await rig.host.setSessionTabVisibility(IDLE_SESSION, false)
    await expect(readBotLiveSession(runtime, IDLE_SESSION)).rejects.toThrow(
      'live_session_not_found'
    )
    await expect(readBotLiveSessionPreview(runtime, IDLE_SESSION)).rejects.toThrow(
      'live_session_not_found'
    )
    expect((await listBotLiveSessions(runtime)).map(({ sessionId }) => sessionId)).not.toContain(
      IDLE_SESSION
    )
    await expect(readBotLiveSession(runtime, 'not-visible')).rejects.toThrow(
      'live_session_not_found'
    )
    await expect(readBotLiveSessionPreview(runtime, 'not-visible')).rejects.toThrow(
      'live_session_not_found'
    )
  })
})
