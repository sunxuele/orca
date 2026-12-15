import { useMemo } from 'react'
import { Users } from 'lucide-react'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { BotAvatarTile } from '../../../bots/BotAvatar'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import type {
  NativeChatBotGroupMention,
  NativeChatRoomMention
} from '../native-chat-composer-types'
import { NativeChatMentionMenu } from './NativeChatAutocompleteMenus'
import {
  nativeChatGroupMentionOptions,
  type NativeChatMentionGroupDrill
} from './use-native-chat-mention-group-drill'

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

const SESSION: NativeChatRoomMention = {
  name: 'Ship release',
  key: 'live-session:session-1',
  recentKey: 'live-session:session-1',
  icon: avatar('🛠'),
  note: 'orca · Working',
  detail: 'orca Working'
}

const MENTIONS: NativeChatRoomMention[] = [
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
  },
  SESSION
]

// A group room's own members use `bot-group:` keys without group metadata; they stay Bot rows.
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
  },
  SESSION
]

const DEFAULT_FILES = ['perf', 'bot-group:group-1', 'live-session:session-1', 'README.md']

function Scene({
  files = DEFAULT_FILES,
  mentions = MENTIONS,
  withFiles = true,
  recentCount = 0,
  groupDrill
}: {
  files?: string[]
  mentions?: readonly NativeChatRoomMention[]
  withFiles?: boolean
  recentCount?: number
  groupDrill?: NativeChatMentionGroupDrill
}): React.JSX.Element {
  const room = useMemo(
    () => ({
      replies: null,
      mentions,
      withFiles,
      unavailable: [],
      recentCount,
      query: '',
      ...(groupDrill ? { groups: { drill: groupDrill } } : {})
    }),
    [groupDrill, mentions, recentCount, withFiles]
  )
  return (
    <div
      className="native-chat-appearance bg-chat-canvas p-4 pt-[300px]"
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

const scene = (props: React.ComponentProps<typeof Scene>, language: 'en' | 'zh' = 'en') =>
  defineFixture({
    width: 560,
    render: () => <Scene {...props} />,
    interact: async () => {
      await setRendererUiLanguage(language)
    }
  })

export const groups = scene({})

export const groupsZh = scene({}, 'zh')

export const recentWithSessions = scene({ recentCount: 2 })

export const groupRoom = scene({
  files: ['bot-group:local:perf', 'bot-group:everyone', 'live-session:session-1'],
  mentions: GROUP_ROOM_MENTIONS,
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
