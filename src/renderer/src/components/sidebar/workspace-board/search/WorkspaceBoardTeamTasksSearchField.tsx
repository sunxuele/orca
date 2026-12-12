import React, { useRef } from 'react'
import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'

type WorkspaceBoardTeamTasksSearchFieldProps = {
  query: string
  onQueryChange: (query: string) => void
  onClear: () => void
  /** Escape in an empty field has nothing local to cancel, so it dismisses the board. */
  onClose: () => void
}

/** Team-task counterpart of the workspace search field; the header swaps the two with the view. */
export default function WorkspaceBoardTeamTasksSearchField({
  query,
  onQueryChange,
  onClear,
  onClose
}: WorkspaceBoardTeamTasksSearchFieldProps): React.JSX.Element {
  const t = useTranslate()
  const hasText = query !== ''
  const inputRef = useRef<HTMLInputElement>(null)
  const searchLabel = t('workspaceBoard.search.teamTasks', 'Search team tasks')

  return (
    <div className="relative flex min-w-0 max-w-xs flex-1 items-center">
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        value={query}
        aria-label={searchLabel}
        placeholder={searchLabel}
        density="compact"
        surface="background"
        inset="leadingIcon"
        adornment={hasText ? 'trailing' : 'none'}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          // Leave composition Escape to the IME.
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) {
            return
          }
          event.preventDefault()
          if (hasText) {
            onClear()
            return
          }
          onClose()
        }}
      />
      {hasText ? (
        <div className="absolute right-1 flex items-center">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('workspaceBoard.search.clear', 'Clear search')}
            // Prevent mousedown stealing focus; clearing unmounts this button and would send focus to body.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onClear()
              inputRef.current?.focus()
            }}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ) : null}
    </div>
  )
}
