import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import type {
  TeamDashboardRevealArgs,
  TeamDashboardStep,
  TeamStepHistoryEntry
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { TeamTaskStepHistoryAttempt } from './TeamTaskStepHistoryAttempt'
import { TeamTaskStepSchedulingChange } from './TeamTaskStepHistoryScheduling'
import { splitTeamStepHistory } from './team-task-execution'

const NO_ENTRIES: TeamStepHistoryEntry[] = []

type HistoryError = 'unavailable' | 'failed'

type TeamTaskStepHistoryProps = {
  planId: string
  stepKey: string
  revision: number
  step: TeamDashboardStep
  worktreeId: string
  runtimeSelector?: string
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}

/** 按需读取并展示一个步骤的持久化执行与审核历史；只有展开时才查询。 */
export function TeamTaskStepHistory({
  planId,
  stepKey,
  revision,
  step,
  worktreeId,
  runtimeSelector,
  onOpenSession
}: TeamTaskStepHistoryProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [schedulingOpen, setSchedulingOpen] = useState(false)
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
  const { rounds, scheduled } = useMemo(
    () => splitTeamStepHistory(loadedEntries, step),
    [loadedEntries, step]
  )
  const summary = useMemo(
    () => ({
      rounds: rounds.length,
      reworks: rounds.filter(({ kind }) => kind === 'rework').length,
      reruns: rounds.filter(({ kind }) => kind === 'rerun').length,
      scheduled: scheduled.length
    }),
    [rounds, scheduled]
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
                  data-team-step-history-scheduled={summary.scheduled}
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
                {rounds.length > 0 ? (
                  <ol className="space-y-2 border-l border-border/60 pl-2.5">
                    {rounds.map(({ entry, executionNumber, kind }) => (
                      <TeamTaskStepHistoryAttempt
                        key={`${entry.taskId}:${entry.attempt}`}
                        entry={entry}
                        executionNumber={executionNumber}
                        kind={kind}
                        isCurrent={entry.taskId === step.taskId}
                        step={step}
                        worktreeId={worktreeId}
                        onOpenSession={onOpenSession}
                      />
                    ))}
                  </ol>
                ) : null}
                {scheduled.length > 0 ? (
                  <Collapsible open={schedulingOpen} onOpenChange={setSchedulingOpen}>
                    <CollapsibleTrigger
                      variant="row"
                      data-team-step-scheduling-toggle=""
                      data-team-step-scheduling-count={scheduled.length}
                    >
                      <span className="flex items-center gap-1.5">
                        <ChevronRight className="size-3 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                        <span>
                          {t(
                            'dashboardPopout.teamTasks.history.schedulingTitle',
                            'Scheduling changes ({{count}})',
                            { count: scheduled.length }
                          )}
                        </span>
                      </span>
                    </CollapsibleTrigger>
                    <CollapsibleContent animation="fade">
                      <ol
                        data-team-step-scheduling={stepKey}
                        className="mt-1.5 space-y-2 border-l border-border/60 pl-2.5"
                      >
                        {scheduled.map((entry) => (
                          <TeamTaskStepSchedulingChange
                            key={`${entry.taskId}:${entry.attempt}`}
                            entry={entry}
                            step={step}
                          />
                        ))}
                      </ol>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
              </>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
