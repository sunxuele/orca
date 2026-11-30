import type { CommandHandler } from '../dispatch/dispatch'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import { printResult } from '../output/command-result-output'
import { resolveCoordinatorTerminalHandle } from './identity/terminal-identity'
import { TeamOperation } from '../../shared/rpc-contract/orchestration/team-params'

export const ORCHESTRATION_TEAM_HANDLERS: Record<string, CommandHandler> = {
  'orchestration team': async ({ flags, client, cwd, json }) => {
    const spec = await readTextOrFileFlag(flags, cwd, 'spec', true)
    const body = TeamOperation.parse(JSON.parse(spec ?? 'null'))
    const result = await client.call('orchestration.team', {
      from: await resolveCoordinatorTerminalHandle(flags, cwd, client),
      body
    })
    printResult(result, json, (value) => JSON.stringify(value, null, 2))
  }
}
