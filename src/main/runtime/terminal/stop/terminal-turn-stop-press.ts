import { AGENT_SMART_KEY_STEP_MS } from '../../../../shared/terminal/input/agent-smart-keys'
import type { WriteSettlement } from '../../../../shared/terminal/pty/lifecycle/pty-write-settlement'
import type { TerminalTurnStopLease, TerminalTurnStopTarget } from './terminal-turn-stops'

export type PacedTerminalTurnStop = {
  agent: string | null | undefined
  keys: readonly string[]
  target: TerminalTurnStopTarget
  lease: TerminalTurnStopLease
  /** The agent itself must be in front: a shell, or a program the agent started, gets no key. */
  foreground: () => Promise<string>
  hasTrustedScreen: () => boolean
  catchUp: () => Promise<void>
  resolveTarget: () => TerminalTurnStopTarget | null
  ownsMailbox: (target: TerminalTurnStopTarget) => boolean
  mayPress: (target: TerminalTurnStopTarget) => boolean
  write: (data: string) => WriteSettlement | Promise<WriteSettlement>
}

/** Press each known Stop key in order, re-proving turn, foreground and fence before every write. */
export async function pressPacedTerminalTurnStop(input: PacedTerminalTurnStop): Promise<void> {
  for (const [index, key] of input.keys.entries()) {
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, AGENT_SMART_KEY_STEP_MS))
    }
    if (!(await canPress(input))) {
      input.lease.release(index === 0 && input.agent === 'antigravity')
      return
    }
    let settlement: WriteSettlement
    try {
      settlement = await input.write(key)
    } catch {
      return
    }
    if (settlement.outcome === 'refused') {
      input.lease.release()
      return
    }
  }
}

async function canPress(input: PacedTerminalTurnStop): Promise<boolean> {
  let foreground = await input.foreground()
  if (foreground === 'agent' && input.agent === 'antigravity' && !input.hasTrustedScreen()) {
    await input.catchUp()
    foreground = await input.foreground()
  }
  // Every binding is read again: the Dispatch, its mailbox or the turn may have moved meanwhile.
  const current = foreground === 'agent' ? input.resolveTarget() : null
  return (
    current !== null &&
    current.ptyId === input.target.ptyId &&
    current.processIncarnation === input.target.processIncarnation &&
    // A hook turn that appeared or changed during the read may be a newer turn.
    current.hookStartedAt === input.target.hookStartedAt &&
    input.lease.holds() &&
    input.ownsMailbox(current) &&
    input.mayPress(current)
  )
}
