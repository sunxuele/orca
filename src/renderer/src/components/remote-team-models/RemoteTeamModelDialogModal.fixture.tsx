import { defineFixture } from '../../component-fixtures/component-fixture'
import { buildRemoteTeamModelPlan } from '@/lib/remote-team-model-matching'
import type { RemoteTeamModelPlanMember } from '@/lib/remote-team-model-types'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import { RemoteTeamModelDialogModal } from './RemoteTeamModelDialogModal'

const DEEPSEEK_ORIGINAL = JSON.stringify(['cc-switch-deep-seek', 'deepseek-v4.1-flash'])
const DEEPSEEK_MAC = JSON.stringify(['gorilla', 'deepseek-v4.1-flash'])

const members: RemoteTeamModelPlanMember[] = [
  {
    role: { kind: 'coordinator' },
    agentLabel: 'DeepSeek Harness',
    member: {
      agent: 'dsh',
      responsibility: 'Coordinate the migration and keep the plan in sync.',
      model: DEEPSEEK_ORIGINAL,
      effort: 'high'
    }
  },
  {
    role: { kind: 'worker', index: 0, id: '11111111-1111-4111-8111-111111111111' },
    agentLabel: 'DeepSeek Harness',
    member: {
      agent: 'dsh',
      responsibility: 'Port the renderer entry points and run targeted checks.',
      model: DEEPSEEK_ORIGINAL,
      effort: 'high'
    }
  }
]

const option = (overrides: Partial<AgentSessionModelOption>): AgentSessionModelOption => ({
  id: DEEPSEEK_MAC,
  label: 'deepseek-v4.1-flash (Gorilla)',
  description: 'Gorilla',
  isDefault: true,
  efforts: [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' }
  ],
  ...overrides
})

function fixtureFor(
  catalogs: ReadonlyMap<TuiAgent, readonly AgentSessionModelOption[]>,
  hostName = 'MacBook Pro'
) {
  const plan = buildRemoteTeamModelPlan({
    hostName,
    members,
    catalogs,
    remembered: new Map()
  })
  return defineFixture({
    width: 560,
    render: () => (
      <div className="bg-background p-4">
        <RemoteTeamModelDialogModal request={{ id: 1, plan, resolve: () => {} }} />
      </div>
    )
  })
}

export const crossProvider = fixtureFor(
  new Map<TuiAgent, AgentSessionModelOption[]>([
    [
      'dsh',
      [
        option({
          id: DEEPSEEK_MAC,
          label: 'deepseek-v4.1-flash (Gorilla)',
          description: 'Gorilla'
        })
      ]
    ]
  ])
)

export const unsupportedEffort = fixtureFor(
  new Map<TuiAgent, AgentSessionModelOption[]>([
    [
      'dsh',
      [
        option({
          id: DEEPSEEK_MAC,
          label: 'deepseek-v4.1-flash (Gorilla)',
          description: 'Gorilla',
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' }
          ]
        })
      ]
    ]
  ])
)

export const ambiguous = fixtureFor(
  new Map<TuiAgent, AgentSessionModelOption[]>([
    [
      'dsh',
      [
        option({
          id: JSON.stringify(['deepseek-official', 'deepseek-v4.1-flash']),
          label: 'deepseek-v4.1-flash (DeepSeek)',
          description: 'DeepSeek'
        }),
        option({
          id: JSON.stringify(['openrouter', 'deepseek-v4.1-flash']),
          label: 'deepseek-v4.1-flash (OpenRouter)',
          description: 'OpenRouter'
        })
      ]
    ]
  ])
)
