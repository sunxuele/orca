import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type {
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTaskStepHistoryStatusBadge, historyEntryStatus } from './TeamTaskStepHistoryStatus'

const HISTORY_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
}

const NO_ENTRIES: TeamStepHistoryEntry[] = []

type RoundKind = 'rework' | 'rerun'
type HistoryError = 'unavailable' | 'failed'

/** 由上一轮审核结论或已结束状态判断返工/重跑；旧待审核缺审核时不推断。 */
function roundKindAt(entries: readonly TeamStepHistoryEntry[], index: number): RoundKind | null {
  const entry = entries[index]!
  if (entry.attempt <= 1) {
    return null
  }
  const previous = entries[index - 1]
  if (!previous || previous.attempt !== entry.attempt - 1) {
    return null
  }
  if (previous.review) {
    return previous.review.decision === 'rework' ? 'rework' : 'rerun'
  }
  if (previous.status === 'awaitingReview') {
    return null
  }
  return ['accepted', 'failed', 'pending', 'running'].includes(previous.status) ? 'rerun' : null
}

function historyTimes(
  entry: TeamStepHistoryEntry,
  intlLocale: string,
  t: Translate
): { label: string; iso: string; text: string }[] {
  const format = uiDateTimeFormat(HISTORY_TIME_FORMAT, intlLocale)
  const fields = [
    { label: t('dashboardPopout.teamTasks.history.assignedAt', 'Assigned'), iso: entry.assignedAt },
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

type TeamTaskStepHistoryProps = {
  planId: string
  stepKey: string
  revision: number
  step: TeamDashboardStep
  runtimeSelector?: string
}

/** 按需读取并展示一个步骤的持久化执行与审核历史；只有展开时才查询。 */
export function TeamTaskStepHistory({
  planId,
  stepKey,
  revision,
  step,
  runtimeSelector
}: TeamTaskStepHistoryProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<TeamStepHistoryEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<HistoryError | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    if (!open) {
      return
    }
    const load = window.api.dashboard?.getTeamStepHistory
    if (!load) {
      setError('unavailable')
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    void load({ planId, stepKey, ...(runtimeSelector ? { runtimeSelector } : {}) })
      .then((next) => {
        if (cancelled) {
          return
        }
        if (!Array.isArray(next)) {
          setError('unavailable')
          return
        }
        setEntries(next)
        setError(null)
      })
      .catch(() => {
        if (!cancelled) {
          setError('failed')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, planId, stepKey, revision, runtimeSelector, reloadToken])

  const loadedEntries = entries ?? NO_ENTRIES
  const kinds = useMemo(
    () => loadedEntries.map((_, index) => roundKindAt(loadedEntries, index)),
    [loadedEntries]
  )
  const summary = useMemo(
    () => ({
      rounds: loadedEntries.reduce((rounds, entry) => Math.max(rounds, entry.attempt), 0),
      reworks: kinds.filter((kind) => kind === 'rework').length,
      reruns: kinds.filter((kind) => kind === 'rerun').length
    }),
    [kinds, loadedEntries]
  )

  return (
    <div className="mt-2 border-t border-border/60 pt-2">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger variant="row" data-team-step-history-toggle="">
          <span className="flex items-center gap-1.5">
            <ChevronRight className="size-3 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
            <span>{t('dashboardPopout.teamTasks.history.title', 'Collaboration history')}</span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent animation="fade">
          <div data-team-step-history={stepKey} className="mt-1.5 space-y-2">
            {error ? (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-2 text-2xs text-destructive"
              >
                <span>
                  {error === 'unavailable'
                    ? t(
                        'dashboardPopout.teamTasks.history.unavailable',
                        'History is unavailable in this client.'
                      )
                    : t('dashboardPopout.teamTasks.history.loadFailed', 'Could not load history.')}
                </span>
                {error === 'failed' ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setReloadToken((count) => count + 1)}
                  >
                    {t('dashboardPopout.teamTasks.retry', 'Try again')}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {entries === null && !error ? (
              <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
                {t('dashboardPopout.teamTasks.history.loading', 'Loading history…')}
              </p>
            ) : null}
            {entries !== null && entries.length === 0 && !loading && !error ? (
              <p className="text-2xs text-muted-foreground">
                {t('dashboardPopout.teamTasks.history.empty', 'No recorded history yet.')}
              </p>
            ) : null}
            {loadedEntries.length > 0 ? (
              <>
                <div
                  data-team-step-history-summary=""
                  data-team-step-history-rounds={summary.rounds}
                  data-team-step-history-reworks={summary.reworks}
                  data-team-step-history-reruns={summary.reruns}
                  className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground"
                >
                  <AgentTypeIcon agentType={step.agent} size={13} />
                  <span className="font-medium text-foreground/90">{step.role}</span>
                  <span>{step.agent}</span>
                  <Badge variant="compactMuted">
                    {t('dashboardPopout.teamTasks.history.rounds', 'Rounds: {{count}}', {
                      count: summary.rounds
                    })}
                  </Badge>
                  <Badge variant="compactMuted">
                    {t('dashboardPopout.teamTasks.history.reworkCount', 'Rework: {{count}}', {
                      count: summary.reworks
                    })}
                  </Badge>
                  <Badge variant="compactMuted">
                    {t('dashboardPopout.teamTasks.history.rerunCount', 'Rerun: {{count}}', {
                      count: summary.reruns
                    })}
                  </Badge>
                </div>
                <p className="text-2xs text-muted-foreground">
                  <span className="font-medium text-foreground/80">
                    {t('dashboardPopout.teamTasks.history.objective', 'Assigned objective')}:{' '}
                  </span>
                  <span className="line-clamp-2 break-words" title={step.objective}>
                    {step.objective}
                  </span>
                </p>
                <ol className="space-y-2 border-l border-border/60 pl-2.5">
                  {loadedEntries.map((entry, index) => (
                    <TeamTaskStepHistoryAttempt
                      key={`${entry.taskId}:${entry.attempt}`}
                      entry={entry}
                      kind={kinds[index] ?? null}
                      isCurrent={entry.taskId === step.taskId}
                      step={step}
                    />
                  ))}
                </ol>
              </>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

function TeamTaskStepHistoryAttempt({
  entry,
  kind,
  isCurrent,
  step
}: {
  entry: TeamStepHistoryEntry
  kind: RoundKind | null
  isCurrent: boolean
  step: TeamDashboardStep
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const entryStatus = historyEntryStatus(entry, isCurrent)
  const times = historyTimes(entry, intlLocale, t)
  const report = entry.report
  const summary = report?.summary ?? ''
  const artifacts = report?.artifacts ?? []
  const reviewDuplicated =
    isCurrent &&
    entry.review !== null &&
    step.reviewDecision === entry.review.decision &&
    (step.reviewReason ?? '') === entry.review.reason
  const errorDuplicated = isCurrent && entry.error !== null && entry.error === step.error
  const summaryDuplicated = isCurrent && summary.length > 0 && step.reportSummary === summary

  return (
    <li
      data-team-step-history-entry={entry.attempt}
      data-team-step-history-status={entryStatus.status}
      data-team-step-history-kind={kind ?? undefined}
    >
      <div className="rounded-md border border-border/60 bg-background/40 p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs font-medium text-foreground">
            {t('dashboardPopout.teamTasks.history.round', 'Round {{count}}', {
              count: entry.attempt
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
      </div>
    </li>
  )
}
