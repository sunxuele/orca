import { expect, it } from 'vitest'
import { agentSessionCompactionRow } from '../../../shared/agent-session/conversation-context/agent-session-compaction'
import { GENERIC_ACP_DIALECT, type AcpDialect } from '../acp-dialects/acp-dialect'
import type { ProviderTimelineEvent } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import { AcpTimelineTranslator } from './acp-timeline-translator'

const SESSION = 'session-1'
const COMPACTION_DIALECT: AcpDialect = {
  ...GENERIC_ACP_DIALECT,
  clientCapabilities: { session: { compaction: {} } }
}
const update = (value: unknown) => ({ sessionId: SESSION, update: value })
const completed = (compactionId = 'compact-1') =>
  update({ sessionUpdate: 'compaction_update', compactionId, status: 'completed' })

function compactionRows(events: readonly ProviderTimelineEvent[]) {
  return events.filter(
    (event) =>
      event.type === 'item.close' &&
      event.body.kind === 'status' &&
      event.body.presentation === 'compaction'
  )
}

it.each([
  { name: 'in_progress', update: { status: 'in_progress' } },
  { name: 'failed', update: { status: 'failed', error: 'summarizer failed' } },
  { name: 'cancelled', update: { status: 'cancelled' } },
  { name: 'an unknown status', update: { status: 'queued' } }
])('does not record a compaction row for $name', ({ update: fields }) => {
  const lane = new AcpTimelineTranslator({
    sessionId: SESSION,
    dialect: COMPACTION_DIALECT
  })
  lane.openPrompt('prompt-1', 1)
  const events = lane.notification(
    'session/update',
    update({ sessionUpdate: 'compaction_update', compactionId: 'compact-1', ...fields }),
    2
  )
  expect(compactionRows(events)).toEqual([])
})

it('records a durable row only when a capable dialect reports completed compaction', () => {
  const lane = new AcpTimelineTranslator({
    sessionId: SESSION,
    dialect: COMPACTION_DIALECT
  })
  lane.openPrompt('prompt-1', 1)
  const events = lane.notification('session/update', completed(), 2)
  expect(compactionRows(events)).toEqual([
    {
      type: 'item.close',
      item: 'compaction:compact-1',
      body: agentSessionCompactionRow(),
      join: { thread: SESSION, turn: 'prompt:prompt-1' }
    }
  ])
  expect(
    compactionRows(
      lane.notification(
        'session/update',
        update({ sessionUpdate: 'usage_update', size: 200000, used: 12000 }),
        3
      )
    )
  ).toEqual([])
})

it('leaves a dialect without explicit compaction capability on its existing frame path', () => {
  const lane = new AcpTimelineTranslator({
    sessionId: SESSION,
    dialect: GENERIC_ACP_DIALECT
  })
  lane.openPrompt('prompt-1', 1)
  const events = lane.notification('session/update', completed(), 2)
  expect(compactionRows(events)).toEqual([])
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'provider.frame', frameKind: 'compaction_update' })
  )
})

it('keeps the manual /compact success row unique and ignores replay or history', () => {
  const lane = new AcpTimelineTranslator({
    sessionId: SESSION,
    dialect: COMPACTION_DIALECT
  })
  lane.openPrompt('compact-1', 1, 'compact:1')
  const during = lane.notification('session/update', completed('manual-id'), 2)
  const ended = lane.promptResult('compact-1', { stopReason: 'end_turn' }, 3)
  expect(compactionRows(during)).toEqual([])
  expect(compactionRows(ended)).toEqual([
    expect.objectContaining({ item: 'compaction:compact:1', join: { thread: SESSION } })
  ])

  const replayLane = new AcpTimelineTranslator({
    sessionId: SESSION,
    dialect: COMPACTION_DIALECT
  })
  replayLane.openPrompt('prompt-2', 4)
  expect(
    compactionRows(
      replayLane.notification(
        'session/update',
        { ...completed('replayed-id'), _meta: { isReplay: true } },
        5
      )
    )
  ).toEqual([])

  const loadLane = new AcpTimelineTranslator({
    sessionId: SESSION,
    dialect: COMPACTION_DIALECT
  })
  loadLane.beginLoad()
  expect(
    compactionRows(loadLane.notification('session/update', completed('loaded-id'), 6))
  ).toEqual([])
  loadLane.finishLoad()
})

it('uses a capable dialect compaction report for an ordinary turn completion', () => {
  const dialect: AcpDialect = {
    ...COMPACTION_DIALECT,
    compactionUpdate: (value) => {
      const marker =
        value._meta && 'fixtureCompaction' in value._meta
          ? value._meta.fixtureCompaction
          : undefined
      return marker === 'started' || marker === 'completed'
        ? { compactionId: 'custom-1', status: marker === 'started' ? 'in_progress' : 'completed' }
        : undefined
    }
  }
  const lane = new AcpTimelineTranslator({ sessionId: SESSION, dialect })
  lane.openPrompt('prompt-1', 1)
  const started = lane.notification(
    'session/update',
    update({ sessionUpdate: 'session_info_update', _meta: { fixtureCompaction: 'started' } }),
    2
  )
  const finished = lane.notification(
    'session/update',
    update({ sessionUpdate: 'session_info_update', _meta: { fixtureCompaction: 'completed' } }),
    3
  )
  expect(compactionRows(started)).toEqual([])
  expect(compactionRows(finished)).toEqual([
    expect.objectContaining({ item: 'compaction:custom-1' })
  ])
})
