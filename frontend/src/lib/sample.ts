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
const emit = (event: string, payload: object, seconds = 0) => {
  clock += seconds * 1000
  events.push({ event, run_id: 'sample', timestamp: new Date(clock).toISOString(), payload })
}
const route = (tier: Tier, provider: Provider) => ({ tier, provider, model_id: MODEL[provider][tier - 1] })
const plan = (names: [string, string, string[]][], tier: Tier, provider: Provider) => ({
  subtasks: names.map(([id, description, depends_on]) => ({ id, description, depends_on, routing_hint: '' })),
  routes: names.map(([subtask_id]) => ({ subtask_id, ...route(tier, provider) })),
})
const stats = () => ({ actual_cost_usd: spent, planning_cost_usd: 0.004, counts_every_call: true })
const start = (subtask_id: string, tier: Tier, provider: Provider) =>
  emit('subtask_started', { subtask_id, tier, provider, model: MODEL[provider][tier - 1] }, 0.1)
const next = (subtask_id: string, seconds: number, action: string, tier: Tier, provider: Provider, reason: string) =>
  emit('subtask_escalated', { subtask_id, action, reason, to_route: route(tier, provider) }, seconds)
const done = (subtask_id: string, seconds: number, cost_usd: number, output: string) => {
  spent += cost_usd
  emit('subtask_completed', { subtask_id, output, cost_usd, latency_ms: seconds * 1000, run_stats: stats() }, seconds)
}

emit('run_started', { task: 'Write a full staff handbook for a small online shop' })
emit('plan_ready', plan([['task', 'The whole task', []]], 2, 'anthropic'))
start('task', 2, 'anthropic')
spent = 0.16 + 0.004
emit('task_split', {
  subtask_id: 'task', reason: 'Reply was cut short (stop_reason=max_tokens).', cost_usd: 0.16, latency_ms: 108_000, run_stats: stats(),
  ...plan([['one', 'Orders, stock and packing', ['task']], ['two', 'Returns and customer messages', ['one']], ['three', 'Safety, holidays and pay', ['two']]], 2, 'anthropic'),
}, 111)
start('one', 2, 'anthropic')
done('one', 52, 0.078, 'How an order moves from the screen to the van.')
start('two', 2, 'anthropic')
next('two', 2, 'provider_fallback', 2, 'openai', 'The service was overloaded.')
start('two', 2, 'openai')
next('two', 3, 'tier_up', 3, 'openai', 'The service was overloaded.')
start('two', 3, 'openai')
done('two', 64, 0.29, 'What to say when a parcel is late, and how to take one back.')
start('three', 2, 'anthropic')
done('three', 47, 0.071, 'Lifting, breaks, booking time off and pay dates.')
emit('run_completed', { final_output: 'The three sections, joined in order.', run_stats: stats() }, 0.1)

export const SAMPLE_STEPS = events.length
export const sampleAt = (steps: number): Run => events.slice(0, steps).reduce(applyEvent, emptyRun('sample'))
