import type { ApiSubtask, Provider, Route, SavedRun, Stats, Tier } from './api'

/* The states a run and a piece go through, and the only changes allowed. Every writer uses `move`.
   An empty list means the state is final: a finished run can never start again, and an accepted piece can never fail. */
export const RUN_EDGES = {
  starting: ['planning', 'failed', 'stopped'],
  planning: ['running', 'failed', 'stopped'],
  running: ['completed', 'failed', 'stopped'],
  completed: [],
  failed: [],
  stopped: [],
} as const
export const PIECE_EDGES = {
  waiting: ['running', 'skipped'],
  running: ['accepted', 'degraded', 'split', 'failed', 'stopped'],
  accepted: [],
  degraded: [],
  split: [], // cut off for length; the pieces after it carry the answer
  failed: [],
  stopped: [],
  skipped: [],
} as const
export type RunStatus = keyof typeof RUN_EDGES
export type PieceStatus = keyof typeof PIECE_EDGES
export const isOver = (s: RunStatus) => RUN_EDGES[s].length === 0

/** The new state, or null when the change is not allowed. */
export function move<S extends string>(edges: Record<S, readonly string[]>, from: S, to: S): S | null {
  return edges[from].includes(to) ? to : null
}

// 'short' = the reply ran out of room or, before 3.1.0, was rejected by a check; 'error' = no usable reply.
export type Outcome = 'running' | 'accepted' | 'degraded' | 'short' | 'error' | 'stopped'
export type Attempt = {
  tier: Tier
  provider: Provider
  model: string
  outcome: Outcome
  reason: string
  startedAt: string
  seconds: number | null
  cost: number | null
}
export type Piece = {
  id: string
  letter: string
  name: string
  deps: string[]
  status: PieceStatus
  planned: Route
  attempts: Attempt[]
  output: string
}
export type Run = {
  id: string
  task: string
  status: RunStatus
  startedAt: string | null
  endedAt: string | null
  pieces: Piece[]
  answer: string
  error: string
  stats: Stats | null
}
export type RunEvent = { event: string; run_id: string; timestamp: string; payload: Record<string, any> }

export const STOPPED = 'Run cancelled by user'
export const emptyRun = (id: string): Run => ({
  id, task: '', status: 'starting', startedAt: null, endedAt: null, pieces: [], answer: '', error: '', stats: null,
})

const letter = (i: number) => String.fromCharCode(65 + i)
const between = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000)
const newPiece = (s: ApiSubtask, i: number, planned: Route): Piece => ({
  id: s.id, letter: letter(i), name: s.description, deps: s.depends_on, status: 'waiting', planned, attempts: [], output: '',
})

const plannedPieces = (p: Record<string, any>, from: number): Piece[] =>
  p.subtasks.map((s: ApiSubtask, i: number) => newPiece(s, from + i, p.routes.find((r: any) => r.subtask_id === s.id)))

/** Applies one live event. Events that ask for a change that isn't allowed leave the run as it was. */
export function applyEvent(run: Run, e: RunEvent): Run {
  const p = e.payload
  const toRun = (to: RunStatus, more: Partial<Run>): Run => {
    const status = move(RUN_EDGES, run.status, to)
    return status ? { ...run, status, ...more } : run
  }
  if (e.event === 'run_started') return toRun('planning', { task: p.task, startedAt: e.timestamp })
  if (e.event === 'plan_ready')
    return toRun('running', { pieces: plannedPieces(p, 0) })
  if (e.event === 'run_completed') return toRun('completed', { answer: p.final_output ?? '', stats: p.run_stats, endedAt: e.timestamp })
  if (e.event === 'run_failed') {
    const stopped = p.error === STOPPED
    const next = toRun(stopped ? 'stopped' : 'failed', { error: stopped ? '' : p.error, stats: p.run_stats, endedAt: e.timestamp })
    return next === run ? run : { ...next, pieces: run.pieces.map((x) => endPiece(x, e.timestamp, p.error ?? '')) }
  }
  if (run.status !== 'running') return run

  const edit = (fn: (x: Piece) => Piece): Run => ({ ...run, pieces: run.pieces.map((x) => (x.id === p.subtask_id ? fn(x) : x)) })
  const last = (x: Piece, change: Partial<Attempt>) => x.attempts.map((a, i) => (i === x.attempts.length - 1 ? { ...a, ...change } : a))
  if (e.event === 'subtask_started')
    return edit((x) => {
      const status = x.status === 'running' ? 'running' : move(PIECE_EDGES, x.status, 'running')
      if (!status) return x
      const a: Attempt = { tier: p.tier, provider: p.provider, model: p.model, outcome: 'running', reason: '', startedAt: e.timestamp, seconds: null, cost: null }
      return { ...x, status, attempts: [...x.attempts, a] }
    })
  if (e.event === 'subtask_escalated')
    return edit((x) => {
      // A budget lock changes the plan of a piece that has not started; every other move ends an attempt.
      if (x.status === 'waiting') return { ...x, planned: p.to_route }
      if (x.status !== 'running') return x
      return { ...x, attempts: last(x, { outcome: 'error', reason: p.reason, seconds: between(x.attempts.at(-1)!.startedAt, e.timestamp) }) }
    })
  if (e.event === 'task_split') {
    const whole = run.pieces.find((x) => x.id === p.subtask_id)
    const status = whole && move(PIECE_EDGES, whole.status, 'split')
    if (!status) return run
    const next = edit((x) => ({ ...x, status, attempts: last(x, { outcome: 'short', reason: p.reason, seconds: p.latency_ms / 1000, cost: p.cost_usd }) }))
    return { ...next, stats: p.run_stats, pieces: [...next.pieces, ...plannedPieces(p, run.pieces.length)] }
  }
  if (e.event === 'subtask_completed') {
    const done = p.degraded ? 'degraded' : 'accepted'
    const next = edit((x) => {
      const status = move(PIECE_EDGES, x.status, done)
      return status ? { ...x, status, output: p.output, attempts: last(x, { outcome: done, seconds: p.latency_ms / 1000, cost: p.cost_usd }) } : x
    })
    return { ...next, stats: p.run_stats }
  }
  return run
}

/** What happens to a piece when the whole run ends early. */
function endPiece(x: Piece, at: string, error: string): Piece {
  const to: PieceStatus = x.status === 'waiting' ? 'skipped' : error.startsWith(`Subtask ${x.id} `) ? 'failed' : 'stopped'
  const status = move(PIECE_EDGES, x.status, to)
  if (!status) return x
  const attempts = x.attempts.map((a) =>
    a.outcome === 'running' ? { ...a, outcome: status === 'failed' ? ('error' as const) : ('stopped' as const), reason: status === 'failed' ? error : '', seconds: between(a.startedAt, at) } : a)
  return { ...x, status, attempts }
}

/** A run as saved in the history: the full record, including the cost of attempts that fell short. */
export function fromSaved(s: SavedRun): Run {
  const stopped = s.error === STOPPED
  return {
    id: s.run_id,
    task: s.task,
    status: s.status === 'completed' ? 'completed' : stopped ? 'stopped' : 'failed',
    startedAt: s.started_at,
    endedAt: s.completed_at,
    answer: s.final_output ?? '',
    error: stopped ? '' : (s.error ?? ''),
    stats: s.run_stats,
    pieces: s.subtask_results.map((r, i) => {
      const degraded = r.status === 'completed_degraded'
      const status: PieceStatus =
        r.status === 'completed' ? 'accepted' : degraded ? 'degraded' : r.status === 'split' ? 'split' : r.status === 'failed' ? 'failed' : r.attempts.length ? 'stopped' : 'skipped'
      return {
        ...newPiece(r.subtask, i, r.route),
        status,
        output: r.final_output ?? '',
        attempts: r.attempts.map((a, n) => ({
          tier: a.tier,
          provider: a.provider,
          model: a.model_id,
          outcome: a.error ? (status === 'split' && n === r.attempts.length - 1 ? 'short' : 'error')
            : a.validation ? (a.validation.passed ? 'accepted' : 'short') // checks ended with 3.1.0
            : status === 'accepted' || status === 'degraded' ? status : 'stopped',
          reason: a.error ?? (a.validation && !a.validation.passed ? a.validation.reason : ''),
          startedAt: a.started_at,
          seconds: a.latency_ms ? a.latency_ms / 1000 : a.completed_at ? between(a.started_at, a.completed_at) : null,
          // A reply that never arrived has no token count, so its cost is unknown rather than zero.
          cost: a.latency_ms ? a.cost_usd : null,
        })),
      }
    }),
  }
}
