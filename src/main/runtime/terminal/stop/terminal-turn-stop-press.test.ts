import { afterEach, expect, it, vi } from 'vitest'
import { WRITE_ACCEPTED } from '../../../../shared/terminal/pty/lifecycle/pty-write-settlement'
import { pressPacedTerminalTurnStop, type PacedTerminalTurnStop } from './terminal-turn-stop-press'

const ESC = '\x1b'
const target = {
  ptyId: 'pty-1',
  handle: 'term_worker',
  paneKey: 'tab:1',
  mailbox: 'dispatch:d1',
  processIncarnation: 'incarnation-1',
  hookStartedAt: 1
}

function press(overrides: Partial<PacedTerminalTurnStop> = {}) {
  let pressable = true
  const written: string[] = []
  const release = vi.fn()
  const input: PacedTerminalTurnStop = {
    agent: 'opencode',
    keys: [ESC, ESC],
    target,
    lease: { holds: () => pressable, release },
    foreground: async () => 'agent',
    hasTrustedScreen: () => false,
    catchUp: async () => {},
    resolveTarget: () => target,
    ownsMailbox: () => true,
    mayPress: () => pressable,
    write: async (data) => {
      written.push(data)
      return WRITE_ACCEPTED
    },
    ...overrides
  }
  return {
    input,
    written,
    release,
    stopPressing: () => {
      pressable = false
    }
  }
}

afterEach(() => vi.useRealTimers())

it('paces the known Stop keys by AGENT_SMART_KEY_STEP_MS', async () => {
  vi.useFakeTimers()
  const { input, written, release } = press()
  const pressing = pressPacedTerminalTurnStop(input)
  await vi.advanceTimersByTimeAsync(100)
  expect(written).toEqual([ESC])
  await vi.advanceTimersByTimeAsync(20)
  await pressing
  expect(written).toEqual([ESC, ESC])
  expect(release).not.toHaveBeenCalled()
})

it('aborts before the second key when the turn or foreground no longer holds', async () => {
  vi.useFakeTimers()
  const { input, written, release, stopPressing } = press()
  const pressing = pressPacedTerminalTurnStop(input)
  await vi.advanceTimersByTimeAsync(100)
  expect(written).toEqual([ESC])
  stopPressing()
  await vi.advanceTimersByTimeAsync(20)
  await pressing
  expect(written).toEqual([ESC])
  expect(release).toHaveBeenCalledWith(false)
})
