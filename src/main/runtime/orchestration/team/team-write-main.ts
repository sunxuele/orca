// Team writes run on main with the runtime's own connection; the read-only orchestration worker
// stays Zod-free because team stores validate team state with Zod.
import type { OrchestrationDb } from '../db/orchestration-db'
import type { OrchestrationTeamWrite } from '../db/reader-worker/orchestration-writer-protocol'
import { runTeamCommandInWorker, runTeamReportInWorker } from './team-write-transactions'
import {
  writeTeamPlanInWorker,
  writeTeamSessionBindingInWorker,
  writeTeamSessionRemapInWorker
} from './team-store-writes'

export function runTeamWriteOnMain(db: OrchestrationDb, write: OrchestrationTeamWrite): unknown {
  switch (write.op) {
    case 'writeSessionBinding':
      return writeTeamSessionBindingInWorker(db, write.binding)
    case 'writePlan': {
      const wakes = writeTeamPlanInWorker(db, write.plan, write.event, write.wakes)
      return { revision: write.plan.revision, wakes }
    }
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
    case 'remap':
      return writeTeamSessionRemapInWorker(db, write)
  }
}
