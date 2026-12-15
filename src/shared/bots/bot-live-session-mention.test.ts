import { describe, expect, it } from 'vitest'
import {
  botLiveSessionMentionLabel,
  botLiveSessionMentionToken,
  botLiveSessionMentions
} from './bot-live-session-mention'
import { botGroupAudience, botGroupDraftAudience } from './bot-group-mentions'

describe('bot live session mentions', () => {
  it('round-trips several references, stable ids and offsets, keeping titles out of addressing', () => {
    const first = botLiveSessionMentionToken({
      sessionId: 'session-1',
      title: 'Fix @everyone and [retry] `ship`'
    })
    const second = botLiveSessionMentionToken({
      sessionId: 'session-2',
      title: 'Ship release'
    })
    expect(first).not.toContain('@')
    expect(first).not.toContain('`')
    const text = `Compare ${first} with ${second}.`
    const mentions = botLiveSessionMentions(text)
    expect(mentions.map(({ sessionId }) => sessionId)).toEqual(['session-1', 'session-2'])
    expect(mentions.map(({ start, end }) => text.slice(start, end))).toEqual([first, second])
  })

  it('decodes a token title once, keeping literal entities, @, backticks and brackets', () => {
    const titles = [
      'Fix @everyone and [retry] `ship`',
      'A & B, literal &amp; and \\[path\\] \\ end',
      'Line\nTab\tend'
    ]
    for (const title of titles) {
      const token = botLiveSessionMentionToken({ sessionId: 'session-1', title })
      expect(botLiveSessionMentionLabel(token)).toBe(title.trim().replace(/[\r\n\t]+/g, ' '))
    }
  })

  it('keeps a session title @ from addressing or broadcasting to group members', () => {
    const token = botLiveSessionMentionToken({
      sessionId: 'session-1',
      title: 'Ping @everyone and @Release Bot'
    })
    const group = {
      members: [{ botId: 'bot-a', sessionId: 'session-a' }],
      replyMode: { kind: 'mentions' as const }
    }
    const bots = [{ id: 'bot-a', name: 'Release Bot' }]
    expect(botGroupDraftAudience(token, group, bots)).toEqual({ ids: [], addressed: false })
    expect(botGroupAudience(token, group, bots)).toEqual([])
  })
})
