import type { AgentSessionOptionCatalog } from './agent-session-option-catalog-types'
import { parseDshCatalogModels } from '../model-catalog/dsh-model-list-probe'

/** DSH models are discovered from its composed profile at runtime. */
export const DSH_SESSION_OPTION_CATALOG: AgentSessionOptionCatalog = {
  supportsWorkerLaunchPreferences: true,
  models: [],
  modelApply: { launchArgs: () => [] },
  unknownModelOptions: [
    {
      id: 'effort',
      label: 'Reasoning effort',
      category: 'thought_level',
      kind: {
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'xhigh', label: 'XHigh' },
          { value: 'max', label: 'Max' }
        ],
        defaultValue: 'max'
      },
      apply: { launchArgs: () => [] }
    }
  ],
  listModels: {
    command: 'dsh-tui dsh --profile dsh-tui --dump-config',
    parse: parseDshCatalogModels
  }
}
