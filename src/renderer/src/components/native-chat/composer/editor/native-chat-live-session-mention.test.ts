// @vitest-environment happy-dom
import { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { botMentionToken } from '../../../../../../shared/bots/bot-mention-context'
import {
  botGroupAudience,
  botGroupDraftAudience
} from '../../../../../../shared/bots/bot-group-mentions'
import {
  botLiveSessionMentionLabel,
  botLiveSessionMentionToken,
  botLiveSessionMentions
} from '../../../../../../shared/bots/bot-live-session-mention'
import { formatNativeChatFileReference } from '../../../../../../shared/native-chat/input/composer/agent-image-paste'
import {
  insertPromptMention,
  nativeChatPromptPills,
  pastePromptContent,
  promptText
} from './native-chat-prompt-document'
import {
  LIVE_SESSION_MENTION_NODE,
  openingPromptContent,
  promptTextContent,
  restorePromptBotMentions
} from './native-chat-prompt-document-text'
import { nativeChatPromptPillKey } from './native-chat-prompt-pill-keys'

vi.mock('../../LiveSessionReference', () => ({
  LiveSessionReference: () => null
}))

const FIRST = botLiveSessionMentionToken({
  sessionId: 'session-1',
  title: 'Fix @everyone and [retry] `ship` & \\path'
})
const SECOND = botLiveSessionMentionToken({
  sessionId: 'session/2',
  title: 'Ship release'
})

let editor: Editor | undefined
afterEach(() => editor?.destroy())

function liveNodes(doc: Editor['state']['doc']): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = []
  doc.descendants((node) => {
    if (node.type.name === LIVE_SESSION_MENTION_NODE) {
      found.push(node.attrs)
    }
  })
  return found
}

function open(text: string): Editor {
  editor = new Editor({
    extensions: [StarterKit, ...nativeChatPromptPills],
    content: promptTextContent(text)
  })
  return editor
}

describe('live session references in the composer prompt', () => {
  it('round-trips several references with special titles beside bots, files and group mentions', () => {
    const bot = botMentionToken({ id: 'bot-a', name: 'Release Bot' })
    const file = formatNativeChatFileReference('src/app.ts')
    const draft = `Compare ${FIRST} with ${SECOND}, ask ${bot}, check ${file} and @everyone.`
    const current = open(draft)
    expect(liveNodes(current.state.doc)).toEqual([
      { token: FIRST, sessionId: 'session-1' },
      { token: SECOND, sessionId: 'session/2' }
    ])
    expect(botLiveSessionMentionLabel(FIRST)).toBe('Fix @everyone and [retry] `ship` & \\path')
    expect(promptText(current.state.doc)).toBe(draft)
    const group = {
      members: [{ botId: 'bot-a', sessionId: 'session-a' }],
      replyMode: { kind: 'mentions' as const }
    }
    const bots = [{ id: 'bot-a', name: 'Release Bot' }]
    expect(botGroupDraftAudience(draft, group, bots)).toEqual({
      ids: ['bot-a'],
      addressed: true
    })
    expect(botGroupAudience(draft, group, bots)).toEqual(['bot-a'])
    expect(botLiveSessionMentions(draft).map(({ sessionId }) => sessionId)).toEqual([
      'session-1',
      'session/2'
    ])
  })

  it('turns a picked @ token into one atom over the typed query', () => {
    const current = open('Ask @sess about it')
    insertPromptMention(current, 4, 10, FIRST)
    expect(liveNodes(current.state.doc)).toEqual([{ token: FIRST, sessionId: 'session-1' }])
    expect(promptText(current.state.doc)).toBe(`Ask ${FIRST} about it`)
  })

  it('keeps a picked reference whole across draft reload, paste and one-press delete', () => {
    const draft = `Compare ${FIRST} with ${SECOND}.`
    const current = open(draft)
    const saved = JSON.parse(JSON.stringify(current.getJSON()))
    current.destroy()

    editor = new Editor({
      extensions: [StarterKit, ...nativeChatPromptPills],
      content: openingPromptContent(saved, draft)
    })
    expect(liveNodes(editor.state.doc)).toEqual([
      { token: FIRST, sessionId: 'session-1' },
      { token: SECOND, sessionId: 'session/2' }
    ])
    expect(promptText(editor.state.doc)).toBe(draft)

    editor.destroy()
    editor = new Editor({
      extensions: [StarterKit, ...nativeChatPromptPills],
      content: restorePromptBotMentions({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: draft }] }]
      })
    })
    expect(liveNodes(editor.state.doc)).toHaveLength(2)
    expect(promptText(editor.state.doc)).toBe(draft)

    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    pastePromptContent(editor.view, editor.schema.nodeFromJSON(promptTextContent(` ${FIRST}`)))
    expect(liveNodes(editor.state.doc)).toHaveLength(3)
    expect(promptText(editor.state.doc)).toBe(`${draft} ${FIRST}`)

    let secondPos = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === LIVE_SESSION_MENTION_NODE && node.attrs.sessionId === 'session/2') {
        secondPos = pos
      }
    })
    editor.commands.setTextSelection(secondPos + 1)
    expect(nativeChatPromptPillKey(editor.view, 'Backspace')).toBe(true)
    expect(promptText(editor.state.doc)).toBe(`Compare ${FIRST} with . ${FIRST}`)
    expect(liveNodes(editor.state.doc)).toEqual([
      { token: FIRST, sessionId: 'session-1' },
      { token: FIRST, sessionId: 'session-1' }
    ])
  })
})
