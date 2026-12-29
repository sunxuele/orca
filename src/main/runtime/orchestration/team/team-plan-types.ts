// Zod-free team shapes for the orchestration DB worker; team-store.ts validates writes/reads on main.
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'

export type TeamStepReport = {
  outcome: 'succeeded' | 'failed'
  summary: string
  artifacts: { path: string; description: string }[]
}

export type TeamStepReview = { decision: 'accept' | 'rework'; reason: string }

export type TeamStepHistoryEntry = {
  taskId: string
  status: string
  attempt?: number
  report?: TeamStepReport
  error?: string
  review?: TeamStepReview
  assignedAt?: string
  reportedAt?: string
  reviewedAt?: string
}

export type TeamPlanStep = {
  key: string
  memberId: string
  topic?: string
  execution: 'auto' | 'fresh' | 'reuse'
  reusePlanId?: string
  reuseStepKey?: string
  reuseDispatchId?: string
  objective: string
  acceptance: string[]
  dependsOn: string[]
  taskId: string
  attempt: number
  status: 'pending' | 'running' | 'awaitingReview' | 'accepted' | 'failed'
  report?: TeamStepReport
  error?: string
  history: TeamStepHistoryEntry[]
  review?: TeamStepReview
  assignedAt?: string
  reportedAt?: string
  reviewedAt?: string
}

export type TeamPlan = {
  id: string
  sessionId: string
  workspaceId: string
  runId: string
  objective: string
  revision: number
  status: 'active' | 'completed' | 'cancelled'
  summary?: string
  team: RepoAgentTeam
  steps: TeamPlanStep[]
}

export type TeamSessionBinding = {
  sessionId: string
  workspaceId: string
  repoId: string
  provider: string
  mode: 'team' | 'none'
  team: RepoAgentTeam | null
  templateId?: string | null
}
