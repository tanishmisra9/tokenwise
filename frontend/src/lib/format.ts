import type { RunSummary } from './api'
import { STOPPED, type Attempt, type Outcome, type PieceStatus, type Run, type RunStatus } from './run'

export const money = (n: number) => (n === 0 ? '$0' : n < 0.0001 ? 'under $0.0001' : `$${n.toFixed(n < 0.01 ? 4 : n < 1 ? 3 : 2)}`)
export function duration(seconds: number) {
  if (seconds > 0 && seconds < 1) return 'under 1 s'
  const s = Math.round(seconds)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`
}
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const NAMES: Record<string, string> = { 'gpt-4o': 'GPT-4o', 'gpt-4o-mini': 'GPT-4o mini', 'gpt-6-luna': 'GPT-6 Luna', 'gpt-6.2-sol': 'GPT-6.2 Sol', 'gpt-6.3-astra': 'GPT-6.3 Astra' }
/** claude-sonnet-5-6 → Sonnet 5.6; claude-opus-4-1-20250805 → Opus 4.1; claude-3-5-haiku-20241022 → Haiku 3.5. */
export function modelName(id: string) {
  const version = /^claude-(?:([a-z]+)-(\d+)(?:-(\d{1,2}))?|(\d+)(?:-(\d{1,2}))?-([a-z]+))(?:-\d{8})?$/.exec(id)
  if (!version) return NAMES[id] ?? id
  const name = version[1] ?? version[6]
  const minor = version[3] ?? version[5]
  return `${name[0].toUpperCase()}${name.slice(1)} ${version[2] ?? version[4]}${minor ? `.${minor}` : ''}`
}
export const PROVIDER = { openai: 'OpenAI', anthropic: 'Claude' } as const

export const OUTCOME: Record<Outcome, string> = {
  running: 'Running', accepted: 'Accepted', degraded: 'Accepted unchecked', short: 'Fell short', error: 'Failed', stopped: 'Stopped',
}
export const PIECE: Record<PieceStatus, string> = {
  waiting: 'Waiting', running: 'Running', accepted: 'Accepted', degraded: 'Accepted unchecked', failed: 'Failed', stopped: 'Stopped', skipped: 'Not started',
}
export const RUN: Record<RunStatus, string> = {
  starting: 'Starting', planning: 'Planning', running: 'Running', completed: 'Finished', failed: 'Failed', stopped: 'Stopped',
}
export const summaryStatus = (r: RunSummary) => (r.status === 'completed' ? RUN.completed : r.error === STOPPED ? RUN.stopped : RUN.failed)

export const WORK: Record<string, string> = {
  general_reasoning: 'Reasoning', structured_output: 'Structured data', instruction_following: 'Following instructions',
  creative_synthesis: 'Writing', code_generation: 'Code',
}

/** The backend's error text in plain words where the wording is known; anything else is shown as it is. */
export function plainReason(text: string) {
  const timeout = /timed out after ([\d.]+)s/.exec(text)
  if (timeout) return `No reply within the ${Math.round(+timeout[1])} second limit.`
  const slow = /Latency threshold exceeded at (\d+) ms/.exec(text)
  if (slow) return `The reply took ${Math.round(+slow[1] / 1000)} seconds, longer than allowed.`
  if (/stop_reason=max_tokens/.test(text)) return 'The reply was cut off at the length limit.'
  if (/stop_reason=refusal/.test(text)) return 'The model declined to answer.'
  return text
}

/** Why a whole run failed, naming the piece by its letter on the map instead of the backend's id. */
export function whyFailed(run: Run) {
  const m = /^Subtask (\S+) failed( validation)?(?: at Tier (\d))?: ([\s\S]*)$/.exec(run.error)
  const piece = m && run.pieces.find((p) => p.id === m[1])
  if (!piece) return plainReason(run.error)
  return `Piece ${piece.letter} ${m[2] ? `still fell short at Tier ${m[3]}` : 'got no usable reply from any model it tried'}. ${plainReason(m[4])}`
}

/** What Tokenwise did after an attempt that didn't work. */
export function nextMove(a: Attempt, next?: Attempt) {
  if (!next) return ''
  const name = modelName(next.model)
  if (next.tier > a.tier) return `Moved up to Tier ${next.tier}, ${name}.`
  return next.provider !== a.provider ? `Switched to ${name} at the same tier.` : `Tried ${name} again.`
}
