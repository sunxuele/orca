import { ArrowUpRight } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { RepoIcon } from '../../../../../shared/repository/appearance/repo-icon'
import type { TeamDashboardRevealArgs } from '../../../../../shared/orchestration/team-dashboard-plans'
import { teamTaskModelEffortLabel } from './team-task-model-label'
import { TeamTaskFlowSection } from './TeamTaskFlowSection'
import type { TeamBoardWorkspaceInfo, TeamCoordinatorGroup } from './team-task-grouping'

type TeamCoordinatorGroupCardProps = {
  group: TeamCoordinatorGroup
  repoIcon?: RepoIcon | null
  workspaceById: ReadonlyMap<string, TeamBoardWorkspaceInfo>
  runtimeSelector?: string
  onOpenSession?: (args: TeamDashboardRevealArgs) => void
}

export function TeamCoordinatorGroupCard({
  group,
  repoIcon,
  workspaceById,
  runtimeSelector,
  onOpenSession
}: TeamCoordinatorGroupCardProps): React.JSX.Element {
  const t = useTranslate()
  const primaryPlan = group.plans[0]
  const projectName = group.workspace?.repoName ?? group.repoId
  const workspaceName = group.workspace?.worktreeName ?? group.workspaceId
  const modelEffort = teamTaskModelEffortLabel(
    primaryPlan.coordinator.model,
    primaryPlan.coordinator.effort
  )
  const worktreeId = group.workspace?.worktreeId ?? group.workspaceId
  const openMainSessionLabel = t(
    'dashboardPopout.teamTasks.group.openMainSession',
    'Open main session'
  )

  return (
    <article className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card shadow-xs">
      <header className="flex flex-col gap-2 border-b border-border/60 bg-muted/30 px-3.5 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-muted-foreground/10 text-muted-foreground">
            <RepoIconGlyph
              repoIcon={repoIcon ?? null}
              className="size-3.5"
              iconClassName="size-3.5"
            />
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-2xs text-muted-foreground">
            <span className="truncate font-medium text-foreground/80">{projectName}</span>
            <span aria-hidden className="text-border">
              /
            </span>
            <span className="truncate font-mono">{workspaceName}</span>
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <Badge variant="compactMuted">
              {t('dashboardPopout.teamTasks.group.tasks', 'Tasks: {{count}}', {
                count: group.totalPlans
              })}
            </Badge>
            {group.activePlans > 0 ? (
              <Badge variant="compactOutline">
                {t('dashboardPopout.teamTasks.group.active', 'In progress: {{count}}', {
                  count: group.activePlans
                })}
              </Badge>
            ) : null}
            {group.completedPlans > 0 ? (
              <Badge variant="compactMuted">
                {t('dashboardPopout.teamTasks.group.completed', 'Completed: {{count}}', {
                  count: group.completedPlans
                })}
              </Badge>
            ) : null}
            {group.cancelledPlans > 0 ? (
              <Badge variant="compactMuted">
                {t('dashboardPopout.teamTasks.group.cancelled', 'Cancelled: {{count}}', {
                  count: group.cancelledPlans
                })}
              </Badge>
            ) : null}
          </span>
          <Button
            variant="outline"
            size="xs"
            className="ml-auto"
            disabled={onOpenSession === undefined}
            onClick={() => onOpenSession?.({ worktreeId, sessionId: group.coordinatorSessionId })}
          >
            <ArrowUpRight className="size-3" />
            {openMainSessionLabel}
          </Button>
        </div>

        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 inline-flex shrink-0">
            <AgentTypeIcon agentType={primaryPlan.coordinator.agent} size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Badge variant="paneLabel">
                {t('dashboardPopout.teamTasks.card.coordinator', 'Coordinator')}
              </Badge>
              <span className="text-xs font-medium text-foreground">
                {primaryPlan.coordinator.agent}
              </span>
              {modelEffort ? (
                <span className="min-w-0 truncate text-2xs text-muted-foreground">
                  {modelEffort}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 line-clamp-2 text-2xs leading-snug text-muted-foreground">
              {primaryPlan.coordinator.responsibility}
            </p>
          </div>
        </div>
      </header>

      <div className="flex flex-col gap-2 p-2.5">
        {group.plans.map((plan) => (
          <TeamTaskFlowSection
            key={plan.planId}
            plan={plan}
            workspace={workspaceById.get(plan.workspaceId) ?? group.workspace}
            runtimeSelector={runtimeSelector}
            onOpenSession={onOpenSession}
          />
        ))}
      </div>
    </article>
  )
}
