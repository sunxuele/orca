import type { Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { TeamStepHistoryEntry } from '../../../../../shared/orchestration/team-dashboard-plans'

const HISTORY_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
}

export function historyTimes(
  entry: TeamStepHistoryEntry,
  intlLocale: string,
  t: Translate
): { label: string; iso: string; text: string }[] {
  const format = uiDateTimeFormat(HISTORY_TIME_FORMAT, intlLocale)
  const fields = [
    { label: t('dashboardPopout.teamTasks.history.assignedAt', 'Assigned'), iso: entry.assignedAt },
    { label: t('dashboardPopout.teamTasks.history.startedAt', 'Started'), iso: entry.startedAt },
    {
      label: t('dashboardPopout.teamTasks.history.reportedAt', 'Reported'),
      iso: entry.reportedAt
    },
    { label: t('dashboardPopout.teamTasks.history.reviewedAt', 'Reviewed'), iso: entry.reviewedAt }
  ]
  return fields.flatMap(({ label, iso }) => {
    if (!iso) {
      return []
    }
    const date = new Date(iso)
    return Number.isNaN(date.getTime()) ? [] : [{ label, iso, text: format.format(date) }]
  })
}
