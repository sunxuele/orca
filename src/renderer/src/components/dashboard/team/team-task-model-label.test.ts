import { expect, it } from 'vitest'
import { teamTaskModelEffortLabel, teamTaskModelLabel } from './team-task-model-label'

it('shows a readable model from DSH JSON arrays while preserving plain model ids', () => {
  expect(teamTaskModelLabel('["anthropic","claude-sonnet-4-5"]')).toBe('claude-sonnet-4-5')
  expect(teamTaskModelLabel('["codex",{"id":"gpt-5-codex"},"gpt-5-codex"]')).toBe('gpt-5-codex')
  expect(teamTaskModelLabel('gpt-5-codex')).toBe('gpt-5-codex')
  expect(teamTaskModelEffortLabel('gpt-5-codex', 'xhigh')).toBe('gpt-5-codex · XHigh')
})
