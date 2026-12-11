import { expect, it } from 'vitest'
import { acpNamedTurnMatches } from './acp-structured-stop'

it.each([
  [undefined, null, null, undefined, true],
  ['turn-1', 'turn-1', null, undefined, true],
  // The default cancel keeps the lane fallback for prompt-only work.
  ['turn-1', null, 'turn-1', undefined, true],
  ['turn-1', null, 'turn-2', undefined, false],
  ['turn-1', 'turn-2', 'turn-1', undefined, false],
  ['turn-1', 'turn-1', null, true, true],
  // Strict fallback requires the journal resolver; a null result may not borrow the lane's turn.
  ['turn-1', null, 'turn-1', true, false],
  ['turn-1', null, null, true, false],
  ['turn-1', 'turn-2', 'turn-1', true, false]
] as const)(
  'matches a named ACP turn for %s',
  (turnId, journalTurnId, laneTurnId, required, matches) => {
    expect(acpNamedTurnMatches(turnId, journalTurnId, journalTurnId ?? laneTurnId, required)).toBe(
      matches
    )
  }
)
