import { applyEvent, emptyRun, type Run, type RunEvent } from './run'
import type { Provider, Tier } from './api'

/* A made-up run in the backend's own event format, so the sample goes through the same code as a real run.
   The task, the figures and the answer are invented, and the page says so. */
const MODEL: Record<Provider, [string, string, string]> = {
  openai: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
}
const events: RunEvent[] = []
let clock = Date.parse('2026-12-01T10:00:00Z')
let spent = 0
let saved = 0
const emit = (event: string, payload: object, seconds = 0) => {
  clock += seconds * 1000
  events.push({ event, run_id: 'sample', timestamp: new Date(clock).toISOString(), payload })
}
const route = (tier: Tier, provider: Provider) => ({ tier, provider, model_id: MODEL[provider][tier - 1] })
const piece = (id: string, description: string, depends_on: string[], routing_hint: string) => ({ id, description, depends_on, routing_hint })
const start = (subtask_id: string, tier: Tier, provider: Provider) =>
  emit('subtask_started', { subtask_id, tier, provider, model: MODEL[provider][tier - 1] }, 0.1)
const up = (subtask_id: string, seconds: number, tier: Tier, provider: Provider, reason: string) =>
  emit('subtask_escalated', { subtask_id, action: 'tier_up', reason, to_route: route(tier, provider) }, seconds)
const done = (subtask_id: string, seconds: number, cost_usd: number, savedHere: number, output: string) => {
  spent += cost_usd
  saved += savedHere
  emit('subtask_completed', { subtask_id, output, cost_usd, latency_ms: seconds * 1000, run_stats: stats() }, seconds)
}
const stats = () => ({ actual_cost_usd: spent, saved_usd: saved, savings_pct: (saved / (spent + saved)) * 100 })

emit('run_started', { task: 'Compare three ways to add search to a small online shop' })
emit('plan_ready', {
  subtasks: [
    piece('needs', 'List what shoppers need from search', [], 'instruction_following'),
    piece('costs', 'Compare the running costs of each option', [], 'general_reasoning'),
    piece('effort', 'Judge how hard each option is to build', ['needs'], 'general_reasoning'),
    piece('table', 'Write the comparison table', ['needs', 'costs'], 'structured_output'),
    piece('advice', 'Recommend one option', ['effort', 'table'], 'creative_synthesis'),
  ],
  routes: [
    { subtask_id: 'needs', ...route(1, 'anthropic') }, { subtask_id: 'costs', ...route(2, 'openai') }, { subtask_id: 'effort', ...route(1, 'openai') },
    { subtask_id: 'table', ...route(1, 'anthropic') }, { subtask_id: 'advice', ...route(2, 'anthropic') },
  ],
}, 3)
start('needs', 1, 'anthropic')
start('costs', 2, 'openai')
done('needs', 4, 0.0004, 0.0156, 'Shoppers need spelling help, filters and quick results.')
done('costs', 2, 0.008, 0.024, 'A hosted service costs the most each month; the shop’s own database costs the least.')
start('effort', 1, 'openai')
start('table', 1, 'anthropic')
up('effort', 4, 2, 'openai', 'The third option is missing.')
start('effort', 2, 'openai')
up('table', 1, 2, 'anthropic', 'The table has no cost column.')
start('table', 2, 'anthropic')
up('effort', 7, 3, 'openai', 'The build effort is given but never explained.')
start('effort', 3, 'openai')
done('table', 1, 0.009, 0.009, 'A table comparing the three options by cost, effort and fit.')
done('effort', 14, 0.038, 0, 'The database option takes days; the other two take weeks.')
start('advice', 2, 'anthropic')
done('advice', 9, 0.011, 0.011, 'Start with the database the shop already has.')
emit('run_completed', { final_output: 'Start with the search built into the database the shop already has.', run_stats: stats() }, 6)

export const SAMPLE_STEPS = events.length
export const sampleAt = (steps: number): Run => events.slice(0, steps).reduce(applyEvent, emptyRun('sample'))
