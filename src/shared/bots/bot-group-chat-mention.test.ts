import { describe, expect, it } from 'vitest'
import { botGroupAudience, botGroupDraftAudience } from './bot-group-mentions'
import { botGroupChatMentionToken, botGroupChatMentions } from './bot-group-chat-mention'

describe('bot group chat mentions', () => {
  it('round-trips group id and revision with offsets; the name stays a label', () => {
    const token = botGroupChatMentionToken({
      id: 'group@1',
      name: 'Release @everyone [team]',
      revision: 7
    })
    expect(token).not.toContain('@everyone')
    const text = `Ask ${token} now`
    const [mention] = botGroupChatMentions(text)
    expect(mention).toEqual({ groupId: 'group@1', revision: 7, start: 4, end: 4 + token.length })
    expect(text.slice(mention.start, mention.end)).toBe(token)
  })

  it('passes multiple recipients after the group reference to the real group audience parser', () => {
    const token = botGroupChatMentionToken({ id: 'group-1', name: 'Review team', revision: 3 })
    const group = {
      members: [
        { botId: 'bot-a', sessionId: 'session-a' },
        { botId: 'bot-b', sessionId: 'session-b' }
      ],
      replyMode: { kind: 'all' as const }
    }
    const bots = [
      { id: 'bot-a', name: 'Alpha' },
      { id: 'bot-b', name: 'Beta' }
    ]
    const text = `${token} @Alpha @Beta`
    const [mention] = botGroupChatMentions(text)
    const message = text.slice(mention.end).trim()
    expect(botGroupAudience(message, group, bots)).toEqual(['bot-a', 'bot-b'])
    expect(botGroupDraftAudience(message, group, bots)).toEqual({
      ids: ['bot-a', 'bot-b'],
      addressed: true
    })
    expect(botGroupAudience('@everyone', group, bots)).toEqual(['bot-a', 'bot-b'])
    expect(botGroupAudience('', group, bots)).toEqual(['bot-a', 'bot-b'])
    expect(
      botGroupAudience('', { ...group, replyMode: { kind: 'bot', botId: 'bot-a' } }, bots)
    ).toEqual(['bot-a'])
  })
})
