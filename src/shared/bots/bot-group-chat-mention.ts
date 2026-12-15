// A bot group picked under `@`: `[Bot group: <name>](bot-group:<id>@<revision>)`. The name is a
// label only; recipients follow the reference as native `@Member` / `@everyone` mentions.
export const BOT_GROUP_CHAT_MENTION_PREFIX = 'bot-group:'

const MENTION = /\[Bot group: ((?:\\[\\[\]]|[^\\[\]\n])+)\]\((bot-group:([^\s@)]+)@(\d+))\)/g

export type BotGroupChatMention = {
  groupId: string
  revision: number
  start: number
  end: number
}

function escapeTitle(title: string): string {
  return title
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/@/g, '&#64;')
    .replace(/[\\[\]]/g, '\\$&')
}

/** A stable group reference with the revision it was picked at; recipients stay after it. */
export function botGroupChatMentionToken(group: {
  id: string
  name: string
  revision: number
}): string {
  const name = escapeTitle(group.name.trim()) || group.id
  return `[Bot group: ${name}](${BOT_GROUP_CHAT_MENTION_PREFIX}${encodeURIComponent(group.id)}@${group.revision})`
}

function decodeGroupId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Every group reference in `text` with its offsets, in order; duplicate mentions stay listed. */
export function botGroupChatMentions(text: string): BotGroupChatMention[] {
  return [...text.matchAll(MENTION)].map((found) => ({
    groupId: decodeGroupId(found[3]),
    revision: Number(found[4]),
    start: found.index,
    end: found.index + found[0].length
  }))
}
