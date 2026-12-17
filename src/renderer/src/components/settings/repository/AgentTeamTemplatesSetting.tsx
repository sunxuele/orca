import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useAgentMenuObservation } from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { useAgentLaunchPickerInventory } from '@/components/agent/use-agent-launch-picker-inventory'
import { sourceControlRepoAgentRows } from '@/lib/source-control/ai/source-control-agent-picker'
import {
  isAgentMenuZeroReady,
  listAgentPickerEntries
} from '../../../../../shared/agent-launch/picker/agent-launch-picker-listing'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  repoAgentTeamSchema,
  type RepoAgentTeam
} from '../../../../../shared/repository/repo-agent-team'
import {
  agentTeamTemplatesSchema,
  type AgentTeamTemplate
} from '../../../../../shared/repository/agent-team-template'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { AgentTeamMemberFields, AgentTeamWorkerEditor } from './AgentTeamMemberEditor'

type Member = RepoAgentTeam['coordinator']
type Draft = Pick<AgentTeamTemplate, 'name' | 'team'>

const emptyMember = (): Member => ({ agent: 'codex', responsibility: '' })
const emptyWorker = (): RepoAgentTeam['workers'][number] => ({
  ...emptyMember(),
  id: createNonSecureContextUuid()
})

async function persistTeamTemplates(args: {
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
  templates: AgentTeamTemplate[]
  onSaved: () => void
  setSaving: (saving: boolean) => void
  setFailed: (failed: boolean) => void
}): Promise<void> {
  args.setSaving(true)
  args.setFailed(false)
  try {
    await args.updateSettings({ agentTeamTemplates: args.templates })
    args.onSaved()
  } catch {
    args.setFailed(true)
  } finally {
    args.setSaving(false)
  }
}

/** Global-only editor for named project teams; repos and workspaces reference these by id. */
export function AgentTeamTemplatesSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const templates = settings.agentTeamTemplates ?? []
  const [draft, setDraft] = useState<Draft | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  // The project host owns the available agent catalog; no repos still leaves the editor usable.
  const repo = useAppStore((state) => state.repos[0] ?? null)
  const rows = sourceControlRepoAgentRows(repo)
  const observation = useAgentMenuObservation(rows.target, true, rows.detectionTarget)
  const inventory = useAgentLaunchPickerInventory(undefined, observation.model, true)
  const listed = isAgentMenuZeroReady(observation.model)
    ? []
    : listAgentPickerEntries(inventory, '')
  const entries = listed.filter((entry) => {
    if (!entry.surfaces.includes('chat')) {
      return false
    }
    // ZCode 会话内才列模型，无静态模型目录。
    if (entry.agent === 'zcode') {
      return true
    }
    return (
      !entry.catalog.unavailable &&
      entry.catalog.origin !== 'unknown' &&
      (entry.catalog.models.length > 0 || entry.agent === 'dsh')
    )
  })
  const draftSchema = draft ? repoAgentTeamSchema.safeParse(draft.team) : null
  const canSave = Boolean(draft && draft.name.trim() && draftSchema?.success)

  function beginCreate(): void {
    setEditingId(null)
    setDraft({
      name: t('project.agentTeam.newTemplateName', 'New team'),
      team: {
        coordinator: { ...emptyMember(), agent: entries[0]?.agent ?? 'codex' },
        workers: [emptyWorker()]
      }
    })
    setFailed(false)
  }

  function beginEdit(template: AgentTeamTemplate): void {
    setEditingId(template.id)
    setDraft({ name: template.name, team: structuredClone(template.team) })
    setFailed(false)
  }

  function cancelDraft(): void {
    setDraft(null)
    setEditingId(null)
    setFailed(false)
  }

  async function saveDraft(): Promise<void> {
    if (!draft || !draftSchema?.success) {
      return
    }
    const next = editingId
      ? templates.map((template) =>
          template.id === editingId
            ? { ...template, name: draft.name.trim(), team: draftSchema.data }
            : template
        )
      : [
          ...templates,
          { id: createNonSecureContextUuid(), name: draft.name.trim(), team: draftSchema.data }
        ]
    const parsed = agentTeamTemplatesSchema.safeParse(next)
    if (!parsed.success) {
      setFailed(true)
      return
    }
    await persistTeamTemplates({
      updateSettings,
      templates: parsed.data,
      onSaved: cancelDraft,
      setSaving,
      setFailed
    })
  }

  async function deleteTemplate(templateId: string): Promise<void> {
    const parsed = agentTeamTemplatesSchema.safeParse(
      templates.filter((template) => template.id !== templateId)
    )
    if (!parsed.success) {
      setFailed(true)
      return
    }
    await persistTeamTemplates({
      updateSettings,
      templates: parsed.data,
      onSaved: () => {
        setConfirmDeleteId(null)
        if (editingId === templateId) {
          cancelDraft()
        }
      },
      setSaving,
      setFailed
    })
  }

  return (
    <div className="space-y-3 py-4">
      <div className="space-y-1">
        <div className="text-sm font-semibold">
          {t('project.agentTeam.templatesTitle', 'Team templates')}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'project.agentTeam.templatesDescription',
            'Create reusable coordinator and worker teams. Projects default to a template; each new worktree and conversation inherits it until changed.'
          )}
        </p>
      </div>
      {templates.length === 0 && !draft && (
        <p className="text-xs text-muted-foreground">
          {t(
            'project.agentTeam.templatesEmpty',
            'No team templates yet. Projects with an existing agent team keep using it until you choose a template or no team.'
          )}
        </p>
      )}
      {templates.map((template) =>
        confirmDeleteId === template.id ? (
          <div
            key={template.id}
            className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
          >
            <span className="min-w-0 flex-1">
              {t('project.agentTeam.deleteConfirm', 'Delete “{{name}}”?', {
                name: template.name
              })}
            </span>
            <Button
              variant="destructive"
              size="sm"
              disabled={saving}
              onClick={() => void deleteTemplate(template.id)}
            >
              {t('project.agentTeam.delete', 'Delete')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteId(null)}>
              {t('project.agentTeam.cancel', 'Cancel')}
            </Button>
          </div>
        ) : (
          <div
            key={template.id}
            className="flex flex-wrap items-center gap-2 rounded-md border p-3"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{template.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {t('project.agentTeam.templateSummary', '{{coordinator}} + {{count}} workers', {
                  coordinator: getAgentLabel(template.team.coordinator.agent),
                  count: template.team.workers.length
                })}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => beginEdit(template)}>
              {t('project.agentTeam.edit', 'Edit')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('project.agentTeam.delete', 'Delete')}
              onClick={() => setConfirmDeleteId(template.id)}
            >
              <Trash2 />
            </Button>
          </div>
        )
      )}
      {draft ? (
        <div className="space-y-3 rounded-md border p-3">
          <div className="space-y-1">
            <label htmlFor="agent-team-template-name" className="text-xs text-muted-foreground">
              {t('project.agentTeam.templateName', 'Template name')}
            </label>
            <Input
              id="agent-team-template-name"
              value={draft.name}
              disabled={saving}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          {entries.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t(
                'project.agentTeam.noAvailableAgents',
                'No agents could be confirmed available on this project host.'
              )}
            </p>
          )}
          <AgentTeamMemberFields
            label={t('project.agentTeam.coordinator', 'Coordinator')}
            member={draft.team.coordinator}
            entries={entries}
            onChange={(coordinator) => setDraft({ ...draft, team: { ...draft.team, coordinator } })}
          />
          {draft.team.workers.map((worker, index) => (
            <AgentTeamWorkerEditor
              key={worker.id}
              label={t('project.agentTeam.worker', 'Worker {{number}}', { number: index + 1 })}
              worker={worker}
              entries={entries}
              saving={saving}
              canRemove={draft.team.workers.length > 1}
              onChange={(next) =>
                setDraft({
                  ...draft,
                  team: {
                    ...draft.team,
                    workers: draft.team.workers.map((row) => (row.id === worker.id ? next : row))
                  }
                })
              }
              onRemove={() =>
                setDraft({
                  ...draft,
                  team: {
                    ...draft.team,
                    workers: draft.team.workers.filter((row) => row.id !== worker.id)
                  }
                })
              }
            />
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setDraft({
                  ...draft,
                  team: {
                    ...draft.team,
                    workers: [
                      ...draft.team.workers,
                      { ...emptyWorker(), agent: entries[0]?.agent ?? 'codex' }
                    ]
                  }
                })
              }
            >
              {t('project.agentTeam.addWorker', 'Add worker')}
            </Button>
            <Button size="sm" disabled={saving || !canSave} onClick={() => void saveDraft()}>
              {editingId
                ? t('project.agentTeam.saveTemplate', 'Save template')
                : t('project.agentTeam.createTemplate', 'Create template')}
            </Button>
            <Button variant="ghost" size="sm" disabled={saving} onClick={cancelDraft}>
              {t('project.agentTeam.cancel', 'Cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" size="sm" onClick={beginCreate}>
          <Plus />
          {t('project.agentTeam.newTemplate', 'New template')}
        </Button>
      )}
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {t('project.agentTeam.templateSaveFailed', 'Could not save the team templates.')}
        </p>
      )}
    </div>
  )
}
