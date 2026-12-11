import { z } from 'zod'
import { repoAgentTeamSchema, type RepoAgentTeam } from './repo-agent-team'

/** A named, reusable project team saved in global settings. Projects and workspaces only store its id. */
export const agentTeamTemplateSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  team: repoAgentTeamSchema
})

export const agentTeamTemplatesSchema = z
  .array(agentTeamTemplateSchema)
  .max(50)
  .refine((templates) => new Set(templates.map(({ id }) => id)).size === templates.length, {
    message: 'Template IDs must be unique'
  })

export type AgentTeamTemplate = z.infer<typeof agentTeamTemplateSchema>
export type AgentTeamTemplates = z.infer<typeof agentTeamTemplatesSchema>

export const EMPTY_AGENT_TEAM_TEMPLATES: AgentTeamTemplate[] = []

/** Settings anchor so a project can deep-link to the global template editor. */
export const AGENT_TEAM_TEMPLATES_SETTINGS_ANCHOR_ID = 'orchestration-agent-team-templates'

export type AgentTeamSettings = {
  /** Global templates; projects reference an id and conversations snapshot the resolved team. */
  agentTeamTemplates?: AgentTeamTemplate[]
}

/** Worktree and per-conversation team choices share one tri-state. Absent means inherit. */
export const agentTeamSelectionSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('inherit') }),
  z.object({ mode: z.literal('none') }),
  z.object({ mode: z.literal('template'), templateId: z.uuid() })
])

export type AgentTeamSelection = z.infer<typeof agentTeamSelectionSchema>

/** Worktree metadata stores no inherit row; later template edits must reach its new conversations. */
export const worktreeAgentTeamSettingSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }),
  z.object({ mode: z.literal('template'), templateId: z.uuid() })
])

export type WorktreeAgentTeamSetting = z.infer<typeof worktreeAgentTeamSettingSchema>

export function findAgentTeamTemplate(
  templates: readonly AgentTeamTemplate[] | undefined,
  templateId: string | null | undefined
): AgentTeamTemplate | null {
  if (!templateId) {
    return null
  }
  return templates?.find(({ id }) => id === templateId) ?? null
}

/** Resolve the saved team content; a deleted template yields no team instead of a stale snapshot. */
export function resolveAgentTeamTemplate(
  templates: readonly AgentTeamTemplate[] | undefined,
  templateId: string | null | undefined
): RepoAgentTeam | null {
  return findAgentTeamTemplate(templates, templateId)?.team ?? null
}

export type AgentTeamChoice =
  | { mode: 'team'; team: RepoAgentTeam; templateId: string | null }
  | { mode: 'none' }

/** One resolution for both the renderer preview and the host's frozen session binding. */
export function resolveAgentTeamChoice(input: {
  selection: AgentTeamSelection
  templates: readonly AgentTeamTemplate[] | undefined
  /** A worktree's own saved choice; absent inherits the project. */
  inherited?: WorktreeAgentTeamSetting
  repo: {
    agentTeam?: RepoAgentTeam | null
    defaultAgentTeamTemplateId?: string | null
  } | null
  /** A template deleted between choosing and creating is a refusal on the host, not a silent fallback. */
  missingTemplate: 'none' | 'error'
}): AgentTeamChoice {
  const chosen: AgentTeamSelection =
    input.selection.mode === 'inherit' && input.inherited ? input.inherited : input.selection
  if (chosen.mode === 'none') {
    return { mode: 'none' }
  }
  const templateId =
    chosen.mode === 'template'
      ? chosen.templateId
      : input.repo?.defaultAgentTeamTemplateId === undefined
        ? null
        : input.repo.defaultAgentTeamTemplateId
  if (templateId) {
    const template = findAgentTeamTemplate(input.templates, templateId)
    if (template) {
      return { mode: 'team', team: template.team, templateId }
    }
    if (input.missingTemplate === 'error') {
      throw new Error('The selected agent team template no longer exists. Choose another team.')
    }
    return { mode: 'none' }
  }
  if (chosen.mode === 'template' || input.repo?.defaultAgentTeamTemplateId === null) {
    return { mode: 'none' }
  }
  // Existing project teams stay authoritative until a template default is chosen.
  return input.repo?.agentTeam
    ? { mode: 'team', team: input.repo.agentTeam, templateId: null }
    : { mode: 'none' }
}
