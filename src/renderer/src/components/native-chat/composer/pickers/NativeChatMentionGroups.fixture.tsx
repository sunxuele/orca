import { useMemo } from 'react'
import { Users } from 'lucide-react'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { BotLiveSessionRow } from '../../../../../../shared/bots/bot-live-session'
import type { LiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import { rankNativeChatRoomMembers } from '../../../../../../shared/native-chat/input/native-chat-room-mentions'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { BotAvatarTile } from '../../../bots/BotAvatar'
import { buildBotLiveSessionMentions } from '../../../bots/live-session-mention-model'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import {
  nativeChatMentionValue,
  type NativeChatBotGroupMention,
  type NativeChatRoomMention
} from '../native-chat-composer-types'
import { NativeChatMentionMenu } from './NativeChatAutocompleteMenus'
import { orderNativeChatMentionValues } from './native-chat-mention-groups'
import {
  nativeChatGroupMentionOptions,
  type NativeChatMentionGroupDrill
} from './use-native-chat-mention-group-drill'

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)

const avatar = (emoji: string) => (
  <BotAvatarTile src={null} fallback={emoji} className="size-5 shrink-0 rounded-md text-xs" />
)

const GROUP: NativeChatBotGroupMention = {
  id: 'group-1',
  name: 'Release crew',
  revision: 4,
  icon: <Users className="size-4 shrink-0 text-muted-foreground" />,
  defaultLabel: 'All bots',
  members: [
    { key: 'local:perf', name: 'Perf bot', icon: avatar('🐙') },
    { key: 'local:release', name: 'Release bot', icon: avatar('🦉') }
  ]
}

const BOT_AND_GROUP_MENTIONS: NativeChatRoomMention[] = [
  {
    name: 'Perf bot',
    key: 'perf',
    id: 'perf',
    recentKey: 'perf',
    icon: avatar('🐙'),
    detail: 'Owns performance audits'
  },
  {
    name: 'Release crew',
    key: 'bot-group:group-1',
    recentKey: 'bot-group:group-1',
    icon: <Users className="size-5 shrink-0 text-muted-foreground" />,
    detail: 'All bots Perf bot, Release bot',
    note: 'All bots',
    group: GROUP
  }
]

const GROUP_ROOM_MENTIONS: NativeChatRoomMention[] = [
  {
    name: 'Perf bot',
    key: 'bot-group:local:perf',
    recentKey: 'perf',
    icon: avatar('🐙')
  },
  {
    name: 'everyone',
    key: 'bot-group:everyone',
    icon: <Users className="size-4 shrink-0 text-muted-foreground" />
  }
]

const SELF_SESSION: BotLiveSessionRow = {
  sessionId: 's0000000-self',
  title: 'Current chat',
  workspaceId: 'workspace-a',
  workspaceName: 'Orca',
  projectId: 'project-1',
  projectName: 'Orca',
  status: 'working',
  provider: 'claude',
  activityAt: NOW - 30_000,
  role: 'chat'
}

const CURRENT_SESSION: BotLiveSessionRow = {
  sessionId: 'a3000000-login',
  title: 'Fix login redirect',
  workspaceId: 'workspace-a',
  workspaceName: 'Orca',
  projectId: 'project-1',
  projectName: 'Orca',
  status: 'working',
  provider: 'codex',
  activityAt: NOW - 2 * 60_000,
  role: 'coordinator',
  teamName: 'Release crew'
}

const DUPLICATE_SESSION: BotLiveSessionRow = {
  sessionId: 'a9000000-login',
  title: 'Fix login redirect',
  workspaceId: 'workspace-a',
  workspaceName: 'Orca',
  projectId: 'project-1',
  projectName: 'Orca',
  status: 'waiting',
  provider: 'claude',
  activityAt: NOW - 6 * 60_000,
  role: 'worker',
  teamName: 'Release crew'
}

const SAME_PROJECT_SESSION: BotLiveSessionRow = {
  sessionId: 'b5000000-release',
  title: 'Ship release',
  workspaceId: 'workspace-b',
  workspaceName: 'Release branch',
  projectId: 'project-1',
  projectName: 'Orca',
  status: 'waiting',
  provider: 'claude',
  activityAt: NOW - 4 * 60_000,
  role: 'worker',
  teamName: 'Release crew'
}

const OTHER_PROJECT_SESSION: BotLiveSessionRow = {
  sessionId: 'c6000000-growth',
  title: 'Growth plan',
  workspaceId: 'workspace-c',
  workspaceName: 'Growth',
  projectId: 'project-2',
  projectName: 'Marketing',
  status: 'done',
  provider: 'dsh',
  activityAt: NOW - 10 * 60_000,
  role: 'worker',
  teamName: 'Growth team'
}

const UNNAMED_SESSION: BotLiveSessionRow = {
  sessionId: 'u7000000-unnamed',
  title: '   ',
  workspaceId: 'workspace-f',
  workspaceName: 'Scratch',
  projectId: 'project-5',
  projectName: 'Scratch',
  status: 'idle',
  provider: 'codex',
  activityAt: NOW - 30 * 60_000,
  role: 'bot',
  teamName: 'Scratch'
}

const PINNED_SESSION: BotLiveSessionRow = {
  sessionId: 'p1000000-pinned',
  title: 'Release checklist',
  workspaceId: 'workspace-d',
  workspaceName: 'Docs',
  projectId: 'project-3',
  projectName: 'Docs',
  status: 'idle',
  provider: 'claude',
  activityAt: NOW - 20 * 60_000,
  role: 'chat'
}

const RECENT_SESSION: BotLiveSessionRow = {
  sessionId: 'r2000000-recent',
  title: 'Incident review',
  workspaceId: 'workspace-e',
  workspaceName: 'Ops',
  projectId: 'project-4',
  projectName: 'Ops',
  status: 'working',
  provider: 'codex',
  activityAt: NOW - 15 * 60_000,
  role: 'coordinator',
  teamName: 'Ops'
}

const ORDER_SESSIONS: BotLiveSessionRow[] = [
  SELF_SESSION,
  PINNED_SESSION,
  RECENT_SESSION,
  CURRENT_SESSION,
  SAME_PROJECT_SESSION,
  OTHER_PROJECT_SESSION
]

const DUPLICATE_SESSIONS: BotLiveSessionRow[] = [
  SELF_SESSION,
  CURRENT_SESSION,
  DUPLICATE_SESSION,
  SAME_PROJECT_SESSION,
  UNNAMED_SESSION
]

const PREFERENCES: LiveSessionPreferences = {
  'p1000000-pinned': { pinned: true },
  'b5000000-release': { alias: 'Release cut' }
}

const RECENT_KEYS = ['live-session:r2000000-recent']
const EMPTY_MENTIONS: readonly NativeChatRoomMention[] = []

type SceneProps = {
  width?: number
  sessions?: readonly BotLiveSessionRow[]
  preferences?: LiveSessionPreferences
  recentKeys?: readonly string[]
  currentWorkspaceId?: string | null
  excludeSessionId?: string | null
  extraMentions?: readonly NativeChatRoomMention[]
  withFiles?: boolean
  recentCount?: number
  query?: string
  groupDrill?: NativeChatMentionGroupDrill
  files?: string[]
}

function Scene({
  sessions = ORDER_SESSIONS,
  preferences = PREFERENCES,
  recentKeys = RECENT_KEYS,
  currentWorkspaceId = 'workspace-a',
  excludeSessionId = 's0000000-self',
  extraMentions = EMPTY_MENTIONS,
  withFiles = true,
  recentCount = 0,
  query = '',
  groupDrill,
  files: filesOverride
}: SceneProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mentions = useMemo(
    () => [
      ...extraMentions,
      ...buildBotLiveSessionMentions({
        hostId: 'local',
        sessions,
        preferences,
        recentKeys,
        currentWorkspaceId,
        excludeSessionId,
        translate: (key, fallback, values) => t(key, fallback, values),
        intlLocale,
        now: NOW
      })
    ],
    [
      currentWorkspaceId,
      excludeSessionId,
      extraMentions,
      intlLocale,
      preferences,
      recentKeys,
      sessions,
      t
    ]
  )
  const ranked = useMemo(
    () => (query ? rankNativeChatRoomMembers(mentions, query, recentKeys) : null),
    [mentions, query, recentKeys]
  )
  const room = useMemo(
    () => ({
      replies: undefined,
      mentions,
      placeholder: 'Ask @',
      withFiles,
      unavailable: [],
      recentCount: query ? 0 : recentCount,
      query,
      ...(ranked ? { matches: ranked.matches } : {}),
      ...(groupDrill ? { groups: { drill: groupDrill } } : {})
    }),
    [groupDrill, mentions, query, ranked, recentCount, withFiles]
  )
  const files = useMemo(() => {
    if (filesOverride) {
      return filesOverride
    }
    if (groupDrill) {
      return []
    }
    const orderingRoom = {
      mentions,
      placeholder: 'Ask @',
      ...(withFiles ? { withFiles: true as const } : {})
    }
    if (query) {
      const ordered = orderNativeChatMentionValues(
        ranked?.matches.filter((match) => !match.unavailable).map((match) => match.value) ?? [],
        orderingRoom
      )
      const fileRows =
        withFiles && 'README.md'.toLowerCase().includes(query.toLowerCase()) ? ['README.md'] : []
      return [...ordered, ...fileRows]
    }
    return [
      ...orderNativeChatMentionValues(
        mentions.map((mention) => nativeChatMentionValue(mention)),
        orderingRoom
      ),
      ...(withFiles ? ['README.md'] : [])
    ]
  }, [filesOverride, groupDrill, mentions, query, ranked, withFiles])
  return (
    <div
      className="native-chat-appearance bg-chat-canvas p-4 pt-[380px]"
      style={nativeChatAppearanceStyle({})}
    >
      <NativeChatRoomContext.Provider value={room}>
        <div className="relative">
          <NativeChatMentionMenu
            mention={{ files, loading: false, failed: false }}
            activeIndex={0}
            listboxId="mention-groups"
            onChoose={() => {}}
            onHover={() => {}}
          />
          <div className="rounded-xl border border-chat-composer-border bg-chat-composer-surface px-3 py-3 text-sm">
            Ask @
          </div>
        </div>
      </NativeChatRoomContext.Provider>
    </div>
  )
}

const scene = (props: SceneProps, language: 'en' | 'zh' = 'en') =>
  defineFixture({
    width: props.width ?? 560,
    render: () => <Scene {...props} />,
    interact: async () => {
      await setRendererUiLanguage(language)
    }
  })

export const groups = scene({
  sessions: [SELF_SESSION, CURRENT_SESSION],
  extraMentions: BOT_AND_GROUP_MENTIONS
})

export const groupsZh = scene(
  {
    width: 320,
    sessions: [SELF_SESSION, CURRENT_SESSION],
    extraMentions: BOT_AND_GROUP_MENTIONS
  },
  'zh'
)

export const groupRoom = scene({
  sessions: [SELF_SESSION, CURRENT_SESSION],
  extraMentions: GROUP_ROOM_MENTIONS,
  withFiles: false
})

export const groupRecipients = scene({
  files: [],
  groupDrill: (() => {
    const selectedKeys = ['local:perf']
    const drill: NativeChatMentionGroupDrill = {
      open: { groupKey: 'bot-group:group-1', group: GROUP, filter: '' },
      activeIndex: 2,
      setActiveIndex: () => {},
      options: nativeChatGroupMentionOptions(GROUP, '', selectedKeys),
      selectedKeys,
      enter: () => {},
      back: () => {},
      pickOption: () => {},
      onKey: () => false
    }
    return drill
  })()
})

export const liveSessionsOrder = scene({
  sessions: ORDER_SESSIONS,
  withFiles: false
})

export const liveSessionsOrderZh = scene(
  {
    width: 320,
    sessions: ORDER_SESSIONS,
    withFiles: false
  },
  'zh'
)

export const liveSessionsDuplicateZh = scene(
  {
    width: 320,
    sessions: DUPLICATE_SESSIONS,
    withFiles: false
  },
  'zh'
)

export const liveSessionsSearchAliasZh = scene(
  {
    width: 320,
    sessions: ORDER_SESSIONS,
    query: 'release cut',
    withFiles: false
  },
  'zh'
)

export const liveSessionsSearchOriginalZh = scene(
  {
    width: 320,
    sessions: ORDER_SESSIONS,
    query: 'ship release',
    withFiles: false
  },
  'zh'
)
