import { useCallback, useMemo, type KeyboardEvent } from 'react'
import type {
  NativeChatBotGroupMention,
  NativeChatComposerRoom
} from '../native-chat-composer-types'
import { nativeChatGroupMentionOf } from './native-chat-mention-groups'
import {
  useNativeChatMentionGroupDrill,
  type NativeChatMentionGroupDrill
} from './use-native-chat-mention-group-drill'

/** The workspace `@` list's bot-group drill: open state, option values, and its keyboard entry. */
export function useNativeChatMentionGroupSelection({
  room,
  draft,
  caret,
  mentionOpen,
  mentionQuery,
  complete
}: {
  room: NativeChatComposerRoom | undefined
  draft: string
  caret: number
  mentionOpen: boolean
  mentionQuery?: string | null
  complete: (from: number, token: string) => void
}): {
  groupOf: (value: string) => NativeChatBotGroupMention | undefined
  drill: NativeChatMentionGroupDrill
  open: boolean
  optionValues: string[]
  enterHighlighted: (event: KeyboardEvent<HTMLElement>, value: string | null) => boolean
} {
  const groupOf = useCallback((value: string) => nativeChatGroupMentionOf(room, value), [room])
  const drill = useNativeChatMentionGroupDrill({
    draft,
    caret,
    mentionOpen,
    mentionQuery,
    complete,
    groupOf
  })
  const open = drill.open !== null
  const optionValues = useMemo(() => drill.options.map((option) => option.id), [drill.options])
  const enterHighlighted = useCallback(
    (event: KeyboardEvent<HTMLElement>, value: string | null) => {
      if (
        value === null ||
        !groupOf(value) ||
        event.key !== 'ArrowRight' ||
        event.shiftKey ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey
      ) {
        return false
      }
      event.preventDefault()
      drill.enter(value)
      return true
    },
    [drill, groupOf]
  )
  return { groupOf, drill, open, optionValues, enterHighlighted }
}
