import { AgentLaunchPicker } from '@/components/agent/AgentLaunchPicker'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'

export function AgentSessionContinuationAgentField({
  fieldRef,
  pickerProps,
  status,
  showDetectionFailed
}: {
  fieldRef?: React.Ref<HTMLDivElement>
  pickerProps: React.ComponentProps<typeof AgentLaunchPicker>
  status: string | null
  showDetectionFailed: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      className="grid min-w-0 gap-1.5 outline-none"
      ref={fieldRef}
      tabIndex={-1}
      role="group"
      aria-label={t('components.agentSessionContinuation.agent', 'Agent')}
    >
      <label className="text-[13px] font-medium">
        {t('components.agentSessionContinuation.agent', 'Agent')}
      </label>
      <AgentLaunchPicker {...pickerProps} />
      {status ? <p className="text-xs text-muted-foreground">{status}</p> : null}
      {showDetectionFailed ? (
        <DialogError>
          {t(
            'components.agentSessionContinuation.detectionFailed',
            'Could not detect Agents on this workspace host.'
          )}
        </DialogError>
      ) : null}
    </div>
  )
}
