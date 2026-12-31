import type React from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  AiVaultSearchSort,
  AiVaultSort
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  aiVaultBrowseSortMenu,
  aiVaultSearchSortMenu,
  type AiVaultSortMenu
} from '../scope/ai-vault-sort-options'

/** 按当前视图显示结果数量和可用排序。 */
export function AiVaultHistoryResultsBar({
  searching,
  shown,
  loaded,
  browse,
  search
}: {
  searching: boolean
  shown: number
  loaded: number
  browse: { sort: AiVaultSort; onChange: (sort: AiVaultSort) => void }
  search: { sort: AiVaultSearchSort; onChange: (sort: AiVaultSearchSort) => void }
}): React.JSX.Element | null {
  const t = useTranslate()
  if (searching) {
    return shown > 0 ? (
      <AiVaultSessionListBar
        label={aiVaultResultCountLabel(shown, t)}
        value={search.sort}
        menu={aiVaultSearchSortMenu(t)}
        onChange={search.onChange}
      />
    ) : null
  }
  return loaded > 0 ? (
    <AiVaultSessionListBar
      label={aiVaultSessionCountLabel(shown, loaded, t)}
      value={browse.sort}
      menu={aiVaultBrowseSortMenu(t)}
      onChange={browse.onChange}
    />
  ) : null
}

/** Left-hand label while searching: how many hits the list is showing. */
export function aiVaultResultCountLabel(count: number, t: Translate = translate): string {
  return t('sessionSearch.panel.resultCount', '{{count}} results', {
    count,
    defaultValue_one: '{{count}} result'
  })
}

/** Left-hand label while browsing: the count, and how much of the scan filters hid. */
export function aiVaultSessionCountLabel(
  shown: number,
  loaded: number,
  t: Translate = translate
): string {
  if (shown !== loaded) {
    return t('sessionSearch.panel.sessionsShownOfLoaded', '{{shown}} of {{count}} sessions', {
      shown,
      count: loaded,
      defaultValue_one: '{{shown}} of {{count}} session'
    })
  }
  return t('sessionSearch.panel.sessionCount', '{{count}} sessions', {
    count: shown,
    defaultValue_one: '{{count}} session'
  })
}

/** Report the visible count and current sort together, with one sort control. */
export function AiVaultSessionListBar<Value extends string>({
  label,
  value,
  menu,
  onChange
}: {
  label: string
  value: Value
  menu: AiVaultSortMenu<Value>
  onChange: (value: Value) => void
}): React.JSX.Element {
  const selected = menu.options.find((option) => option.value === value)
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-y border-sidebar-border bg-sidebar-accent/60 pl-3 pr-1.5">
      <span className="min-w-0 flex-1 truncate text-xs font-semibold tabular-nums text-foreground">
        {label}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            aria-label={menu.ariaLabel(selected?.label ?? '')}
          >
            {selected?.label}
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-0">
          <DropdownMenuRadioGroup
            value={value}
            // Radix hands back a bare string; the option list is what narrows it.
            onValueChange={(next) => {
              const picked = menu.options.find((option) => option.value === next)
              if (picked) {
                onChange(picked.value)
              }
            }}
          >
            {menu.options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
