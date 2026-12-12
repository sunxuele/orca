import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { NativeChatComposerTabStrip } from './composer/controls/NativeChatComposerTabStrip'

/** The members a coordinator chat waits on, on the composer's edge like the thread goal. */
export function ProjectAgentTeamWaiting({
  members
}: {
  members: readonly string[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  if (members.length === 0) {
    return null
  }
  const names = new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(members)
  return (
    <NativeChatComposerTabStrip layout="row" data-native-chat-team-waiting="">
      <span role="status" aria-live="polite" className="contents">
        <LoadingSpinner className="mt-1 size-3.5" />
        <p className="min-w-0 flex-1 truncate py-0.5">
          {t('project.agentTeam.waiting', 'Waiting for {{members}} to run', { members: names })}
        </p>
      </span>
    </NativeChatComposerTabStrip>
  )
}
