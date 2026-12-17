import { appendFile } from 'node:fs/promises'
import { afterEach, expect, it } from 'vitest'
import { readAntigravityTeamCompactionId } from './antigravity-team-compaction'
import {
  cleanupAntigravityReconcileHarnesses,
  setupAntigravityReconcileHarness,
  TEST_PROVIDER_SESSION_ID
} from './antigravity-transcript-reconcile.test-fixture'

const userLine = (stepIndex: number, text: string) =>
  JSON.stringify({
    step_index: stepIndex,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    status: 'DONE',
    content: `<USER_REQUEST>${text}</USER_REQUEST>`
  })
const bareUserLine = (stepIndex: number, text: string) =>
  JSON.stringify({
    step_index: stepIndex,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    status: 'DONE',
    content: text
  })
const replyLine = (stepIndex: number, text: string) =>
  JSON.stringify({
    step_index: stepIndex,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    content: text
  })
const checkpointPrompt =
  'You are continuing work on the task described above, but you have lost access to the full ' +
  'conversation history, and need to resume work efficiently using the progress summary below:'
const checkpointLine = (
  stepIndex: number,
  text: string,
  overrides: { status?: string; source?: string; content?: string; prefix?: string } = {}
) =>
  JSON.stringify({
    step_index: stepIndex,
    source: overrides.source ?? 'SYSTEM',
    type: 'CHECKPOINT',
    status: overrides.status ?? 'DONE',
    content:
      overrides.content ??
      `${overrides.prefix ?? ''}# Resuming from a compaction\n\n${checkpointPrompt}\n\n${text}`
  })

afterEach(cleanupAntigravityReconcileHarnesses)

it('reads automatic compaction checkpoints without recounting manual compactions', async () => {
  const harness = await setupAntigravityReconcileHarness('session-57551-team-compaction')
  const id = (step: number) => `antigravity-checkpoint:${TEST_PROVIDER_SESSION_ID}:${step}`

  await harness.writeTranscript([
    userLine(0, 'Inspect the build'),
    replyLine(1, 'Build inspected.'),
    checkpointLine(2, 'Automatic summary.'),
    bareUserLine(3, '/compact')
  ])
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(2))
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(2))

  await appendFile(harness.transcriptPath, `${checkpointLine(4, 'Manual summary.')}\n`, 'utf8')
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(2))

  await appendFile(
    harness.transcriptPath,
    [
      replyLine(5, 'Compacted context.'),
      userLine(6, '/compact keep working'),
      checkpointLine(7, 'Second manual summary.'),
      userLine(8, 'Continue the build'),
      replyLine(9, 'Build continued.'),
      checkpointLine(10, 'Later automatic summary.', { prefix: 'Step Id: 10\n' })
    ]
      .map((line) => `${line}\n`)
      .join(''),
    'utf8'
  )
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(10))

  await harness.writeTranscript([
    userLine(12, 'Fresh start'),
    checkpointLine(13, 'Fresh automatic summary.')
  ])
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(13))
})

it('ignores failed, canceled, and non-summary checkpoints', async () => {
  const harness = await setupAntigravityReconcileHarness('session-57551-team-compaction-failures')
  const id = (step: number) => `antigravity-checkpoint:${TEST_PROVIDER_SESSION_ID}:${step}`

  await harness.writeTranscript([
    userLine(0, 'Inspect the build'),
    checkpointLine(2, 'Automatic summary.')
  ])
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(2))

  await appendFile(
    harness.transcriptPath,
    [
      checkpointLine(4, 'Failed summary.', { status: 'ERROR' }),
      checkpointLine(5, 'Canceled summary.', { status: 'CANCELED' }),
      checkpointLine(6, '', { content: 'Step was canceled: interrupted' }),
      checkpointLine(7, 'Model source summary.', { source: 'MODEL' })
    ]
      .map((line) => `${line}\n`)
      .join(''),
    'utf8'
  )
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(2))

  await appendFile(
    harness.transcriptPath,
    `${checkpointLine(8, 'Recovered automatic summary.')}\n`,
    'utf8'
  )
  expect(await readAntigravityTeamCompactionId(harness.record)).toBe(id(8))
})
