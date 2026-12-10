import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  TeamDashboardPlan,
  TeamDashboardRevealArgs,
  TeamDashboardStep
} from '../../../../../shared/orchestration/team-dashboard-plans'
import type { DashboardWorkspace } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { RepoIcon } from '../../../../../shared/repository/appearance/repo-icon'
import { teamTaskModelEffortLabel } from './team-task-model-label'
import {
  TeamTaskPlanStatusBadge,
  TeamTaskStepStatusBadge,
  teamTaskStepStatusLabel
} from './TeamTaskStatusBadge'

const PROGRESS_STATUSES = ['accepted', 'running', 'awaitingReview', 'failed', 'pending'] as const

type TeamTaskCardProps = {
  plan: TeamDashboardPlan
  workspace?: DashboardWorkspace
  repoIcon?: RepoIcon | null
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}

export function TeamTaskCard({
  plan,
  workspace,
  repoIcon,
  onOpenSession
}: TeamTaskCardProps): React.JSX.Element {
  const t = useTranslate()
  const worktreeId = workspace?.worktreeId ?? plan.workspaceId
  const projectName = workspace?.repoName ?? plan.repoId
  const workspaceName = workspace?.worktreeName ?? plan.workspaceId
  const percent = plan.progress.total
    ? Math.round((plan.progress.accepted / plan.progress.total) * 100)
    : 0
  const openSession = (sessionId: string | null): void => {
    if (sessionId) {
      onOpenSession?.({ worktreeId, sessionId })
    }
  }
  const openSessionLabel = t('dashboardPopout.teamTasks.card.openSession', 'Open session')

  return (
    <article className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border/60 bg-card p-3.5 shadow-xs">
      <div className="flex min-w-0 items-start gap-2">
        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-muted-foreground/10 text-muted-foreground">
          <RepoIconGlyph
            repoIcon={repoIcon ?? null}
            className="size-3.5"
            iconClassName="size-3.5"
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
            <span className="truncate font-medium text-foreground/80">{projectName}</span>
            <span aria-hidden className="text-border">
              /
            </span>
            <span className="truncate font-mono">{workspaceName}</span>
          </div>
          <h2 className="mt-1 line-clamp-2 text-[13px] leading-snug font-semibold text-foreground">
            {plan.objective}
          </h2>
        </div>
        <TeamTaskPlanStatusBadge status={plan.status} />
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
          <span>
            {t(
              'dashboardPopout.teamTasks.card.acceptedProgress',
              '{{accepted}} of {{total}} accepted',
              {
                accepted: plan.progress.accepted,
                total: plan.progress.total
              }
            )}
          </span>
          <span className="tabular-nums">{percent}%</span>
        </div>
        <Progress
          value={percent}
          aria-label={t('dashboardPopout.teamTasks.card.progressLabel', 'Step progress')}
          aria-valuetext={t(
            'dashboardPopout.teamTasks.card.progressValue',
            '{{accepted}} of {{total}} steps accepted',
            { accepted: plan.progress.accepted, total: plan.progress.total }
          )}
          className="h-1.5"
        />
        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-3xs text-muted-foreground">
          {PROGRESS_STATUSES.map((status) => (
            <span
              key={status}
              className={cn('tabular-nums', plan.progress[status] > 0 && 'text-foreground/80')}
            >
              {teamTaskStepStatusLabel(status, t)}{' '}
              <span className="font-semibold">{plan.progress[status]}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border/50">
        <button
          type="button"
          onClick={() => openSession(plan.coordinator.sessionId)}
          aria-label={`${openSessionLabel}: ${plan.coordinator.agent}`}
          className="group flex w-full min-w-0 items-start gap-2 bg-muted/30 px-2 py-1.5 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        >
          <span className="mt-0.5 inline-flex shrink-0">
            <AgentTypeIcon agentType={plan.coordinator.agent} size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Badge variant="paneLabel">
                {t('dashboardPopout.teamTasks.card.coordinator', 'Coordinator')}
              </Badge>
              <span className="text-2xs font-medium text-foreground">{plan.coordinator.agent}</span>
              <span className="min-w-0 truncate text-2xs text-muted-foreground">
                {teamTaskModelEffortLabel(plan.coordinator.model, plan.coordinator.effort) ?? ''}
              </span>
            </span>
            <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
              {plan.coordinator.responsibility}
            </span>
          </span>
          <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </button>

        {plan.steps.length === 0 ? (
          <p className="border-t border-border/50 px-2 py-2 text-2xs text-muted-foreground">
            {t('dashboardPopout.teamTasks.card.noSteps', 'No steps planned yet.')}
          </p>
        ) : (
          <ol className="space-y-1.5 border-t border-border/50 px-2 py-2">
            {plan.steps.map((step) => (
              <TeamTaskStepRow
                key={`${step.key}:${step.taskId}`}
                step={step}
                worktreeId={worktreeId}
                openSessionLabel={openSessionLabel}
                onOpenSession={onOpenSession}
              />
            ))}
          </ol>
        )}
      </div>
    </article>
  )
}

function TeamTaskStepRow({
  step,
  worktreeId,
  openSessionLabel,
  onOpenSession
}: {
  step: TeamDashboardStep
  worktreeId: string
  openSessionLabel: string
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}): React.JSX.Element {
  const t = useTranslate()
  const modelEffort = teamTaskModelEffortLabel(step.model, step.effort)
  const canOpen = step.workerSessionId !== null && onOpenSession !== undefined
  const headerClass =
    'flex w-full min-w-0 flex-wrap items-center gap-1.5 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
  const header = (
    <>
      <Badge variant="referenceLabel">{step.role}</Badge>
      <AgentTypeIcon agentType={step.agent} size={13} />
      {modelEffort ? (
        <span className="truncate text-2xs text-muted-foreground">{modelEffort}</span>
      ) : null}
      <TeamTaskStepStatusBadge status={step.status} />
      {step.attempt > 1 ? (
        <Badge variant="referenceLabel">
          {t('dashboardPopout.teamTasks.card.reworkAttempt', 'Rework · attempt {{count}}', {
            count: step.attempt
          })}
        </Badge>
      ) : null}
      {canOpen ? (
        <ArrowUpRight className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
    </>
  )
  const detailsLabel = step.error
    ? step.reportSummary
      ? t('dashboardPopout.teamTasks.card.reportAndError', 'Report and error')
      : t('dashboardPopout.teamTasks.card.error', 'Error')
    : step.reportSummary
      ? t('dashboardPopout.teamTasks.card.report', 'Report')
      : t('dashboardPopout.teamTasks.card.review', 'Review')

  return (
    <li className="relative pl-4">
      <span aria-hidden className="absolute top-3 left-0 h-px w-3 bg-border" />
      <div className="rounded-md border border-border/50 bg-background/40 p-2">
        {canOpen ? (
          <button
            type="button"
            onClick={() => {
              if (step.workerSessionId) {
                onOpenSession?.({ worktreeId, sessionId: step.workerSessionId })
              }
            }}
            aria-label={`${openSessionLabel}: ${step.role}`}
            className={cn(headerClass, 'transition-colors hover:text-foreground')}
          >
            {header}
          </button>
        ) : (
          <div className={headerClass}>{header}</div>
        )}
        <p className="mt-1.5 text-xs leading-snug break-words text-foreground/90">
          {step.objective}
        </p>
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
        {step.reportSummary || step.error || step.reviewDecision ? (
          <Collapsible defaultOpen={step.status === 'failed'}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="group mt-1.5 flex items-center gap-1 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ChevronDown className="size-3 transition-transform group-data-[state=open]:rotate-180" />
                {detailsLabel}
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent animation="fade">
              <div className="mt-1 space-y-1.5 text-2xs leading-snug">
                {step.reportSummary ? (
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">
                    {step.reportSummary}
                  </p>
                ) : null}
                {step.error ? (
                  <p className="whitespace-pre-wrap break-words rounded border border-destructive/25 bg-destructive/5 px-1.5 py-1 text-destructive">
                    {step.error}
                  </p>
                ) : null}
                {step.reviewDecision ? (
                  <div>
                    <div className="font-medium text-foreground">
                      {step.reviewDecision === 'accept'
                        ? t('dashboardPopout.teamTasks.card.reviewAccepted', 'Accepted')
                        : t('dashboardPopout.teamTasks.card.reviewRework', 'Rework requested')}
                    </div>
                    {step.reviewReason ? (
                      <p className="whitespace-pre-wrap break-words text-muted-foreground">
                        {step.reviewReason}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </div>
    </li>
  )
}
