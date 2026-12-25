import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import {
  remoteTeamSessionBindingFromWorkers,
  type RemoteTeamSessionBinding
} from '@/lib/remote-team-session-remap'
import { ProjectAgentTeamRematch } from './ProjectAgentTeamRematch'
import type { NativeChatStructuredComposerTransport } from './composer/submit/native-chat-structured-composer-transport'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { TeamSessionRemapResult } from '../../../../shared/rpc-contract/orchestration/team-params'
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import {
  ORCHESTRATION_SESSION_WORKERS_METHOD,
  type OrchestrationSessionWorkersResult,
  type OrchestrationSessionTask
} from '../../../../shared/orchestration-session-workers'

export function ProjectAgentTeamProgressSlot({
  props: { sessionId, target, isVisible },
  transport,
  dock
}: {
  props: { sessionId: string; target: RuntimeClientTarget; isVisible: boolean }
  transport: NativeChatStructuredComposerTransport
  dock: ReactNode
}) {
  const [team, setTeam] = useState<RepoAgentTeam | null>(null)
  const [rematchBinding, setRematchBinding] = useState<RemoteTeamSessionBinding | null>(null)
  useEffect(() => {
    if (!isVisible || !isOrcaSessionId(sessionId)) {
      return
    }
    let active = true
    void callRuntimeRpc<OrchestrationSessionWorkersResult>(
      target,
      ORCHESTRATION_SESSION_WORKERS_METHOD,
      { session: sessionId },
      { suppressFeatureInteraction: true, background: true }
    )
      .then((result) => {
        if (active) {
          setTeam(result.team ?? null)
          setRematchBinding(remoteTeamSessionBindingFromWorkers(result))
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [isVisible, sessionId, target])
  const handleTeamRemapped = (nextTeam: RepoAgentTeam) => {
    setTeam(nextTeam)
    setRematchBinding((current) => (current ? { ...current, team: nextTeam } : current))
  }
  return (
    <>
      {team && (
        <ProjectAgentTeamProgress
          key={sessionId}
          {...{ sessionId, target, team }}
          rematchBinding={rematchBinding}
          onTeamRemapped={handleTeamRemapped}
          visible={isVisible}
          send={
            transport.sendBlockedReason || transport.sendOut
              ? null
              : (text) => transport.send(text, [])
          }
        />
      )}
      {dock}
    </>
  )
}

function taskDependencies(task: OrchestrationSessionTask): string[] {
  try {
    const deps: unknown = JSON.parse(task.deps)
    return Array.isArray(deps) ? deps.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

type TeamProgressRead = { ok: true; result: OrchestrationSessionWorkersResult } | { ok: false }

async function readTeamProgress(
  target: RuntimeClientTarget,
  sessionId: string
): Promise<TeamProgressRead> {
  try {
    return {
      ok: true,
      result: await callRuntimeRpc<OrchestrationSessionWorkersResult>(
        target,
        ORCHESTRATION_SESSION_WORKERS_METHOD,
        { session: sessionId, includeTasks: true },
        { suppressFeatureInteraction: true, background: true }
      )
    }
  } catch {
    return { ok: false }
  }
}

async function rerunTeamStep(args: {
  target: RuntimeClientTarget
  sessionId: string
  taskId: string
  managed: OrchestrationSessionTask['team']
  send: ((text: string) => boolean | 'queued' | Promise<boolean>) | null
}): Promise<boolean> {
  try {
    if (args.managed) {
      await callRuntimeRpc(args.target, 'orchestration.teamRerun', {
        session: args.sessionId,
        body: {
          operation: 'rerun',
          requestId: createBrowserUuid(),
          planId: args.managed.planId,
          expectedRevision: args.managed.revision,
          stepKey: args.managed.stepKey
        }
      })
      return false
    }
    return !(await args.send!(
      `Rerun the completed Orca task ${args.taskId} as a new tracked task. Use the original task spec and role, preserve the prior result, and report the new outcome here.`
    ))
  } catch {
    return true
  }
}

function ProjectAgentTeamProgress({
  sessionId,
  team,
  rematchBinding,
  target,
  visible,
  send,
  onTeamRemapped
}: {
  sessionId: string
  team: RepoAgentTeam
  rematchBinding: RemoteTeamSessionBinding | null
  target: RuntimeClientTarget
  visible: boolean
  send: ((text: string) => boolean | 'queued' | Promise<boolean>) | null
  onTeamRemapped: (team: RepoAgentTeam) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [progress, setProgress] = useState<OrchestrationSessionWorkersResult>({ workers: [] })
  const [unavailable, setUnavailable] = useState(false)
  const [rerunning, setRerunning] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const readGeneration = useRef(0)
  const { tasks = [], workers } = progress
  useEffect(() => {
    if (!open || !visible || !isOrcaSessionId(sessionId)) {
      return
    }
    let active = true
    let reading = false
    const read = async () => {
      if (reading) {
        return
      }
      reading = true
      const generation = readGeneration.current
      const outcome = await readTeamProgress(target, sessionId)
      reading = false
      if (!active || generation !== readGeneration.current) {
        return
      }
      if (outcome.ok) {
        setProgress(outcome.result)
        setUnavailable(outcome.result.tasks === undefined)
      } else {
        setUnavailable(true)
      }
    }
    const stop = installWindowVisibilityInterval({
      run: () => void read(),
      intervalMs: 2500,
      slowWhileUnfocused: true
    })
    return () => {
      active = false
      stop()
    }
  }, [open, visible, sessionId, target])
  const handleRemapped = (result: TeamSessionRemapResult) => {
    readGeneration.current += 1
    if (result.plans.length > 0) {
      const revisions = new Map(result.plans.map((plan) => [plan.id, plan.revision]))
      setProgress((current) => {
        if (!current.tasks?.length) {
          return current
        }
        let changed = false
        const nextTasks = current.tasks.map((task) => {
          const revision = task.team ? revisions.get(task.team.planId) : undefined
          if (!task.team || revision === undefined || revision <= task.team.revision) {
            return task
          }
          changed = true
          return { ...task, team: { ...task.team, revision } }
        })
        return changed ? { ...current, tasks: nextTasks } : current
      })
    }
    onTeamRemapped(result.team)
  }
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const title = (id: string) => byId.get(id)?.task_title ?? byId.get(id)?.display_name ?? id
  async function rerun(taskId: string) {
    const managed = byId.get(taskId)?.team
    if ((!send && !managed) || rerunning) {
      return
    }
    setRerunning(taskId)
    setFailed(false)
    const nextFailed = await rerunTeamStep({
      target,
      sessionId,
      taskId,
      managed,
      send
    })
    setFailed(nextFailed)
    setRerunning(null)
  }
  const modelInfo = (member: RepoAgentTeam['coordinator']) => {
    if (!member.model) {
      return null
    }
    const model = `${t('project.agentTeam.model', 'Model')}: ${member.model}`
    return member.effort
      ? `${model} · ${t('project.agentTeam.effort', 'Reasoning effort')}: ${member.effort}`
      : model
  }
  return (
    <details
      className="rounded-md border bg-background p-2 text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        {t('project.agentTeam.progress', 'Team progress')}
      </summary>
      <div className="mt-2 max-h-60 space-y-2 overflow-y-auto scrollbar-sleek">
        <ProjectAgentTeamRematch
          {...{ sessionId, target }}
          binding={rematchBinding}
          onRemapped={handleRemapped}
        />
        <ul className="space-y-1 text-xs">
          <li>
            <span className="font-medium">
              {t('project.agentTeam.coordinator', 'Coordinator')} ·{' '}
              {getAgentLabel(team.coordinator.agent)}
            </span>{' '}
            — {team.coordinator.responsibility}
            {modelInfo(team.coordinator) && (
              <span className="block break-words text-xs text-muted-foreground">
                {modelInfo(team.coordinator)}
              </span>
            )}
          </li>
          {team.workers.map((member, index) => (
            <li key={member.id}>
              <span className="font-medium">
                {t('project.agentTeam.worker', 'Worker {{number}}', { number: index + 1 })} ·{' '}
                {getAgentLabel(member.agent)}
              </span>{' '}
              — {member.responsibility}
              {modelInfo(member) && (
                <span className="block break-words text-xs text-muted-foreground">
                  {modelInfo(member)}
                </span>
              )}
            </li>
          ))}
        </ul>
        {tasks.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {unavailable
              ? t('project.agentTeam.tasksUnavailable', 'Task plan is not available yet.')
              : t('project.agentTeam.noTasks', 'No planned tasks yet.')}
          </p>
        )}
        {tasks.map((task) => {
          const executions = workers.filter((worker) => worker.taskId === task.id)
          const dependencies = taskDependencies(task)
          return (
            <section key={task.id} className="space-y-1 rounded-md border p-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{title(task.id)}</span>
                <span className="text-xs text-muted-foreground">{task.status}</span>
              </div>
              {dependencies.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('project.agentTeam.dependencies', 'Depends on {{tasks}}', {
                    tasks: dependencies.map(title).join(', ')
                  })}
                </p>
              )}
              {task.parent_id && (
                <p className="text-xs text-muted-foreground">
                  {t('project.agentTeam.parent', 'Parent step {{task}}', {
                    task: title(task.parent_id)
                  })}
                </p>
              )}
              {task.team?.error && <p className="text-xs text-destructive">{task.team.error}</p>}
              <details className="text-xs">
                <summary className="cursor-pointer">
                  {t('project.agentTeam.taskDetails', 'Task details')}
                </summary>
                <p className="whitespace-pre-wrap break-words">{task.spec}</p>
                {task.result && (
                  <p className="mt-2 whitespace-pre-wrap break-words">{task.result}</p>
                )}
              </details>
              {executions.map((worker) => (
                <div
                  key={worker.dispatchId}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="text-xs text-muted-foreground">
                    {worker.agent ?? worker.title} · {worker.state}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => openOrchestrationWorker(worker, target)}
                  >
                    {worker.state === 'completed' &&
                    (worker.chatSessionId || worker.liveness === 'live')
                      ? t('project.agentTeam.continue', 'Continue conversation')
                      : t('project.agentTeam.openWorker', 'Open worker')}
                  </Button>
                </div>
              ))}
              {['completed', 'accepted', 'failed', 'awaitingReview'].includes(task.status) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(!send && !task.team) || rerunning !== null}
                  onClick={() => void rerun(task.id)}
                >
                  {t('project.agentTeam.rerun', 'Rerun step')}
                </Button>
              )}
            </section>
          )
        })}
        {failed && (
          <p role="alert" className="text-xs text-destructive">
            {t('project.agentTeam.rerunFailed', 'The rerun request could not be sent.')}
          </p>
        )}
      </div>
    </details>
  )
}
