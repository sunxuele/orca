import { translate } from '@/i18n/i18n'
import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'
import { optionSupportsEffort } from './remote-team-model-matching'
import {
  RemoteTeamModelError,
  type RemoteTeamModelDraftChoice,
  type RemoteTeamModelPlan,
  type RemoteTeamModelPlanRow,
  type RemoteTeamModelSelection
} from './remote-team-model-types'

type TeamMember = RepoAgentTeam['coordinator']

export function initialRemoteTeamModelDraftChoices(
  plan: RemoteTeamModelPlan
): Record<string, RemoteTeamModelDraftChoice> {
  const choices: Record<string, RemoteTeamModelDraftChoice> = {}
  for (const row of plan.rows) {
    choices[row.key] = {
      ...(row.initialModel !== undefined ? { modelId: row.initialModel } : {}),
      ...(row.initialEffort !== undefined ? { effort: row.initialEffort } : {}),
      effortChosen: row.initialEffortChosen
    }
  }
  return choices
}

export function remoteTeamModelChoiceComplete(
  row: RemoteTeamModelPlanRow,
  choice: RemoteTeamModelDraftChoice | undefined
): boolean {
  if (!choice?.modelId) {
    return false
  }
  const option = row.options.find((entry) => entry.id === choice.modelId)
  if (!option) {
    return false
  }
  if (row.originalEffort === undefined) {
    return true
  }
  if (!choice.effortChosen) {
    return false
  }
  return choice.effort === undefined || optionSupportsEffort(option, choice.effort)
}

export function remoteTeamModelChoiceAfterModel(
  row: RemoteTeamModelPlanRow,
  modelId: string
): RemoteTeamModelDraftChoice {
  const option = row.options.find((entry) => entry.id === modelId)
  if (!option) {
    return { modelId, effortChosen: row.originalEffort === undefined }
  }
  if (row.originalEffort === undefined) {
    return { modelId, effortChosen: true }
  }
  if (optionSupportsEffort(option, row.originalEffort)) {
    return { modelId, effort: row.originalEffort, effortChosen: true }
  }
  return { modelId, effortChosen: false }
}

export function remoteTeamModelChoiceAfterEffort(
  choice: RemoteTeamModelDraftChoice,
  effort: string | undefined
): RemoteTeamModelDraftChoice {
  const next: RemoteTeamModelDraftChoice = { ...choice, effortChosen: true }
  if (effort === undefined) {
    delete next.effort
  } else {
    next.effort = effort
  }
  return next
}

export function isRemoteTeamModelPlanComplete(
  plan: RemoteTeamModelPlan,
  choices: Readonly<Record<string, RemoteTeamModelDraftChoice>>
): boolean {
  return plan.rows.every((row) => remoteTeamModelChoiceComplete(row, choices[row.key]))
}

export function initialRemoteTeamModelSelections(
  plan: RemoteTeamModelPlan
): Record<string, RemoteTeamModelSelection> {
  const selections: Record<string, RemoteTeamModelSelection> = {}
  for (const row of plan.rows) {
    if (row.initialModel === undefined) {
      continue
    }
    selections[row.key] = {
      model: row.initialModel,
      ...(row.initialEffort !== undefined
        ? { effort: row.initialEffort }
        : row.originalEffort !== undefined && row.initialEffortChosen
          ? { clearedEffort: true as const }
          : {})
    }
  }
  return selections
}

function missingSelectionError(): RemoteTeamModelError {
  return new RemoteTeamModelError(
    'missing_selection',
    translate(
      'project.agentTeam.remoteModelMissingSelection',
      'Choose a model for every team member before continuing.'
    )
  )
}

function applyMemberSelection<T extends TeamMember>(
  member: T,
  row: RemoteTeamModelPlanRow | undefined,
  selection: RemoteTeamModelSelection | undefined,
  roleMatches: (row: RemoteTeamModelPlanRow) => boolean
): T {
  if (!member.model) {
    return member
  }
  if (!row || !roleMatches(row) || !selection?.model) {
    throw missingSelectionError()
  }
  const option = row.options.find((entry) => entry.id === selection.model)
  if (!option) {
    throw missingSelectionError()
  }
  if (row.originalEffort !== undefined) {
    if (selection.effort !== undefined) {
      if (selection.clearedEffort !== undefined) {
        throw missingSelectionError()
      }
      if (!optionSupportsEffort(option, selection.effort)) {
        throw missingSelectionError()
      }
    } else if (selection.clearedEffort !== true) {
      throw missingSelectionError()
    }
  }
  if (member.model === selection.model && member.effort === selection.effort) {
    return member
  }
  const next = { ...member, model: selection.model }
  if (selection.effort !== undefined) {
    next.effort = selection.effort
  } else if (row.originalEffort !== undefined) {
    delete next.effort
  }
  return next
}

/** Never mutates the input team; unchanged members and teams keep their identity. */
export function applyRemoteTeamModelSelections(
  team: RepoAgentTeam,
  plan: RemoteTeamModelPlan,
  selections: Readonly<Record<string, RemoteTeamModelSelection>>
): RepoAgentTeam {
  const rows = new Map(plan.rows.map((row) => [row.key, row]))
  const coordinator = applyMemberSelection(
    team.coordinator,
    rows.get('coordinator'),
    selections.coordinator,
    (row) => row.role.kind === 'coordinator'
  )
  const workers = team.workers.map((worker, index) => {
    const key = `worker:${index}`
    return applyMemberSelection(
      worker,
      rows.get(key),
      selections[key],
      (row) => row.role.kind === 'worker' && row.role.index === index && row.role.id === worker.id
    )
  })
  if (
    coordinator === team.coordinator &&
    workers.every((worker, index) => worker === team.workers[index])
  ) {
    return team
  }
  return { coordinator, workers }
}
