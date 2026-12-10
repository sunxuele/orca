// The orchestration DB worker: read-only queries and team writes over the orchestration database,
// off the runtime's thread. One request at a time (the client serializes them); each read's snapshot
// begins when it arrives, so it sees every commit main finished before sending it. Team writes use a
// second, writable connection so their transactions keep main's read connection out of the write path.
import { parentPort } from 'node:worker_threads'
import Database from '../../../../sqlite/sync-database'
import { SqliteIdleShrinkTimer } from '../../../../sqlite/row-cache/sqlite-idle-shrink-timer'
import { installWorkerSendLedger } from '../../../../worker-threads/worker-send-ledger'
import { readConnectorWorkerCandidates } from '../connector-workers/connector-worker-candidates'
import { OrchestrationDb, type OrchestrationDbConnection } from '../orchestration-db'
import { runTeamCommandInWorker, runTeamReportInWorker } from '../../team/team-write-transactions'
import {
  writeTeamPlanInWorker,
  writeTeamSessionBindingInWorker
} from '../../team/team-store-writes'
import { readWorkerTerminalListPage } from '../worker-terminal/worker-terminal-list-page-read'
import { readWorkerReportWaitRows } from '../worker-terminal/worker-report-wait-rows-read'
import { listWorkerCreatedWorktrees } from '../worker-dispatch/worker-created-worktrees'
import { queryBotOrchestrationRows } from '../../../../workspaces/cleanup/workspace-cleanup-bot-orchestration-queries'
import { batchReadDispatchWorkerRows } from '../dispatch-context/batch-worker-lineage'
import { listDispatchesCreatedByAny } from '../dispatch-context/dispatches-created-by-any-read'
import {
  readDispatchWorkerListing,
  readWorkerLineageRows
} from '../dispatch-context/dispatch-worker-reads'
import { readWorkerAttentionInputs } from '../worker-terminal/worker-terminal-attention-query'
import type {
  OrchestrationReaderRequest,
  OrchestrationReaderResponse
} from './orchestration-reader-protocol'
import type {
  OrchestrationTeamWrite,
  OrchestrationWorkerRequest,
  OrchestrationWriterRequest,
  OrchestrationWriterResponse
} from './orchestration-writer-protocol'

installWorkerSendLedger('orca-orchestration-reader')

// Main's own lock wait; a longer one is the client's timeout to report.
const BUSY_TIMEOUT_MS = 5000
// Active reader cache (16 MiB) reduces random page faults against checkpoint fsyncs; released on idle by idleShrink.
const ACTIVE_READER_CACHE_SIZE_KIB = -16384

let opened: { path: string; connection: OrchestrationDbConnection } | null = null
const idleShrink = new SqliteIdleShrinkTimer()

function connectionFor(path: string): OrchestrationDbConnection {
  if (opened?.path !== path) {
    closeOrchestrationReader()
    const db = new Database(path, { readonly: true, fileMustExist: true, timeout: BUSY_TIMEOUT_MS })
    db.pragma(`cache_size = ${ACTIVE_READER_CACHE_SIZE_KIB}`)
    opened = { path, connection: { db } }
  }
  return opened.connection
}

/** Exported for tests, which run it in process behind the same asynchronous boundary. */
export function handleOrchestrationRead(
  request: OrchestrationReaderRequest
): OrchestrationReaderResponse {
  try {
    const connection = connectionFor(request.path)
    // One snapshot per read, so its queries agree; it ends before the answer leaves.
    connection.db.exec('BEGIN')
    try {
      return { id: request.id, ok: true, value: runRead(connection, request) }
    } finally {
      connection.db.exec('COMMIT')
    }
  } catch (error) {
    // A connection left inside a transaction would refuse every later read; the next one reopens it.
    closeOrchestrationReader()
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function runRead(
  connection: OrchestrationDbConnection,
  request: OrchestrationReaderRequest
): unknown {
  switch (request.read) {
    case 'connectorWorkerCandidates':
      return readConnectorWorkerCandidates(connection, request.args.sessionIds, request.args.now)
    case 'workerTerminalListPage':
      return readWorkerTerminalListPage(connection, request.args)
    case 'workerReportWaitRows':
      return readWorkerReportWaitRows(connection, request.args.runId)
    case 'workerCreatedWorktrees':
      return listWorkerCreatedWorktrees(connection, request.args.worktreeIds)
    case 'botOrchestrationRows':
      return queryBotOrchestrationRows(connection, request.args.worktreeIds)
    case 'dispatchesCreatedByAny':
      return listDispatchesCreatedByAny.call(
        connection,
        request.args.creators,
        request.args.recentLimit
      )
    case 'dispatchWorkerListing':
      return readDispatchWorkerListing(connection, request.args.dispatchIds, request.args.now)
    case 'dispatchWorkerRows':
      return batchReadDispatchWorkerRows(connection, request.args.dispatchIds, {
        structuredHandlesToFetch: request.args.structuredHandles,
        compactTasks: true
      })
    case 'workerLineageRows':
      return readWorkerLineageRows(connection, request.args.dispatchIds)
    case 'workerAttentionInputs':
      return readWorkerAttentionInputs(connection, request.args.dispatchIds)
  }
}

let writable: { path: string; db: OrchestrationDb } | null = null

function connectionForWrite(path: string): OrchestrationDb {
  if (writable?.path !== path) {
    closeOrchestrationWriter()
    writable = { path, db: new OrchestrationDb(path) }
  }
  return writable.db
}

/** Exported for tests, which run it in process behind the same asynchronous boundary. */
export function handleOrchestrationWrite(
  request: OrchestrationWriterRequest
): OrchestrationWriterResponse {
  try {
    return {
      id: request.id,
      ok: true,
      value: runWrite(connectionForWrite(request.path), request.write)
    }
  } catch (error) {
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function runWrite(db: OrchestrationDb, write: OrchestrationTeamWrite): unknown {
  switch (write.op) {
    case 'writeSessionBinding':
      return writeTeamSessionBindingInWorker(db, write.binding)
    case 'writePlan':
      writeTeamPlanInWorker(db, write.plan, write.event)
      return { revision: write.plan.revision }
    case 'command':
      return runTeamCommandInWorker(
        db,
        write.operation,
        write.caller,
        write.planTeam,
        write.fingerprint,
        write.carriedReworkReason
      )
    case 'report':
      return runTeamReportInWorker(
        db,
        write.operation,
        write.caller,
        write.fingerprint,
        write.workerAutoReleaseEnabled
      )
  }
}

export function closeOrchestrationWriter(): void {
  const closing = writable
  writable = null
  try {
    closing?.db.close()
  } catch {
    // A connection that cannot close is dropped all the same; the next write opens a new one.
  }
}

export function closeOrchestrationReader(): void {
  idleShrink.clear()
  const closing = opened
  opened = null
  try {
    closing?.connection.db.close()
  } catch {
    // A connection that cannot close is dropped all the same; the next read opens a new one.
  }
  closeOrchestrationWriter()
}

const port = parentPort
if (port) {
  port.on('message', (request: OrchestrationWorkerRequest) => {
    idleShrink.clear()
    port.postMessage(
      'write' in request ? handleOrchestrationWrite(request) : handleOrchestrationRead(request)
    )
    idleShrink.schedule(() => opened?.connection.db ?? null)
  })
  port.on('close', closeOrchestrationReader)
}
