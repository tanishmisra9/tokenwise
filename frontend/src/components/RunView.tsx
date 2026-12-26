import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { duration, modelName, money, nextMove, PIECE, plainReason, plural, PROVIDER } from '../lib/format'
import { isOver, type Piece, type Run } from '../lib/run'
import { Legend, RouteMap, type Pick } from './RouteMap'

/** What to show before anyone picks a stop: the furthest attempt still running, or the piece that took the most tries. */
function suggest(run: Run): Pick | null {
  if (!run.pieces.length) return null
  const busy = run.pieces.filter((p) => p.status === 'running')
  const failed = run.pieces.filter((p) => p.status === 'failed')
  const from = busy.length ? busy : failed.length ? failed : run.pieces
  const piece = from.reduce((best, p) => (p.attempts.length > best.attempts.length ? p : best))
  return { piece: piece.id, index: Math.max(0, piece.attempts.length - 1) }
}

/** Seconds since a moment, updating once a second while `on`. */
export function useElapsed(since: string | null, on: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [on, since])
  return since ? Math.max(0, (now - Date.parse(since)) / 1000) : 0
}

function Detail({ run, piece, index, onPick }: { run: Run; piece: Piece; index: number; onPick: (p: Pick) => void }) {
  const attempt = piece.attempts[index]
  const before = piece.attempts[index - 1]
  const after = piece.attempts[index + 1]
  const live = attempt?.outcome === 'running' && run.id !== 'sample'
  const elapsed = useElapsed(attempt?.startedAt ?? null, live)
  const letters = piece.deps.map((d) => run.pieces.find((p) => p.id === d)!.letter)

  if (!attempt)
    return (
      <>
        <h2>{piece.letter}. {piece.name}</h2>
        <p className="mt-2.5">{isOver(run.status) ? 'The run ended before this piece started.' : letters.length ? `Waiting for ${letters.join(' and ')}.` : 'About to start.'}</p>
        <p className="mt-2.5">Planned for Tier {piece.planned.tier}, {modelName(piece.planned.model_id)}.</p>
      </>
    )
  const go = (to: number, on: boolean, name: string, tip: string) => (
    <button type="button" className="btn" aria-disabled={!on} data-tip={on ? tip : 'There are no more attempts this way'} onClick={() => on && onPick({ piece: piece.id, index: to })}>{name}</button>
  )
  return (
    <>
      <h2>{piece.letter}. {piece.name}</h2>
      <p className="mt-2.5"><b style={{ color: `var(--tier-${attempt.tier})` }}>Tier {attempt.tier}</b>, {modelName(attempt.model)} by {PROVIDER[attempt.provider]}</p>
      {attempt.reason && <p className="mt-2.5 font-bold [overflow-wrap:anywhere]">{plainReason(attempt.reason)}</p>}
      {after && <p className="mt-2.5">{nextMove(attempt, after)}</p>}
      {attempt.outcome === 'running' && <p className="mt-2.5">Working on it now.{before?.reason && <> The last try didn’t work: <b className="[overflow-wrap:anywhere]">{plainReason(before.reason)}</b></>}</p>}
      {attempt.outcome === 'accepted' && <p className="mt-2.5">{index ? `Accepted on attempt ${index + 1}.` : 'Accepted on the first try.'}</p>}
      {piece.status === 'split' && !after && <p className="mt-2.5">The task was then split into sections.</p>}
      {attempt.outcome === 'degraded' && <p className="mt-2.5">Written by the cheapest tier, because the run had reached its budget.</p>}
      {attempt.outcome === 'stopped' && <p className="mt-2.5">The run ended before this attempt was accepted.</p>}
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&_dt]:text-soft">
        <dt>Attempt</dt><dd>{index + 1} of {piece.attempts.length}</dd>
        <dt>Time</dt><dd>{attempt.outcome === 'running' ? (live ? `${duration(elapsed)} so far` : 'Running') : attempt.seconds === null ? 'Not recorded' : duration(attempt.seconds)}</dd>
        <dt>Cost</dt><dd>{attempt.outcome === 'running' ? 'Known when it finishes' : attempt.cost !== null ? money(attempt.cost) : isOver(run.status) && run.id !== 'sample' ? 'Unknown, no reply arrived' : 'Shown when the run ends'}</dd>
      </dl>
      {piece.attempts.length > 1 && (
        <div className="mt-5 flex gap-2">
          {go(index - 1, index > 0, 'Previous', 'Show the attempt before this one')}
          {go(index + 1, !!after, 'Next', 'Show what was tried after this')}
        </div>
      )}
      {/* A one-piece run repeats its answer here, unless it was stopped and has no answer. */}
      {piece.output && !after && (run.pieces.length > 1 || !run.answer) && (
        <details className="mt-5">
          <summary className="link min-h-8" data-tip="Open or close the text this piece handed on">What this piece wrote</summary>
          <p className="mt-2 max-h-72 overflow-auto bg-band p-3 text-[15px] whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{piece.output}</p>
        </details>
      )}
    </>
  )
}

/** The map with the explanation beside it, then whatever the page adds, then the same run as a plain list. */
export function RunView({ run, children, list = true }: { run: Run; children?: ReactNode; list?: boolean }) {
  const [picked, setPicked] = useState<Pick | null>(null)
  const valid = picked && run.pieces.some((p) => p.id === picked.piece && picked.index < Math.max(1, p.attempts.length))
  const pick = valid ? picked : suggest(run)
  const piece = run.pieces.find((p) => p.id === pick?.piece)
  const unanswered = run.pieces.some((p) => p.attempts.some((a) => a.cost === null))
  const route = (p: Piece) => p.attempts.map((a) => `T${a.tier} ${modelName(a.model)}`).filter((x, i, all) => x !== all[i - 1])

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_290px] items-start gap-8 max-[1100px]:grid-cols-[minmax(0,1fr)]">
        <div>
          <RouteMap run={run} pick={pick} onPick={setPicked} />
          <Legend run={run} />
        </div>
        <section aria-label="Selected attempt" className="min-w-0 border-l-[1.5px] border-ink pl-6 [&_h2]:text-xl max-[1100px]:border-t-[1.5px] max-[1100px]:border-l-0 max-[1100px]:pt-4 max-[1100px]:pl-0">
          {piece && <Detail run={run} piece={piece} index={pick!.index} onPick={setPicked} />}
        </section>
      </div>
      {children}
      {list && (
        <section className="mt-11">
          <h2 className="mb-3">Every piece</h2>
          <table className="table pieces">
            <thead><tr><th><span className="sr-only">Letter</span></th><th>Piece</th><th>Route</th><th>Result</th><th className="num">Time</th><th className="num">Cost</th></tr></thead>
            <tbody>
              {run.pieces.map((p) => {
                const seconds = p.attempts.reduce((n, a) => n + (a.seconds ?? 0), 0)
                const cost = p.attempts.reduce((n, a) => n + (a.cost ?? 0), 0)
                return (
                  <tr key={p.id} className={p.id === pick?.piece ? 'selected' : ''}>
                    <td className="font-bold">{p.letter}</td>
                    <td><button type="button" className="link" data-tip="Show this piece’s route on the map" onClick={() => setPicked({ piece: p.id, index: Math.max(0, p.attempts.length - 1) })}>{p.name}</button></td>
                    <td>{route(p).map((name, i) => <Fragment key={i}>{i > 0 && ' → '}<span className="whitespace-nowrap">{name}</span></Fragment>)}{!p.attempts.length && 'Not started'}</td>
                    <td>{PIECE[p.status]}{p.attempts.length > 1 && `, ${p.attempts.length} attempts`}</td>
                    <td className="num">{seconds > 0 && duration(seconds)}</td>
                    <td className="num">{cost > 0 && money(cost)}</td>
                  </tr>
                )
              })}
              {!!run.stats?.planning_cost_usd && <tr><td /><td>Planning the sections</td><td /><td /><td /><td className="num">{money(run.stats.planning_cost_usd)}</td></tr>}
            </tbody>
            {run.stats && (
              <tfoot>
                <tr><td /><td>{run.stats.counts_every_call ? 'Total' : 'Total for worker calls'}</td><td /><td /><td /><td className="num">{money(run.stats.actual_cost_usd)}</td></tr>
              </tfoot>
            )}
          </table>
          {run.stats && !run.stats.counts_every_call && <p className="mt-2.5 max-w-[70ch] text-soft">This run was made before version 3.1, which began to record every call. Planning, checking and combining also cost money, so the real total was higher.</p>}
          {isOver(run.status) && unanswered && <p className="mt-2.5 max-w-[70ch] text-soft">A call that got no reply has no recorded cost, but the provider may still charge for it.</p>}
        </section>
      )}
    </>
  )
}

export function runSummary(run: Run) {
  const attempts = run.pieces.reduce((n, p) => n + p.attempts.length, 0)
  const ups = run.pieces.reduce((n, p) => n + p.attempts.filter((a, i) => i > 0 && a.tier > p.attempts[i - 1].tier).length, 0)
  const cost = run.stats && run.stats.actual_cost_usd > 0
    ? ` Cost ${money(run.stats.actual_cost_usd)}${run.stats.counts_every_call ? '' : ' in worker calls'}.` : ''
  return attempts ? `${plural(attempts, 'attempt')}${ups ? `, ${plural(ups, 'move up a tier', 'moves up a tier')}` : ''}.${cost}` : ''
}
