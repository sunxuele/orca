import type { RequestPermissionResponse } from '../../acp/generated/acp-protocol.generated'
import type { AcpPermissionHandler } from '../../acp/protocol/acp-permission-requests'
import { answerAcpPermission } from '../../acp/protocol/acp-permission-requests'
import {
  isRecord,
  type ZcodeCommandAck,
  type ZcodePendingInteraction,
  type ZcodeSnapshot
} from './zcode-protocol'
import { formatAckError } from './zcode-command-ack'
import { errorMessage } from './zcode-request-lifecycle'

type PermissionRequest = {
  sessionId: string
  toolCall: {
    toolCallId: string
    title: string
    status: string
    rawInput?: unknown
  }
  options: { optionId: string; name: string; kind: string }[]
}

type PermissionCallbacks = {
  sessionId: () => string | undefined
  getState: () => ZcodeSnapshot | null
  getHandler: () => AcpPermissionHandler | undefined
  sendCommand: (type: string, payload: Record<string, unknown>) => Promise<ZcodeCommandAck>
  isClosed: () => boolean
  diagnose: (message: string) => void
}

function mapPermissionKind(kind: unknown): string {
  switch (kind) {
    case 'allowOnce':
      return 'allow_once'
    case 'allowAlways':
      return 'allow_always'
    case 'deny':
      return 'reject_once'
    case 'custom':
      return 'custom'
    default:
      return 'custom'
  }
}

function mapPermissionOptions(rawOptions: unknown[]): PermissionRequest['options'] {
  return rawOptions.flatMap((option) => {
    if (!isRecord(option) || typeof option.optionId !== 'string' || option.optionId.length === 0) {
      return []
    }
    const label =
      typeof option.label === 'string' && option.label.trim().length > 0
        ? option.label
        : option.optionId
    return [{ optionId: option.optionId, name: label, kind: mapPermissionKind(option.kind) }]
  })
}

/** 桥接 ZCode permission 交互；只允许回传 handler 选择的已提供选项。 */
export class ZcodePermissionBridge {
  private readonly presentedInteractions = new Set<string>()
  private readonly permissionControllers = new Map<string, AbortController>()

  constructor(private readonly callbacks: PermissionCallbacks) {}

  sync(pending: ZcodePendingInteraction[]): void {
    const pendingIds = new Set(pending.map((interaction) => interaction.interactionId))
    for (const [id, controller] of this.permissionControllers) {
      if (!pendingIds.has(id)) {
        controller.abort()
        this.permissionControllers.delete(id)
      }
    }
    for (const id of this.presentedInteractions) {
      if (!pendingIds.has(id)) {
        this.presentedInteractions.delete(id)
      }
    }
    for (const interaction of pending) {
      if (!this.presentedInteractions.has(interaction.interactionId)) {
        this.present(interaction)
      }
    }
  }

  abortControllers(): void {
    for (const controller of this.permissionControllers.values()) {
      controller.abort()
    }
    this.permissionControllers.clear()
  }

  reset(): void {
    this.abortControllers()
    this.presentedInteractions.clear()
  }

  private present(interaction: ZcodePendingInteraction): void {
    const id = interaction.interactionId
    this.presentedInteractions.add(id)
    if (interaction.kind !== 'permission') {
      this.callbacks.diagnose(
        `ZCode ${interaction.kind} interaction ${id} is unsupported by this adapter; it was not resolved automatically`
      )
      return
    }
    const request = this.permissionRequest(interaction)
    if (!request) {
      this.callbacks.diagnose(
        `ZCode permission interaction ${id} has no usable options; it was not resolved`
      )
      return
    }
    const handler = this.callbacks.getHandler()
    if (!handler) {
      this.callbacks.diagnose(
        `ZCode permission interaction ${id} has no Orca handler; it was not resolved`
      )
      return
    }
    this.runHandler(id, request, handler)
  }

  private runHandler(id: string, request: PermissionRequest, handler: AcpPermissionHandler): void {
    const controller = new AbortController()
    this.permissionControllers.set(id, controller)
    void answerAcpPermission(request, { id, signal: controller.signal }, handler, (message) =>
      this.callbacks.diagnose(message)
    )
      .then((response) => this.handleAnswer(id, request, controller, response))
      .catch((failure: unknown) => {
        this.callbacks.diagnose(`ZCode permission bridge failed: ${errorMessage(failure)}`)
      })
  }

  private handleAnswer(
    id: string,
    request: PermissionRequest,
    controller: AbortController,
    response: RequestPermissionResponse
  ): void {
    if (this.permissionControllers.get(id) === controller) {
      this.permissionControllers.delete(id)
    }
    if (controller.signal.aborted || this.callbacks.isClosed()) {
      return
    }
    if (response.outcome.outcome !== 'selected') {
      return
    }
    const optionId = response.outcome.optionId
    if (!request.options.some((option) => option.optionId === optionId)) {
      return
    }
    const pending = this.callbacks.getState()?.pendingInteractions
    if (!Array.isArray(pending) || !pending.some((item) => item.interactionId === id)) {
      return
    }
    void this.resolveInteraction(id, optionId)
  }

  private async resolveInteraction(interactionId: string, optionId: string): Promise<void> {
    if (this.callbacks.isClosed()) {
      return
    }
    try {
      const ack = await this.callbacks.sendCommand('resolveInteraction', {
        interactionId,
        answer: { optionId }
      })
      if (ack.status === 'rejected' || ack.status === 'failed' || ack.status === 'stale') {
        this.callbacks.diagnose(
          `ZCode resolveInteraction ${interactionId} was ${ack.status}: ${formatAckError(ack, 'resolveInteraction')}`
        )
      }
    } catch (error) {
      this.callbacks.diagnose(
        `ZCode resolveInteraction ${interactionId} failed: ${errorMessage(error)}`
      )
    }
  }

  private permissionRequest(interaction: ZcodePendingInteraction): PermissionRequest | null {
    const payload = interaction.payload
    if (!isRecord(payload) || payload.kind !== 'permission') {
      return null
    }
    const rawOptions = Array.isArray(payload.options) ? payload.options : []
    const options = mapPermissionOptions(rawOptions)
    if (options.length === 0) {
      return null
    }
    const toolCallId =
      typeof payload.toolCallId === 'string' && payload.toolCallId.length > 0
        ? payload.toolCallId
        : interaction.interactionId
    const toolName = typeof payload.toolName === 'string' ? payload.toolName : ''
    const summary = typeof payload.summary === 'string' ? payload.summary : ''
    const detail = payload.detail
    const title = summary.trim() || toolName.trim() || toolCallId
    const rawInput =
      detail !== undefined
        ? detail
        : summary.trim() && summary.trim() !== title
          ? summary
          : undefined
    return {
      sessionId: this.callbacks.sessionId() ?? '',
      toolCall: {
        toolCallId,
        title,
        status: 'pending',
        ...(rawInput === undefined ? {} : { rawInput })
      },
      options
    }
  }
}
