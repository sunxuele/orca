import React from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  initialRemoteTeamModelDraftChoices,
  isRemoteTeamModelPlanComplete,
  remoteTeamModelChoiceAfterEffort,
  remoteTeamModelChoiceAfterModel
} from '@/lib/remote-team-model-choice'
import type {
  RemoteTeamModelCatalogOption,
  RemoteTeamModelDraftChoice,
  RemoteTeamModelPlanRow,
  RemoteTeamModelSelection
} from '@/lib/remote-team-model-types'
import {
  cancelRemoteTeamModelDialog,
  confirmRemoteTeamModelDialog,
  type RemoteTeamModelDialogRequest
} from '@/lib/remote-team-model-dialog-store'

const DEFAULT_EFFORT_VALUE = '__model_default__'

function selectedOptionOf(
  row: RemoteTeamModelPlanRow,
  choice: RemoteTeamModelDraftChoice | undefined
): RemoteTeamModelCatalogOption | undefined {
  return choice?.modelId ? row.options.find((option) => option.id === choice.modelId) : undefined
}

function isCrossProvider(
  row: RemoteTeamModelPlanRow,
  option: RemoteTeamModelCatalogOption | undefined
): boolean {
  const original = row.originalProvider?.toLowerCase()
  const selected = option?.provider?.toLowerCase()
  return original !== undefined && selected !== undefined && original !== selected
}

function roleLabel(row: RemoteTeamModelPlanRow, t: Translate): string {
  return row.role.kind === 'coordinator'
    ? t('project.agentTeam.coordinator', 'Coordinator')
    : t('project.agentTeam.worker', 'Worker {{number}}', { number: row.role.index + 1 })
}

function ModelRow({
  row,
  choice,
  idPrefix,
  onChange
}: {
  row: RemoteTeamModelPlanRow
  choice: RemoteTeamModelDraftChoice | undefined
  idPrefix: string
  onChange: (next: RemoteTeamModelDraftChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const option = selectedOptionOf(row, choice)
  const modelSelectId = `${idPrefix}-model`
  const effortSelectId = `${idPrefix}-effort`
  const effortItems: { value: string; label: string }[] =
    option && option.effortChoices.length > 0
      ? [...option.effortChoices]
      : [
          {
            value: DEFAULT_EFFORT_VALUE,
            label: t('project.agentTeam.remoteModelDefaultEffort', 'Model default')
          }
        ]
  if (!effortItems.some((item) => item.value === DEFAULT_EFFORT_VALUE)) {
    effortItems.push({
      value: DEFAULT_EFFORT_VALUE,
      label: t('project.agentTeam.remoteModelDefaultEffort', 'Model default')
    })
  }
  const effortValue = choice?.effort ?? (choice?.effortChosen ? DEFAULT_EFFORT_VALUE : '')
  const originalName = [
    row.originalModel,
    row.originalEffort
      ? ` · ${t('project.agentTeam.effort', 'Reasoning effort')} ${row.originalEffort}`
      : ''
  ].join('')

  return (
    <section className="min-w-0 space-y-2 rounded-lg border border-input px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <Label variant="dialog-field" className="min-w-0">
          {roleLabel(row, t)} · {row.agentLabel}
        </Label>
        <span className="min-w-0 text-xs break-words text-muted-foreground">
          {row.responsibility}
        </span>
      </div>
      <p className="min-w-0 text-xs break-all text-muted-foreground">
        {t('project.agentTeam.remoteModelOriginal', 'Original')}:{' '}
        <span className="font-mono">{originalName}</span>
      </p>
      <div className="space-y-1">
        <Label variant="dialog-field" htmlFor={modelSelectId}>
          {t('project.agentTeam.model', 'Model')}
        </Label>
        <Select
          value={choice?.modelId ?? ''}
          onValueChange={(value) => onChange(remoteTeamModelChoiceAfterModel(row, value))}
        >
          <SelectTrigger id={modelSelectId} size="sm" className="w-full">
            <SelectValue
              placeholder={t('project.agentTeam.remoteModelChooseModel', 'Choose a model')}
            />
          </SelectTrigger>
          <SelectContent>
            {row.options.map((entry) => (
              <SelectItem
                key={entry.id}
                value={entry.id}
                description={`${entry.description ? `${entry.description} · ` : ''}${entry.id}`}
              >
                {entry.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {option && option.id !== option.label ? (
          <p className="font-mono text-xs break-all text-muted-foreground">{option.id}</p>
        ) : null}
      </div>
      {row.originalEffort !== undefined ? (
        <div className="space-y-1">
          <Label variant="dialog-field" htmlFor={effortSelectId}>
            {t('project.agentTeam.effort', 'Reasoning effort')}
          </Label>
          <Select
            value={effortValue}
            disabled={!option}
            onValueChange={(value) =>
              onChange(
                remoteTeamModelChoiceAfterEffort(
                  choice ?? { effortChosen: false },
                  value === DEFAULT_EFFORT_VALUE ? undefined : value
                )
              )
            }
          >
            <SelectTrigger id={effortSelectId} size="sm" className="w-full">
              <SelectValue
                placeholder={t('project.agentTeam.remoteModelChooseEffort', 'Choose an effort')}
              />
            </SelectTrigger>
            <SelectContent>
              {effortItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {option && !choice?.effortChosen ? (
            <p className="text-xs leading-normal text-status-warning-text">
              {t(
                'project.agentTeam.remoteModelEffortRequired',
                '{{model}} does not offer {{effort}}. Choose an effort to keep this member launchable.',
                { model: option.label, effort: row.originalEffort }
              )}
            </p>
          ) : null}
        </div>
      ) : null}
      {isCrossProvider(row, option) ? (
        <p className="text-xs leading-normal text-status-warning-text">
          {t(
            'project.agentTeam.remoteModelCrossProvider',
            'Cross-provider: {{model}} comes from {{provider}} instead of {{originalProvider}}.',
            {
              model: option?.label ?? row.originalModel,
              provider: option?.provider ?? '',
              originalProvider: row.originalProvider
            }
          )}
        </p>
      ) : null}
      {row.match === 'remembered' ? (
        <p className="text-xs leading-normal text-muted-foreground">
          {t('project.agentTeam.remoteModelRemembered', 'Saved choice on this host.')}
        </p>
      ) : row.match === 'ambiguous' ? (
        <p className="text-xs leading-normal text-muted-foreground">
          {t(
            'project.agentTeam.remoteModelAmbiguous',
            'Several models match {{model}} on this host. Choose one.',
            { model: row.originalModel }
          )}
        </p>
      ) : row.match === 'none' ? (
        <p className="text-xs leading-normal text-muted-foreground">
          {t(
            'project.agentTeam.remoteModelNoMatch',
            'No model matches {{model}} on this host. Choose any available model.',
            { model: row.originalModel }
          )}
        </p>
      ) : null}
    </section>
  )
}

export function RemoteTeamModelDialogModal({
  request
}: {
  request: RemoteTeamModelDialogRequest
}): React.JSX.Element {
  const t = useTranslate()
  const [choices, setChoices] = React.useState<Record<string, RemoteTeamModelDraftChoice>>(() =>
    initialRemoteTeamModelDraftChoices(request.plan)
  )
  const idPrefix = React.useId()
  const { plan } = request
  const complete = isRemoteTeamModelPlanComplete(plan, choices)
  const confirm = () => {
    if (!complete) {
      return
    }
    const selections: Record<string, RemoteTeamModelSelection> = {}
    for (const row of plan.rows) {
      const choice = choices[row.key]
      if (!choice?.modelId) {
        return
      }
      selections[row.key] = {
        model: choice.modelId,
        ...(choice.effort !== undefined
          ? { effort: choice.effort }
          : row.originalEffort !== undefined && choice.effortChosen
            ? { clearedEffort: true as const }
            : {})
      }
    }
    confirmRemoteTeamModelDialog(request, selections)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          cancelRemoteTeamModelDialog(request)
        }
      }}
    >
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {t('project.agentTeam.remoteModelTitle', 'Choose models on {{host}}', {
              host: plan.hostName
            })}
          </DialogTitle>
          <DialogDescription size="compact">
            {t(
              'project.agentTeam.remoteModelDescription',
              'Choose a model for each team member; your choices are remembered for {{host}}.',
              { host: plan.hostName }
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {plan.rows.map((row) => (
            <ModelRow
              key={row.key}
              row={row}
              choice={choices[row.key]}
              idPrefix={`${idPrefix}-${row.key}`}
              onChange={(next) => setChoices((current) => ({ ...current, [row.key]: next }))}
            />
          ))}
        </div>
        <DialogFooter>
          <DialogCancel />
          <Button type="button" size="sm" disabled={!complete} onClick={confirm}>
            {t('project.agentTeam.remoteModelConfirm', 'Use these models')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
