import { describe, expect, it } from 'vitest'
import { applyEvent, emptyRun, fromSaved, move, PIECE_EDGES, RUN_EDGES, STOPPED, type RunEvent } from './run'
import { SAMPLE_STEPS, sampleAt } from './sample'
import { modelName, money, plainReason, whyFailed } from './format'

const ev = (event: string, payload: object = {}): RunEvent => ({ event, run_id: 'r', timestamp: '2026-01-01T00:00:10Z', payload })
const route = { tier: 1 as const, provider: 'openai' as const, model_id: 'gpt-4o-mini' }
const planned = [
  ev('run_started', { task: 't' }),
  ev('plan_ready', { subtasks: [{ id: 'task_1', description: 'a', depends_on: [] }, { id: 'task_10', description: 'b', depends_on: ['task_1'] }], routes: [{ subtask_id: 'task_1', ...route }, { subtask_id: 'task_10', ...route }] }),
]
const started = [...planned, ev('subtask_started', { subtask_id: 'task_1', tier: 1, provider: 'openai', model: 'gpt-4o-mini' })]
const play = (events: RunEvent[]) => events.reduce(applyEvent, emptyRun('r'))

describe('allowed changes', () => {
  it('has no way out of a final state', () => {
    for (const s of ['completed', 'failed', 'stopped'] as const) for (const to of Object.keys(RUN_EDGES)) expect(move(RUN_EDGES, s, to as never)).toBeNull()
    for (const s of ['accepted', 'degraded', 'failed', 'stopped', 'skipped'] as const) for (const to of Object.keys(PIECE_EDGES)) expect(move(PIECE_EDGES, s, to as never)).toBeNull()
  })
  it('ignores a late failure or completion after the run has ended', () => {
    const done = play([...started, ev('run_completed', { final_output: 'x' })])
    expect(applyEvent(done, ev('run_failed', { error: 'late' }))).toBe(done)
    const stopped = play([...started, ev('run_failed', { error: STOPPED })])
    expect(applyEvent(stopped, ev('run_completed', { final_output: 'x' }))).toBe(stopped)
    expect(applyEvent(stopped, ev('subtask_completed', { subtask_id: 'task_1', output: 'x' }))).toBe(stopped)
  })
  it('does not restart or replan a running run', () => {
    const run = play(started)
    expect(applyEvent(run, planned[0])).toBe(run)
    expect(applyEvent(run, planned[1])).toBe(run)
  })
  it('does not reopen an accepted piece', () => {
    const run = play([...started, ev('subtask_completed', { subtask_id: 'task_1', output: 'x', latency_ms: 1000 }), started[2]])
    expect(run.pieces[0].status).toBe('accepted')
    expect(run.pieces[0].attempts).toHaveLength(1)
  })
  it('cannot complete a piece that never started', () => {
    expect(play([...planned, ev('subtask_completed', { subtask_id: 'task_1', output: 'x' })]).pieces[0].status).toBe('waiting')
  })
})

describe('live runs', () => {
  it('marks only the named piece as failed, not one whose id starts the same', () => {
    const both = [...started, ev('subtask_started', { subtask_id: 'task_10', tier: 1, provider: 'openai', model: 'm' })]
    expect(play([...both, ev('run_failed', { error: 'Subtask task_10 failed: boom' })]).pieces.map((p) => p.status)).toEqual(['stopped', 'failed'])
  })
  it('does not blame a piece whose id only appears later in the error, or trip on odd ids', () => {
    const ids = ['2', '3', 'step(1']
    const run = play([
      planned[0],
      ev('plan_ready', { subtasks: ids.map((id) => ({ id, description: id, depends_on: [] })), routes: ids.map((id) => ({ subtask_id: id, ...route })) }),
      ...ids.map((id) => ev('subtask_started', { subtask_id: id, tier: 1, provider: 'openai', model: 'm' })),
      ev('run_failed', { error: 'Subtask 2 failed validation at Tier 3: too short' }),
    ])
    expect(run.pieces.map((p) => p.status)).toEqual(['failed', 'stopped', 'stopped'])
  })
  it('stops running pieces and skips waiting ones when the user stops the run', () => {
    const run = play([...started, ev('run_failed', { error: STOPPED })])
    expect([run.status, run.error, ...run.pieces.map((p) => p.status)]).toEqual(['stopped', '', 'stopped', 'skipped'])
  })
  it('changes the plan, not an attempt, on a budget lock before the start', () => {
    const run = play([...planned, ev('subtask_escalated', { subtask_id: 'task_1', action: 'budget_lock', to_route: { ...route, provider: 'anthropic' } })])
    expect(run.pieces[0].planned.provider).toBe('anthropic')
    expect(run.pieces[0].attempts).toHaveLength(0)
  })
  it('plays the sample through to the end', () => {
    const run = sampleAt(SAMPLE_STEPS)
    expect(run.status).toBe('completed')
    expect(run.pieces.every((p) => p.status === 'accepted')).toBe(true)
    expect(run.pieces[2].attempts.map((a) => a.outcome)).toEqual(['short', 'short', 'accepted'])
  })
})

describe('saved runs', () => {
  const attempt = { ...route, started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:00:15Z', cost_usd: 0, latency_ms: 0, validation: null, error: null }
  const saved = (status: string, error: string | null, piece: string, attempts: object[]) =>
    fromSaved({ run_id: 'r', task: 't', status, started_at: '', completed_at: null, final_output: null, error, run_stats: {} as never,
      subtask_results: [{ subtask: { id: 'a', description: '', depends_on: [], routing_hint: '' }, route, attempts: attempts as never, final_output: null, status: piece }] })
  it('tells a stopped run from a failed one', () => {
    expect(saved('failed', STOPPED, 'pending', []).status).toBe('stopped')
    expect(saved('failed', 'boom', 'failed', []).status).toBe('failed')
  })
  it('reports an unanswered attempt as unknown cost, not free', () => {
    const [a] = saved('failed', 'x', 'failed', [{ ...attempt, error: 'timed out after 15.0s' }]).pieces[0].attempts
    expect([a.outcome, a.cost, a.seconds]).toEqual(['error', null, 15])
  })
  it('marks a budget-locked reply as accepted unchecked', () => {
    expect(saved('completed', null, 'completed_degraded', [{ ...attempt, latency_ms: 5 }]).pieces[0].attempts[0].outcome).toBe('degraded')
  })
})

it('names the failed piece by its letter', () => {
  const run = play([...started, ev('run_failed', { error: 'Subtask task_1 failed validation at Tier 3: No owner.' })])
  expect(whyFailed(run)).toBe('Piece A still fell short at Tier 3. No owner.')
  expect(whyFailed({ ...run, error: 'Orchestrator returned invalid JSON.' })).toBe('Orchestrator returned invalid JSON.')
})

it('writes names, prices and reasons plainly', () => {
  expect(['claude-sonnet-5-6', 'claude-opus-4-1-20250805', 'claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022', 'gpt-4o', 'o1', 'gpt-6.2-sol', 'new-model'].map(modelName)).toEqual(
    ['Sonnet 5.6', 'Opus 4.1', 'Sonnet 4', 'Haiku 3.5', 'GPT-4o', 'o1', 'GPT-6.2 Sol', 'new-model'])
  expect([0, 0.00001, 0.0004, 0.19, 6.294].map(money)).toEqual(['$0', 'under $0.0001', '$0.0004', '$0.190', '$6.29'])
  expect(plainReason('Subtask task_2 timed out after 15.0s at Tier 1.')).toBe('No reply within the 15 second limit.')
})
