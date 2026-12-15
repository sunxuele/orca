// A bot group's recipients inside the `@` list: default, everyone, or a multi-select member list.
import { Check, ChevronLeft, CornerDownLeft, Users } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PickerOptionButton, PickerStatus } from './NativeChatPickerParts'
import type {
  NativeChatGroupMentionOption,
  NativeChatMentionGroupDrill
} from './use-native-chat-mention-group-drill'

function optionKey(option: NativeChatGroupMentionOption): string {
  return option.kind === 'member' ? `member:${option.member.key}` : option.kind
}

export function NativeChatMentionGroupList({
  drill,
  listboxId,
  activeItemRef
}: {
  drill: NativeChatMentionGroupDrill
  listboxId: string
  activeItemRef: React.MutableRefObject<HTMLButtonElement | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  const open = drill.open
  if (!open) {
    return null
  }
  const { group, filter } = open
  const filtering = filter.trim() !== ''
  const memberCount = drill.options.filter((option) => option.kind === 'member').length
  const emptyText =
    group.members.length === 0
      ? t('bots.groupMention.noMembers', 'No members in this group')
      : filtering && memberCount === 0
        ? t('bots.groupMention.noMatches', 'No members match "{{query}}"', {
            query: filter.trim()
          })
        : null
  const selectedText =
    drill.selectedKeys.length > 0
      ? t('bots.groupMention.selectedCount', '{{count}} selected', {
          count: drill.selectedKeys.length
        })
      : ''
  return (
    <>
      <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-inherit px-1 pt-1">
        <button
          type="button"
          tabIndex={-1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={drill.back}
          aria-label={t('bots.groupMention.back', 'Back to groups')}
          className="flex w-full items-center rounded-md px-1.5 py-1 text-left text-xs hover:bg-accent hover:text-accent-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronLeft aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span
              aria-hidden
              className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
            >
              {group.icon ?? <Users className="size-4" />}
            </span>
            <span className="min-w-0 truncate font-medium">{group.name}</span>
          </span>
        </button>
      </div>
      {drill.options.map((option, index) => (
        <PickerOptionButton
          key={optionKey(option)}
          id={`${listboxId}-option-${index}`}
          selected={index === drill.activeIndex}
          activeItemRef={activeItemRef}
          onChoose={() => drill.pickOption(option)}
        >
          {option.kind === 'default' ? (
            <>
              <span
                aria-hidden
                className="flex h-5 w-4 shrink-0 items-center justify-center text-muted-foreground"
              >
                <CornerDownLeft className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {t('bots.groupMention.default', 'Group default')}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </>
          ) : option.kind === 'everyone' ? (
            <>
              <span
                aria-hidden
                className="flex h-5 w-4 shrink-0 items-center justify-center text-muted-foreground"
              >
                <Users className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {t('bots.groupMention.everyone', 'Everyone')}
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground">{`@${option.id}`}</span>
            </>
          ) : option.kind === 'member' ? (
            <>
              <span aria-hidden className="flex h-5 w-4 shrink-0 items-center justify-center">
                {option.member.icon ?? (
                  <Users className="size-3.5 shrink-0 text-muted-foreground" />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.member.name}</span>
              <Check
                aria-hidden
                className={cn('mt-0.5 size-3.5 shrink-0', option.selected ? '' : 'invisible')}
              />
            </>
          ) : (
            <>
              <span
                aria-hidden
                className="flex h-5 w-4 shrink-0 items-center justify-center text-muted-foreground"
              >
                <Check className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {t('bots.groupMention.insertSelected', 'Mention selected ({{count}})', {
                  count: option.count
                })}
              </span>
            </>
          )}
        </PickerOptionButton>
      ))}
      {emptyText ? <PickerStatus>{emptyText}</PickerStatus> : null}
      <div aria-live="polite" className="sr-only">
        {emptyText ?? selectedText}
      </div>
    </>
  )
}
