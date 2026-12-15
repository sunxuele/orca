// A live session picked under `@`: `[Session: <title>](live-session:<id>)`. The title stays a label,
// never session content, and its `@` is written as an entity so no title can address a group bot.
export const BOT_LIVE_SESSION_MENTION_PREFIX = 'live-session:'

const MENTION = /\[Session: ((?:\\[\\[\]]|[^\\[\]\n])+)\]\((live-session:[^\s)]+)\)/g
const SINGLE_MENTION = /^\[Session: ((?:\\[\\[\]]|[^\\[\]\n])+)\]\((live-session:[^\s)]+)\)$/
const ESCAPED_LABEL = /&(amp|#64|#96);|\\([\\[\]])/g
const LABEL_ENTITIES: Record<string, string> = { amp: '&', '#64': '@', '#96': '`' }

export type BotLiveSessionMention = { sessionId: string; start: number; end: number }

function escapeTitle(title: string): string {
  return title
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/@/g, '&#64;')
    .replace(/`/g, '&#96;')
    .replace(/[\\[\]]/g, '\\$&')
}

/** A stable, human-readable session reference; picking several appends one each, never a transcript. */
export function botLiveSessionMentionToken(session: { sessionId: string; title: string }): string {
  const title = escapeTitle(session.title.trim() || session.sessionId)
  return `[Session: ${title}](${BOT_LIVE_SESSION_MENTION_PREFIX}${encodeURIComponent(session.sessionId)})`
}

/** 解码单个完整引用 token 的可读标题，按原转义只解一次。 */
export function botLiveSessionMentionLabel(token: string): string {
  const raw = SINGLE_MENTION.exec(token)?.[1] ?? ''
  return raw.replace(
    ESCAPED_LABEL,
    (_whole, entity: string | undefined, escaped: string | undefined) =>
      entity !== undefined ? (LABEL_ENTITIES[entity] ?? '') : (escaped ?? '')
  )
}

function decodeSessionId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Every session reference in `text` with its offsets, in order; duplicate mentions stay listed. */
export function botLiveSessionMentions(text: string): BotLiveSessionMention[] {
  return [...text.matchAll(MENTION)].map((found) => ({
    sessionId: decodeSessionId(found[2].slice(BOT_LIVE_SESSION_MENTION_PREFIX.length)),
    start: found.index,
    end: found.index + found[0].length
  }))
}
