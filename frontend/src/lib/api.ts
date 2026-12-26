// Shapes the backend sends (tokenwise/backend/models/schemas.py), limited to the fields this app reads.
export type Provider = 'openai' | 'anthropic'
export type Tier = 1 | 2 | 3
export type Floor = 'low' | 'medium' | 'high'
export type Route = { tier: Tier; provider: Provider; model_id: string; forced_by_budget?: boolean }
export type Stats = { actual_cost_usd: number; saved_usd: number; savings_pct: number }
export type ApiSubtask = { id: string; description: string; depends_on: string[]; routing_hint: string }
export type ApiAttempt = Route & {
  started_at: string
  completed_at: string | null
  cost_usd: number
  latency_ms: number
  validation: { passed: boolean; reason: string } | null
  error: string | null
}
export type SavedRun = {
  run_id: string
  task: string
  status: string
  started_at: string
  completed_at: string | null
  final_output: string | null
  error: string | null
  run_stats: Stats
  subtask_results: { subtask: ApiSubtask; route: Route; attempts: ApiAttempt[]; final_output: string | null; status: string }[]
}
export type RunSummary = {
  run_id: string
  task_preview: string
  status: string
  created_at: string
  completed_at: string | null
  error: string | null
  actual_cost_usd: number
  saved_usd: number
  savings_pct: number
  escalations: number
}
export type History = {
  total_runs: number
  total_spent_usd: number
  total_saved_usd: number
  runs: RunSummary[]
  routing_hint_breakdown: Record<string, { subtask_count: number; avg_savings_pct: number }>
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw new ApiError("Can't reach the Tokenwise server. Check that it is running, then try again.", 0)
  }
  if (response.ok) return response.json()
  const body = await response.json().catch(() => null)
  // The dev proxy answers 500 or 502 with no JSON when the backend is down.
  if (!body && response.status >= 500) throw new ApiError("Can't reach the Tokenwise server. Check that it is running, then try again.", 0)
  const detail = typeof body?.detail === 'string' ? body.detail : null
  if (response.status === 429 && !detail) throw new ApiError('Too many requests. Wait a minute, then try again.', 429)
  throw new ApiError(detail ?? 'The server refused the request. Check the task and try again.', response.status)
}

export const getHistory = () => call<History>('/history?limit=500')
export const getRun = (id: string) => call<SavedRun>(`/history/${encodeURIComponent(id)}`)
export const stopRun = (id: string) => call<unknown>(`/runs/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const startRun = (task: string, quality_floor: Floor) =>
  call<{ run_id: string }>('/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task, quality_floor }),
  })
