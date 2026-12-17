import { isAgentSessionCompactionRow } from '../../../shared/agent-session/conversation-context/agent-session-compaction'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { JournalSqlScope } from './journal-sql-scope'

/** 读取最近一次清理后最新的已确认压缩行 itemId。 */
export function readJournalDomainLatestCompactionItem(scope: JournalSqlScope): string | null {
  const clear = scope.db
    .prepare(`SELECT ordinal FROM journal_items INDEXED BY journal_items_context_clear
    WHERE session_id=? AND epoch=? AND hidden=0 AND context_clear=1
    ORDER BY sequence DESC LIMIT 1`)
    .get(...scope.prefix)
  const floorOrdinal = Number(clear?.ordinal ?? 0)
  const row = scope.db
    .prepare(`SELECT payload_json FROM journal_items INDEXED BY journal_items_kind
    WHERE session_id=? AND epoch=? AND kind='status' AND hidden=0 AND root=1 AND ordinal>?
      AND CASE WHEN json_valid(payload_json) THEN
        json_extract(payload_json,'$.body.presentation') END='compaction'
    ORDER BY ordinal DESC LIMIT 1`)
    .get(...scope.prefix, floorOrdinal)
  if (!row) {
    return null
  }
  const item = scope.decode<AgentJournalRenderItem>(scope.examined(row).payload_json)
  return isAgentSessionCompactionRow(item.body) ? item.itemId : null
}
