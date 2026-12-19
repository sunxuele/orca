import { ArrowUpRight, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  TeamDashboardRevealArgs,
  TeamDashboardStep
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { teamTaskModelEffortLabel } from './team-task-model-label'
import { TeamTaskStepHistory } from './TeamTaskStepHistory'
import { TeamTaskStepStatusBadge } from './TeamTaskStatusBadge'
import { teamStepExecutionNumber } from './team-task-execution'

type TeamTaskStepDetailProps = {
  planId: string
  revision: number
  step: TeamDashboardStep
  worktreeId: string
  openSessionLabel: string
  runtimeSelector?: string
  onClose: () => void
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}

export function TeamTaskStepDetail({
  planId,
  revision,
  step,
  worktreeId,
  openSessionLabel,
  runtimeSelector,
  onClose,
  onOpenSession
}: TeamTaskStepDetailProps): React.JSX.Element {
  const t = useTranslate()
  const executionNumber = teamStepExecutionNumber(step)
  const modelEffort = teamTaskModelEffortLabel(step.model, step.effort)
  const hasNotes = Boolean(step.reportSummary || step.error || step.reviewDecision)
  const canOpen = step.workerSessionId !== null && onOpenSession !== undefined

  return (
    <section
      aria-label={t('dashboardPopout.teamTasks.detail.title', 'Step details')}
      data-team-step-detail={step.key}
      className="mt-2.5 rounded-lg border border-border/70 bg-card p-2.5"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="font-mono text-2xs font-medium text-foreground">{step.key}</span>
            <Badge variant="referenceLabel">{step.role}</Badge>
            <TeamTaskStepStatusBadge status={step.status} />
            {modelEffort ? (
              <span className="truncate text-2xs text-muted-foreground">{modelEffort}</span>
            ) : null}
            {executionNumber !== null && executionNumber > 1 ? (
              <Badge variant="referenceLabel" data-team-step-round={executionNumber}>
                {t('dashboardPopout.teamTasks.card.round', 'Round {{count}}', {
                  count: executionNumber
                })}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-2xs text-muted-foreground">{step.responsibility}</p>
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label={t('dashboardPopout.teamTasks.detail.close', 'Collapse details')}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      <dl className="mt-2 space-y-2 text-2xs leading-snug">
        <div>
          <dt className="font-medium text-foreground">
            {t('dashboardPopout.teamTasks.detail.objective', 'Objective')}
          </dt>
          <dd className="mt-0.5 whitespace-pre-wrap break-words text-foreground/90">
            {step.objective}
          </dd>
        </div>
        {step.reportSummary ? (
          <div>
            <dt className="font-medium text-foreground">
              {t('dashboardPopout.teamTasks.card.report', 'Report')}
            </dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
              {step.reportSummary}
            </dd>
          </div>
        ) : null}
        {step.error ? (
          <div>
            <dt className="font-medium text-destructive">
              {t('dashboardPopout.teamTasks.card.error', 'Error')}
            </dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words rounded border border-destructive/25 bg-destructive/5 px-1.5 py-1 text-destructive">
              {step.error}
            </dd>
          </div>
        ) : null}
        {step.reviewDecision ? (
          <div>
            <dt className="font-medium text-foreground">
              {t('dashboardPopout.teamTasks.card.review', 'Review')}
            </dt>
            <dd className="mt-0.5 text-foreground/90">
              <span className="font-medium">
                {step.reviewDecision === 'accept'
                  ? t('dashboardPopout.teamTasks.card.reviewAccepted', 'Accepted')
                  : t('dashboardPopout.teamTasks.card.reviewRework', 'Rework requested')}
              </span>
              {step.reviewReason ? (
                <span className="block whitespace-pre-wrap break-words text-muted-foreground">
                  {step.reviewReason}
                </span>
              ) : null}
            </dd>
          </div>
        ) : null}
        {!hasNotes ? (
          <p className="text-muted-foreground">
            {t(
              'dashboardPopout.teamTasks.detail.noDetails',
              'No report, error, or review notes yet.'
            )}
          </p>
        ) : null}
      </dl>

      <TeamTaskStepHistory
        planId={planId}
        stepKey={step.key}
        revision={revision}
        step={step}
        worktreeId={worktreeId}
        runtimeSelector={runtimeSelector}
        onOpenSession={onOpenSession}
      />

      {canOpen ? (
        <div className="mt-2 flex justify-end">
          <Button
            variant="outline"
            size="xs"
            data-team-step-current-session=""
            onClick={(event) => {
              event.stopPropagation()
              if (step.workerSessionId) {
                onOpenSession?.({ worktreeId, sessionId: step.workerSessionId })
              }
            }}
            aria-label={`${openSessionLabel}: ${step.key}`}
          >
            <ArrowUpRight className="size-3" />
            {t('dashboardPopout.teamTasks.detail.workerSession', 'Open worker session')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
