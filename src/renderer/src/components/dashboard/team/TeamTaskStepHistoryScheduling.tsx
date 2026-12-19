import { Badge } from '@/components/ui/badge'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { historyTimes } from './team-task-history-time'

export function TeamTaskStepSchedulingChange({
  entry,
  step
}: {
  entry: TeamStepHistoryEntry
  step: TeamDashboardStep
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const times = historyTimes(entry, intlLocale, t)
  return (
    <li
      data-team-step-scheduling-entry={entry.attempt}
      data-team-step-scheduling-status={entry.status}
      data-team-step-scheduling-waits-for={step.dependsOn.join(',') || undefined}
      data-team-step-scheduling-reset-by={entry.resetByStepKey ?? undefined}
    >
      <div className="rounded-md border border-border/60 bg-muted/20 p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs font-medium text-foreground">
            {t('dashboardPopout.teamTasks.history.schedulingChange', 'Scheduling change')}
          </span>
          <Badge variant="compactMuted">
            {t('dashboardPopout.teamTasks.history.notDispatched', 'Not dispatched')}
          </Badge>
        </div>
        {times.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-3xs text-muted-foreground">
            {times.map(({ label, iso, text }) => (
              <span key={label}>
                <span>{label}</span> <time dateTime={iso}>{text}</time>
              </span>
            ))}
          </div>
        ) : null}
        {step.dependsOn.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {step.dependsOn.map((dependency) => (
              <Badge key={dependency} variant="referenceLabel">
                {t('dashboardPopout.teamTasks.card.dependsOn', 'Depends on {{key}}', {
                  key: dependency
                })}
              </Badge>
            ))}
          </div>
        ) : null}
        {entry.resetByStepKey ? (
          <p className="mt-1 text-2xs text-muted-foreground">
            {t('dashboardPopout.teamTasks.history.resetByStep', 'Reset by {{key}}', {
              key: entry.resetByStepKey
            })}
          </p>
        ) : null}
        {entry.terminationReason ? (
          <div className="mt-1.5 text-2xs">
            <span className="font-medium text-foreground">
              {t(
                'dashboardPopout.teamTasks.history.terminationReason',
                'Termination / replacement reason'
              )}
            </span>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
              {entry.terminationReason}
            </p>
          </div>
        ) : null}
        {entry.error ? (
          <div className="mt-1.5 text-2xs">
            <span className="font-medium text-destructive">
              {t('dashboardPopout.teamTasks.card.error', 'Error')}
            </span>
            <p className="mt-0.5 whitespace-pre-wrap break-words rounded border border-destructive/25 bg-destructive/5 px-1.5 py-1 text-destructive">
              {entry.error}
            </p>
          </div>
        ) : null}
      </div>
    </li>
  )
}
