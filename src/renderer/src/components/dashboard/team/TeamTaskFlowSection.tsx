import { useMemo, useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  TeamDashboardPlan,
  TeamDashboardRevealArgs
} from '../../../../../shared/orchestration/team-dashboard-plans'
import { teamTaskModelEffortLabel } from './team-task-model-label'
import {
  buildTeamStepFlowLayers,
  type TeamBoardWorkspaceInfo,
  type TeamStepFlowLayer,
  type TeamStepFlowNode
} from './team-task-grouping'
import { TeamTaskPlanStatusBadge, TeamTaskStepStatusBadge } from './TeamTaskStatusBadge'
import { TeamTaskStepDetail } from './TeamTaskStepDetail'
import { teamStepExecutionNumber } from './team-task-execution'

type TeamTaskFlowSectionProps = {
  plan: TeamDashboardPlan
  workspace?: TeamBoardWorkspaceInfo
  runtimeSelector?: string
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}

export function TeamTaskFlowSection({
  plan,
  workspace,
  runtimeSelector,
  onOpenSession
}: TeamTaskFlowSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(plan.status === 'active')
  const [selectedStepKey, setSelectedStepKey] = useState<string | null>(null)
  const layers = useMemo(() => buildTeamStepFlowLayers(plan.steps), [plan.steps])
  const selectedStep = selectedStepKey
    ? (plan.steps.find((step) => step.key === selectedStepKey) ?? null)
    : null
  const worktreeId = workspace?.worktreeId ?? plan.workspaceId
  const percent = plan.progress.total
    ? Math.round((plan.progress.accepted / plan.progress.total) * 100)
    : 0
  const openSessionLabel = t('dashboardPopout.teamTasks.card.openSession', 'Open session')
  const toggleStep = (stepKey: string): void => {
    setSelectedStepKey((current) => (current === stepKey ? null : stepKey))
  }
  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setSelectedStepKey(null)
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border/60 bg-background/60">
      <Collapsible open={open} onOpenChange={handleOpenChange} className="group">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full min-w-0 flex-col gap-2 px-3 py-2.5 text-left transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
          >
            <span className="flex min-w-0 items-start gap-2">
              <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
              <TeamTaskPlanStatusBadge status={plan.status} />
              <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug font-medium text-foreground">
                {plan.objective}
              </span>
              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                {percent}%
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-2 pl-6">
              <Progress
                value={percent}
                aria-label={t('dashboardPopout.teamTasks.card.progressLabel', 'Step progress')}
                aria-valuetext={t(
                  'dashboardPopout.teamTasks.card.progressValue',
                  '{{accepted}} of {{total}} steps accepted',
                  { accepted: plan.progress.accepted, total: plan.progress.total }
                )}
                className="h-1"
              />
              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                {t(
                  'dashboardPopout.teamTasks.card.acceptedProgress',
                  '{{accepted}} of {{total}} accepted',
                  { accepted: plan.progress.accepted, total: plan.progress.total }
                )}
              </span>
            </span>
          </button>
        </CollapsibleTrigger>

        <CollapsibleContent animation="fade">
          <div className="border-t border-border/60 px-3 py-2.5">
            {plan.steps.length === 0 ? (
              <p className="text-2xs text-muted-foreground">
                {t('dashboardPopout.teamTasks.card.noSteps', 'No steps planned yet.')}
              </p>
            ) : (
              <div className="scrollbar-sleek overflow-x-auto pb-1">
                <ol
                  className="flex w-max items-stretch"
                  aria-label={t('dashboardPopout.teamTasks.flow.label', 'Step flow')}
                >
                  {layers.map((layer, index) => (
                    <StageColumn
                      key={layer.stageIndex}
                      layer={layer}
                      showConnector={index > 0}
                      worktreeId={worktreeId}
                      selectedStepKey={selectedStepKey}
                      openSessionLabel={openSessionLabel}
                      onSelectStep={toggleStep}
                      onOpenSession={onOpenSession}
                    />
                  ))}
                </ol>
              </div>
            )}

            {selectedStep ? (
              <TeamTaskStepDetail
                key={selectedStep.key}
                planId={plan.planId}
                revision={plan.revision}
                step={selectedStep}
                worktreeId={worktreeId}
                openSessionLabel={openSessionLabel}
                runtimeSelector={runtimeSelector}
                onClose={() => setSelectedStepKey(null)}
                onOpenSession={onOpenSession}
              />
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

function StageConnector(): React.JSX.Element {
  return (
    <span aria-hidden className="flex w-7 shrink-0 items-center self-stretch pt-7">
      <svg viewBox="0 0 28 8" className="h-2 w-7 text-muted-foreground" fill="none">
        <path d="M1 4h19" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        <path d="M20 1l6 3-6 3z" fill="currentColor" />
      </svg>
    </span>
  )
}

function StageColumn({
  layer,
  showConnector,
  worktreeId,
  selectedStepKey,
  openSessionLabel,
  onSelectStep,
  onOpenSession
}: {
  layer: TeamStepFlowLayer
  showConnector: boolean
  worktreeId: string
  selectedStepKey: string | null
  openSessionLabel: string
  onSelectStep: (stepKey: string) => void
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label =
    layer.steps.length > 1
      ? t('dashboardPopout.teamTasks.flow.parallelStage', 'Stage {{stage}} · Parallel', {
          stage: layer.stageIndex + 1
        })
      : t('dashboardPopout.teamTasks.flow.stage', 'Stage {{stage}}', {
          stage: layer.stageIndex + 1
        })

  return (
    <li className="flex items-stretch">
      {showConnector ? <StageConnector /> : null}
      <div className="flex w-52 shrink-0 flex-col gap-2">
        <div className="flex h-5 min-w-0 items-center text-3xs font-semibold tracking-wider text-muted-foreground uppercase">
          <span className="truncate">{label}</span>
        </div>
        <div className="flex flex-1 flex-col gap-2">
          {layer.steps.map((node) => (
            <StepFlowNodeCard
              key={`${node.step.key}:${node.step.taskId}`}
              node={node}
              selected={node.step.key === selectedStepKey}
              worktreeId={worktreeId}
              openSessionLabel={openSessionLabel}
              onSelect={() => onSelectStep(node.step.key)}
              onOpenSession={onOpenSession}
            />
          ))}
        </div>
      </div>
    </li>
  )
}

function StepFlowNodeCard({
  node,
  selected,
  worktreeId,
  openSessionLabel,
  onSelect,
  onOpenSession
}: {
  node: TeamStepFlowNode
  selected: boolean
  worktreeId: string
  openSessionLabel: string
  onSelect: () => void
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}): React.JSX.Element {
  const t = useTranslate()
  const step = node.step
  const executionNumber = teamStepExecutionNumber(step)
  const modelEffort = teamTaskModelEffortLabel(step.model, step.effort)
  const canOpen = step.workerSessionId !== null && onOpenSession !== undefined

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card transition-colors',
        selected ? 'border-ring/70 ring-1 ring-ring/30' : 'border-border/70'
      )}
    >
      <button
        type="button"
        aria-expanded={selected}
        data-team-step-key={step.key}
        onClick={onSelect}
        className="flex min-w-0 flex-col gap-1.5 p-2 text-left transition-colors hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          <span className="min-w-0 truncate font-mono text-2xs font-medium text-foreground">
            {step.key}
          </span>
          <Badge variant="referenceLabel">{step.role}</Badge>
          <TeamTaskStepStatusBadge status={step.status} />
          {executionNumber !== null && executionNumber > 1 ? (
            <Badge variant="referenceLabel" data-team-step-round={executionNumber}>
              {t('dashboardPopout.teamTasks.card.round', 'Round {{count}}', {
                count: executionNumber
              })}
            </Badge>
          ) : null}
          <ChevronDown
            className={cn(
              'ml-auto size-3 shrink-0 text-muted-foreground transition-transform',
              selected && 'rotate-180'
            )}
          />
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <AgentTypeIcon agentType={step.agent} size={13} />
          {modelEffort ? <span className="min-w-0 truncate">{modelEffort}</span> : null}
        </span>
        <span className="line-clamp-2 text-xs leading-snug break-words text-foreground/90">
          {step.objective}
        </span>
        {node.validDependsOn.length > 0 ? (
          <span className="flex flex-wrap gap-1">
            {node.validDependsOn.map((dependency) => (
              <Badge key={dependency} variant="referenceLabel">
                {t('dashboardPopout.teamTasks.card.dependsOn', 'Depends on {{key}}', {
                  key: dependency
                })}
              </Badge>
            ))}
          </span>
        ) : null}
        <span className="text-3xs text-muted-foreground">
          {selected
            ? t('dashboardPopout.teamTasks.flow.hideDetails', 'Hide details')
            : t('dashboardPopout.teamTasks.flow.viewDetails', 'View details')}
        </span>
      </button>

      {canOpen ? (
        <div className="flex justify-end border-t border-border/50 px-1.5 py-1">
          <Button
            variant="ghost"
            size="xs-compact"
            onClick={(event) => {
              event.stopPropagation()
              if (step.workerSessionId) {
                onOpenSession?.({ worktreeId, sessionId: step.workerSessionId })
              }
            }}
            aria-label={`${openSessionLabel}: ${step.key}`}
          >
            <ArrowUpRight className="size-3" />
            {openSessionLabel}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
