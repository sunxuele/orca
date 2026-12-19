import { ArrowUpRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  TeamDashboardRevealArgs,
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTaskStepHistoryStatusBadge, historyEntryStatus } from './TeamTaskStepHistoryStatus'
import { historyTimes } from './team-task-history-time'
import type { TeamStepHistoryRoundKind } from './team-task-execution'

export function TeamTaskStepHistoryAttempt({
  entry,
  executionNumber,
  kind,
  isCurrent,
  step,
  worktreeId,
  onOpenSession
}: {
  entry: TeamStepHistoryEntry
  executionNumber: number
  kind: TeamStepHistoryRoundKind | null
  isCurrent: boolean
  step: TeamDashboardStep
  worktreeId: string
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const entryStatus = historyEntryStatus(entry, isCurrent)
  const times = historyTimes(entry, intlLocale, t)
  const report = entry.report
  const summary = report?.summary ?? ''
  const artifacts = report?.artifacts ?? []
  const workerSessionId = entry.workerSessionId
  const reviewDuplicated =
    isCurrent &&
    entry.review !== null &&
    step.reviewDecision === entry.review.decision &&
    (step.reviewReason ?? '') === entry.review.reason
  const errorDuplicated = isCurrent && entry.error !== null && entry.error === step.error
  const summaryDuplicated = isCurrent && summary.length > 0 && step.reportSummary === summary

  return (
    <li
      data-team-step-history-entry={executionNumber}
      data-team-step-history-attempt={entry.attempt}
      data-team-step-history-status={entryStatus.status}
      data-team-step-history-kind={kind ?? undefined}
    >
      <div className="rounded-md border border-border/60 bg-background/40 p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs font-medium text-foreground">
            {t('dashboardPopout.teamTasks.history.round', 'Round {{count}}', {
              count: executionNumber
            })}
          </span>
          {kind ? (
            <Badge variant="referenceLabel">
              {kind === 'rework'
                ? t('dashboardPopout.teamTasks.history.rework', 'Rework')
                : t('dashboardPopout.teamTasks.history.rerun', 'Rerun')}
            </Badge>
          ) : null}
          <TeamTaskStepHistoryStatusBadge status={entryStatus} />
          {isCurrent ? (
            <Badge variant="compactOutline">
              {t('dashboardPopout.teamTasks.history.current', 'Current')}
            </Badge>
          ) : null}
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
        {entry.resetByStepKey ? (
          <p className="mt-1 text-2xs text-muted-foreground">
            {t('dashboardPopout.teamTasks.history.resetByStep', 'Reset by {{key}}', {
              key: entry.resetByStepKey
            })}
          </p>
        ) : null}
        {report ? (
          <details className="mt-1.5 text-2xs">
            <summary className="cursor-pointer font-medium text-foreground select-none marker:text-muted-foreground">
              {t('dashboardPopout.teamTasks.card.report', 'Report')}
              <span className="ml-1 font-normal text-muted-foreground">
                {report.outcome === 'succeeded'
                  ? t('dashboardPopout.teamTasks.history.outcomeSucceeded', 'Succeeded')
                  : t('dashboardPopout.teamTasks.history.outcomeFailed', 'Failed')}
              </span>
              {artifacts.length > 0 ? (
                <span className="ml-1 font-normal text-muted-foreground">
                  ·{' '}
                  {t('dashboardPopout.teamTasks.history.artifactCount', '{{count}} artifacts', {
                    count: artifacts.length
                  })}
                </span>
              ) : null}
            </summary>
            <div className="mt-1 space-y-1.5 border-l border-border/60 pl-2">
              {summary && !summaryDuplicated ? (
                <p className="whitespace-pre-wrap break-words text-muted-foreground">{summary}</p>
              ) : null}
              {summaryDuplicated ? (
                <p className="text-muted-foreground">
                  {t('dashboardPopout.teamTasks.history.summaryAbove', 'Summary shown above.')}
                </p>
              ) : null}
              {artifacts.length > 0 ? (
                <div>
                  <p className="font-medium text-foreground">
                    {t('dashboardPopout.teamTasks.history.artifacts', 'Artifacts')}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {artifacts.map((artifact) => (
                      <li key={artifact.path} className="break-words">
                        <span className="font-mono text-foreground/90">{artifact.path}</span>
                        {artifact.description ? (
                          <span className="block text-muted-foreground">
                            {artifact.description}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </details>
        ) : null}
        {entry.error && !errorDuplicated ? (
          <div className="mt-1.5 text-2xs">
            <span className="font-medium text-destructive">
              {t('dashboardPopout.teamTasks.card.error', 'Error')}
            </span>
            <p className="mt-0.5 whitespace-pre-wrap break-words rounded border border-destructive/25 bg-destructive/5 px-1.5 py-1 text-destructive">
              {entry.error}
            </p>
          </div>
        ) : null}
        {entry.review && !reviewDuplicated ? (
          <div className="mt-1.5 text-2xs">
            <span className="font-medium text-foreground">
              {t('dashboardPopout.teamTasks.card.review', 'Review')}
            </span>
            <p className="mt-0.5 text-foreground/90">
              <span className="font-medium">
                {entry.review.decision === 'accept'
                  ? t('dashboardPopout.teamTasks.card.reviewAccepted', 'Accepted')
                  : t('dashboardPopout.teamTasks.card.reviewRework', 'Rework requested')}
              </span>
              {entry.review.reason ? (
                <span className="block whitespace-pre-wrap break-words text-muted-foreground">
                  {entry.review.reason}
                </span>
              ) : null}
            </p>
          </div>
        ) : null}
        {workerSessionId && onOpenSession ? (
          <div className="mt-1.5 flex justify-end">
            <Button
              variant="outline"
              size="xs"
              onClick={(event) => {
                event.stopPropagation()
                if (workerSessionId) {
                  onOpenSession({ worktreeId, sessionId: workerSessionId })
                }
              }}
              aria-label={`${t('dashboardPopout.teamTasks.detail.workerSession', 'Open worker session')}: ${step.key} · ${t('dashboardPopout.teamTasks.history.round', 'Round {{count}}', { count: executionNumber })}`}
            >
              <ArrowUpRight className="size-3" />
              {t('dashboardPopout.teamTasks.detail.workerSession', 'Open worker session')}
            </Button>
          </div>
        ) : null}
      </div>
    </li>
  )
}
