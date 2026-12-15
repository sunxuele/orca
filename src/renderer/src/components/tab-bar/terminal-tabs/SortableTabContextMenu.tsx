import {
  Copy,
  CopyX,
  Pencil,
  Pin,
  PinOff,
  SquareTerminal,
  Star,
  StarOff,
  Timer,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuContent
} from '@/components/ui/context-menu'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { useAppStore } from '../../../store/index'
import { formatShortcutLabel, useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useTranslate } from '@/i18n/use-translate'
import { TerminalTabSplitMenuSection } from '../pane-actions/TerminalTabSplitMenuSection'
import { TabSessionSurfaceSwitchMenuItems } from '../session-actions/TabSessionSurfaceSwitchMenuItems'
import type { NativeChatTabSession } from '../session-actions/tab-session-history-switch'
import { CopyTabIdMenuItem } from '../pane-actions/CopyTabIdMenuItem'
import { useAllowAutoClose } from './use-allow-auto-close'
import { CloseSplitPaneMenuItem } from '../pane-actions/CloseSplitPaneMenuItem'
import { TabColorPickerRow } from './TabColorPickerRow'
import type { LiveSessionTabInfo } from './sortable-tab-props'
import {
  liveSessionReferenceLabel,
  setLiveSessionAlias,
  setLiveSessionPinned,
  useLiveSessionPreferences
} from '@/lib/agent-session/live-session-preferences'
import { botLiveSessionMentionToken } from '../../../../../shared/bots/bot-live-session-mention'

type SortableTabContextMenuProps = {
  tab: Pick<TerminalTab, 'id' | 'worktreeId' | 'color'>
  unifiedTabId: string
  groupId: string
  isActive: boolean
  open: boolean
  tabCount: number
  hasTabsToRight: boolean
  hasTabsToLeft: boolean
  isPinned: boolean
  /** See `SortableTabProps.closable`. */
  closable?: boolean
  /** See `SortableTabProps.canPin`. */
  canPin?: boolean
  /** See `SortableTabProps.canContinueInTerminal`. */
  canContinueInTerminal?: boolean
  onSessionSwitchComplete?: () => void
  sessionSwitchOpening?: number | null
  onActivate: (tabId: string) => void
  onClose: (tabId: string) => void
  onCloseOthers: (tabId: string) => void
  onCloseToRight: (tabId: string) => void
  onCloseToLeft: (tabId: string) => void
  onCloseSplitPane?: () => void
  onRenameOpen: () => void
  onSetTabColor: (tabId: string, color: string | null) => void
  onTogglePin: () => void
  /** Only terminal-backed agent tabs can switch view; structured chats have no terminal beneath them. */
  canToggleViewMode?: boolean
  /** Select the destination label/icon from the tab’s current chat/terminal view. */
  isChatView?: boolean
  onToggleViewMode?: () => void
  canSplitTerminal?: boolean
  nativeChat?: NativeChatTabSession
  /** Set for native chat tabs: alias/frequent/copy reference actions. */
  liveSession?: LiveSessionTabInfo
  onEditLiveSessionAlias?: () => void
}

export function SortableTabContextMenu({
  tab,
  unifiedTabId,
  groupId,
  isActive,
  open,
  tabCount,
  isPinned,
  closable = true,
  canPin = true,
  canContinueInTerminal = true,
  onSessionSwitchComplete,
  sessionSwitchOpening,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseSplitPane,
  onRenameOpen,
  onSetTabColor,
  onTogglePin,
  canToggleViewMode = false,
  isChatView = false,
  onToggleViewMode,
  canSplitTerminal = true,
  nativeChat,
  liveSession,
  onEditLiveSessionAlias
}: SortableTabContextMenuProps): React.JSX.Element {
  const t = useTranslate()
  const keybindings = useAppStore((state) => state.keybindings)
  const livePreferences = useLiveSessionPreferences(liveSession?.hostId ?? null)
  const livePreference = liveSession ? livePreferences[liveSession.sessionId] : undefined
  const liveAlias = livePreference?.alias?.trim() || undefined
  const livePinned = livePreference?.pinned === true
  const canClose = closable && !isPinned
  const splitRightShortcut = formatShortcutLabel('terminal.splitRight', keybindings)
  const splitDownShortcut = formatShortcutLabel('terminal.splitDown', keybindings)

  const closeShortcut = useOptionalShortcutLabel('tab.close')
  const renameShortcut = useOptionalShortcutLabel('tab.rename')
  // Keep the route back from chat even while switching terminals into chat is disabled.
  const showTerminalViewSwitch = canToggleViewMode && isChatView && onToggleViewMode !== undefined

  // Shown only on an orchestration worker the user kept open; returns it to auto-close.
  const onAllowAutoClose = useAllowAutoClose({
    open,
    tabId: tab.id,
    worktreeId: tab.worktreeId,
    sessionId: nativeChat?.sessionId
  })

  const copyLiveSessionReference = async (): Promise<void> => {
    if (!liveSession) {
      return
    }
    const title = liveSessionReferenceLabel(
      liveSession.workspaceName,
      liveAlias ?? liveSession.title,
      liveSession.sessionId,
      true
    )
    try {
      await window.api.ui.writeClipboardText(
        botLiveSessionMentionToken({ sessionId: liveSession.sessionId, title })
      )
      toast.success(
        t('components.liveSessionIdentity.referenceCopied', 'Conversation reference copied')
      )
    } catch {
      toast.error(
        t(
          'components.liveSessionIdentity.referenceCopyFailed',
          'Could not copy conversation reference'
        )
      )
    }
  }

  return (
    <ContextMenuContent animation="none" className="max-w-[calc(100vw-1rem)] whitespace-nowrap">
      <TerminalTabSplitMenuSection
        unifiedTabId={unifiedTabId}
        groupId={groupId}
        tabId={tab.id}
        isActive={isActive}
        onActivate={onActivate}
        splitRightShortcut={splitRightShortcut}
        splitDownShortcut={splitDownShortcut}
        showTerminalSplit={canSplitTerminal}
      />
      {showTerminalViewSwitch ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={onToggleViewMode}>
            <SquareTerminal className="size-3.5 shrink-0" />
            {t(
              'components.tab.bar.SortableTabContextMenu.switchToTerminalView',
              'Continue in terminal'
            )}
          </ContextMenuItem>
        </>
      ) : null}
      {/* Moving a chat to the terminal retires its tab, so a tab that stays open cannot move. */}
      {closable && canContinueInTerminal ? (
        <TabSessionSurfaceSwitchMenuItems
          key={sessionSwitchOpening}
          tab={tab}
          nativeChat={nativeChat}
          leadingSeparator={!showTerminalViewSwitch}
          onComplete={onSessionSwitchComplete}
        />
      ) : null}
      <ContextMenuSeparator />
      {closable && (canPin || isPinned) ? (
        <ContextMenuItem onSelect={onTogglePin}>
          {isPinned ? (
            <PinOff className="size-3.5 shrink-0" />
          ) : (
            <Pin className="size-3.5 shrink-0" />
          )}
          {isPinned
            ? t('auto.components.tab.bar.SortableTabContextMenu.417722e9c2', 'Unpin Tab')
            : t('auto.components.tab.bar.SortableTabContextMenu.60f958ec75', 'Pin Tab')}
        </ContextMenuItem>
      ) : null}
      {onAllowAutoClose ? (
        <ContextMenuItem onSelect={onAllowAutoClose}>
          <Timer className="size-3.5 shrink-0" />
          {t('components.tab.bar.SortableTabContextMenu.allowAutoClose', 'Allow Auto-Close')}
        </ContextMenuItem>
      ) : null}
      <CopyTabIdMenuItem
        menuKind="context"
        reference={{
          unifiedTabId,
          kind: nativeChat ? 'chat' : 'terminal',
          terminalTabId: nativeChat ? null : tab.id,
          orcaSessionId: nativeChat?.sessionId ?? null
        }}
      />
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => canClose && onClose(tab.id)} disabled={!canClose}>
        <X className="size-3.5" />
        {t('auto.components.tab.bar.SortableTabContextMenu.89359a36f7', 'Close')}
        {closeShortcut ? <ContextMenuShortcut>{closeShortcut}</ContextMenuShortcut> : null}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => onCloseOthers(tab.id)} disabled={tabCount <= 1}>
        <CopyX className="size-3.5" />
        {t('auto.components.tab.bar.SortableTabContextMenu.8d16f9cd30', 'Close Others')}
      </ContextMenuItem>
      <CloseSplitPaneMenuItem menuKind="context" onCloseSplitPane={onCloseSplitPane} />
      <ContextMenuSeparator />
      {closable ? (
        <ContextMenuItem onSelect={onRenameOpen}>
          <Pencil className="size-3.5" />
          {t('auto.components.tab.bar.SortableTabContextMenu.2f697b3c31', 'Change Title')}
          {renameShortcut ? <ContextMenuShortcut>{renameShortcut}</ContextMenuShortcut> : null}
        </ContextMenuItem>
      ) : null}
      {liveSession ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={onEditLiveSessionAlias}>
            <Pencil className="size-3.5 shrink-0" />
            {liveAlias
              ? t('components.liveSessionIdentity.editAlias', 'Edit Reference Alias…')
              : t('components.liveSessionIdentity.setAlias', 'Set Reference Alias…')}
          </ContextMenuItem>
          {liveAlias ? (
            <ContextMenuItem
              onSelect={() => setLiveSessionAlias(liveSession.hostId, liveSession.sessionId, '')}
            >
              <X className="size-3.5 shrink-0" />
              {t('components.liveSessionIdentity.clearAlias', 'Clear Reference Alias')}
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem
            onSelect={() =>
              setLiveSessionPinned(liveSession.hostId, liveSession.sessionId, !livePinned)
            }
          >
            {livePinned ? (
              <StarOff className="size-3.5 shrink-0" />
            ) : (
              <Star className="size-3.5 shrink-0" />
            )}
            {livePinned
              ? t(
                  'components.liveSessionIdentity.unpinFromFrequent',
                  'Unpin from Frequent Conversations'
                )
              : t('components.liveSessionIdentity.pinToFrequent', 'Pin to Frequent Conversations')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void copyLiveSessionReference()}>
            <Copy className="size-3.5 shrink-0" />
            {t('components.liveSessionIdentity.copyReference', 'Copy Conversation Reference')}
          </ContextMenuItem>
        </>
      ) : null}
      <TabColorPickerRow
        selectedColor={tab.color}
        onSelectColor={(color) => onSetTabColor(tab.id, color)}
      />
    </ContextMenuContent>
  )
}
