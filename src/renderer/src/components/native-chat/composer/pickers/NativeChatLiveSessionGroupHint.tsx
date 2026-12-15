import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { NativeChatLiveSessionGroup } from '../native-chat-composer-types'

function groupLabelOf(group: NativeChatLiveSessionGroup, t: Translate): string {
  switch (group.kind) {
    case 'pinned':
      return t('components.liveSessionMention.groupPinned', 'Pinned')
    case 'recent':
      return t('components.liveSessionMention.groupRecent', 'Recent references')
    case 'current-workspace':
      return t('components.liveSessionMention.groupCurrentWorkspace', 'Current workspace')
    case 'same-project':
      return t('components.liveSessionMention.groupSameProject', 'Other workspaces')
    case 'other-project':
      return t('components.liveSessionMention.groupOtherProjects', 'Other projects')
  }
}

function groupDetailOf(group: NativeChatLiveSessionGroup): string | undefined {
  if (group.kind === 'pinned' || group.kind === 'recent') {
    return undefined
  }
  const workspace = group.workspaceName.trim()
  const project = group.projectName?.trim()
  return workspace && project && project !== workspace
    ? `${workspace} · ${project}`
    : workspace || project
}

/** 存活对话区内的紧凑分组提示；不进入选项索引。 */
export function NativeChatLiveSessionGroupHint({
  group
}: {
  group: NativeChatLiveSessionGroup
}): React.JSX.Element {
  const t = useTranslate()
  const detail = groupDetailOf(group)
  return (
    <div
      data-live-session-group={group.kind}
      title={detail}
      className="min-w-0 truncate px-2 pt-0.5 pb-0.5 text-2xs leading-3 text-muted-foreground"
    >
      <span className="font-semibold uppercase tracking-[0.05em]">{groupLabelOf(group, t)}</span>
      {detail ? <span className="font-normal normal-case">{` ${detail}`}</span> : null}
    </div>
  )
}
