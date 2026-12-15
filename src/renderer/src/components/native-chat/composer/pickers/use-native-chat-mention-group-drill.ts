// A bot group opened from the workspace chat's `@` list: its recipients are chosen one level down
// and become native `@Member` / `@everyone` text after the group reference.
import { useCallback, useMemo, useState, type KeyboardEvent } from 'react'
import { botGroupChatMentionToken } from '../../../../../../shared/bots/bot-group-chat-mention'
import type {
  NativeChatBotGroupMention,
  NativeChatBotGroupMentionMember
} from '../native-chat-composer-types'

export type NativeChatGroupMentionOption =
  | { kind: 'default'; id: 'default'; description: string }
  | { kind: 'everyone'; id: 'everyone' }
  | {
      kind: 'member'
      id: string
      member: NativeChatBotGroupMentionMember
      selected: boolean
    }
  | { kind: 'insert'; id: 'insert'; count: number }

/** The group's pickable recipients for a typed filter; selected members get one insert row. */
export function nativeChatGroupMentionOptions(
  group: NativeChatBotGroupMention,
  filter: string,
  selectedKeys: readonly string[]
): NativeChatGroupMentionOption[] {
  const selected = new Set(selectedKeys)
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const members = group.members.filter((member) => {
    if (words.length === 0) {
      return true
    }
    const name = member.name.toLowerCase()
    return words.every((word) => name.includes(word))
  })
  const options: NativeChatGroupMentionOption[] = [
    { kind: 'default', id: 'default', description: group.defaultLabel },
    { kind: 'everyone', id: 'everyone' },
    ...members.map((member) => ({
      kind: 'member' as const,
      id: member.key,
      member,
      selected: selected.has(member.key)
    }))
  ]
  if (selected.size > 0) {
    options.push({ kind: 'insert', id: 'insert', count: selected.size })
  }
  return options
}

export type NativeChatMentionGroupDrill = {
  open: { groupKey: string; group: NativeChatBotGroupMention; filter: string } | null
  activeIndex: number
  setActiveIndex: (index: number) => void
  options: readonly NativeChatGroupMentionOption[]
  selectedKeys: readonly string[]
  enter: (groupKey: string) => void
  back: () => void
  pickOption: (option: NativeChatGroupMentionOption) => void
  onKey: (event: KeyboardEvent<HTMLElement>) => boolean
}

type GroupDrillAt = {
  groupKey: string
  /** Where the `@` starts: a pick replaces from here to the caret. */
  from: number
  /** The caret when the group opened; the filter is the text after it. */
  at: number
  /** The text before `at`, which must stay as it was for the list to stay open. */
  before: string
}

const EMPTY_KEYS: readonly string[] = []

export function useNativeChatMentionGroupDrill({
  draft,
  caret,
  mentionOpen,
  mentionQuery,
  complete,
  groupOf
}: {
  draft: string
  caret: number
  mentionOpen: boolean
  mentionQuery?: string | null
  /** Replaces `from` to the caret with the group reference and any native recipients. */
  complete: (from: number, token: string) => void
  groupOf: (value: string) => NativeChatBotGroupMention | undefined
}): NativeChatMentionGroupDrill {
  const [drill, setDrill] = useState<GroupDrillAt | null>(null)
  const [selected, setSelected] = useState<{ groupKey: string; keys: readonly string[] } | null>(
    null
  )
  const [moved, setMoved] = useState<{ key: string; index: number } | null>(null)
  const typed = drill ? draft.slice(drill.at, caret) : ''
  const live =
    drill !== null && caret >= drill.at && draft.startsWith(drill.before) && !typed.includes('\n')
      ? drill
      : null
  const group = live ? groupOf(live.groupKey) : undefined
  if (drill !== null && (live === null || group === undefined)) {
    setDrill(null)
  }
  const openGroupKey = live && group ? live.groupKey : null
  const filter = live && group ? typed : ''
  const selectedKeys = selected?.groupKey === openGroupKey ? selected.keys : EMPTY_KEYS
  const options = useMemo(
    () => (group ? nativeChatGroupMentionOptions(group, filter, selectedKeys) : []),
    [group, filter, selectedKeys]
  )
  const listKey = openGroupKey ? `${openGroupKey}\n${filter}` : ''
  const activeIndex = moved?.key === listKey ? moved.index : 0
  const setActiveIndex = useCallback(
    (index: number) => setMoved({ key: listKey, index }),
    [listKey]
  )
  const open = useMemo(
    () => (live && group ? { groupKey: live.groupKey, group, filter } : null),
    [live, group, filter]
  )

  const enter = useCallback(
    (groupKey: string) => {
      if (!mentionOpen && mentionQuery == null) {
        return
      }
      const query = mentionQuery ?? draft.slice(0, caret).match(/@(\S*)$/)?.[1] ?? ''
      setSelected(null)
      setMoved(null)
      setDrill({
        groupKey,
        from: caret - query.length - 1,
        at: caret,
        before: draft.slice(0, caret)
      })
    },
    [caret, draft, mentionOpen, mentionQuery]
  )

  const back = useCallback(() => {
    setDrill(null)
    setSelected(null)
    setMoved(null)
  }, [])

  const toggleMember = useCallback(
    (memberKey: string) => {
      if (!live) {
        return
      }
      const groupKey = live.groupKey
      setSelected((current) => {
        const keys = current?.groupKey === groupKey ? current.keys : []
        return {
          groupKey,
          keys: keys.includes(memberKey)
            ? keys.filter((key) => key !== memberKey)
            : [...keys, memberKey]
        }
      })
    },
    [live]
  )

  const completeGroup = useCallback(
    (suffix: string) => {
      if (!live || !group) {
        return
      }
      const token = botGroupChatMentionToken({
        id: group.id,
        name: group.name,
        revision: group.revision
      })
      const text = suffix ? `${token} ${suffix}` : token
      setDrill(null)
      setSelected(null)
      setMoved(null)
      complete(live.from, text)
    },
    [complete, group, live]
  )

  const pickOption = useCallback(
    (option: NativeChatGroupMentionOption) => {
      if (!live || !group) {
        return
      }
      switch (option.kind) {
        case 'member':
          toggleMember(option.member.key)
          return
        case 'default':
          completeGroup('')
          return
        case 'everyone':
          completeGroup('@everyone')
          return
        case 'insert': {
          const mentions = group.members
            .filter((member) => selectedKeys.includes(member.key))
            .map((member) => `@${member.name}`)
            .join(' ')
          if (mentions) {
            completeGroup(mentions)
          }
          break
        }
      }
    },
    [completeGroup, group, live, selectedKeys, toggleMember]
  )

  const onKey = useCallback(
    (event: KeyboardEvent<HTMLElement>): boolean => {
      if (!live || !group) {
        return false
      }
      const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
      switch (event.key) {
        case 'ArrowDown':
        case 'ArrowUp':
          event.preventDefault()
          if (options.length > 0) {
            const step = event.key === 'ArrowDown' ? 1 : -1
            setActiveIndex((activeIndex + step + options.length) % options.length)
          }
          return true
        case 'Enter':
        case 'Tab': {
          if (event.shiftKey) {
            return false
          }
          event.preventDefault()
          const chosen = options[Math.min(activeIndex, options.length - 1)]
          if (chosen) {
            pickOption(chosen)
          }
          return true
        }
        case 'Escape':
          event.preventDefault()
          back()
          return true
        case 'ArrowLeft':
        case 'Backspace':
          if (filter !== '' || !plain) {
            return false
          }
          event.preventDefault()
          back()
          return true
        default:
          return false
      }
    },
    [activeIndex, back, filter, group, live, options, pickOption, setActiveIndex]
  )

  return {
    open,
    activeIndex,
    setActiveIndex,
    options,
    selectedKeys,
    enter,
    back,
    pickOption,
    onKey
  }
}
