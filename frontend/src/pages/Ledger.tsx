import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getHistory, type History } from '../lib/api'
import { day, duration, money, plural, summaryStatus, WORK } from '../lib/format'
import { Message } from './Message'

export function Ledger() {
  const [history, setHistory] = useState<History | null>(null)
  const [problem, setProblem] = useState('')
  const load = useCallback(() => {
    setProblem('')
    getHistory().then(setHistory, (e: Error) => setProblem(e.message))
  }, [])
  useEffect(load, [load])

  if (problem) return <Message title="Couldn’t load the ledger" text={problem} action={<button type="button" className="btn" data-tip="Ask the server for the list again" onClick={load}>Try again</button>} />
  if (!history) return <Message title="Ledger" busy />
  if (!history.runs.length)
    return <Message title="Ledger" text="No runs yet. Every run you start is saved here with its map, answer and cost." action={<Link className="btn" to="/#new" data-tip="Go to the task box">Start a run</Link>} />

  const work = Object.entries(history.routing_hint_breakdown).sort((a, b) => b[1].subtask_count - a[1].subtask_count)
  return (
    <>
      <title>Ledger | Tokenwise</title>
      <h1>Ledger</h1>
      <p className="mt-3 max-w-[70ch] text-[17px]">
        {plural(history.total_runs, 'run')} cost <b>{money(history.total_spent_usd)}</b> in worker calls, <b>{money(history.total_saved_usd)}</b> less than the same calls at Tier 3 prices.
      </p>
      <p className="mt-1 max-w-[70ch] text-soft">Planning, checking and combining aren’t recorded, so the real cost is higher and the real saving is lower.</p>
      <section className="mt-9">
        <h2 className="mb-3">Runs</h2>
        <table className="table runs">
          <thead><tr><th>Task</th><th>Date</th><th>Result</th><th className="num">Time</th><th className="num">Moves</th><th className="num">Saved</th><th className="num">Cost</th></tr></thead>
          <tbody>
            {history.runs.map((r) => (
              <tr key={r.run_id}>
                <td className="max-w-[44rem]"><Link className="link" to={`/runs/${r.run_id}`}>{r.task_preview}</Link></td>
                <td className="whitespace-nowrap">{day(r.created_at)}</td>
                <td className="max-sm:text-right">{summaryStatus(r)}</td>
                <td className="num wide-only">{r.completed_at && duration((Date.parse(r.completed_at) - Date.parse(r.created_at)) / 1000)}</td>
                <td className="num wide-only">{r.escalations}</td>
                <td className="num wide-only">{r.saved_usd > 0 ? `${Math.round(r.savings_pct)}%` : 'None'}</td>
                <td className="num max-sm:col-start-2">{money(r.actual_cost_usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2.5 max-w-[70ch] text-soft">Moves counts each change of provider or tier.{history.total_runs > history.runs.length && ` Showing the latest ${history.runs.length} runs.`}</p>
      </section>
      {work.length > 0 && (
        <section className="mt-11 max-w-2xl">
          <h2 className="mb-3">Savings by type of work</h2>
          <table className="table">
            <thead><tr><th>Type of work</th><th className="num">Pieces</th><th className="num">Saved</th></tr></thead>
            <tbody>
              {work.map(([hint, w]) => <tr key={hint}><td>{WORK[hint] ?? hint}</td><td className="num">{w.subtask_count}</td><td className="num">{Math.round(w.avg_savings_pct)}%</td></tr>)}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}
