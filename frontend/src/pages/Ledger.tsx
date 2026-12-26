import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getHistory, type History } from '../lib/api'
import { day, duration, money, plural, summaryStatus } from '../lib/format'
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

  const partial = history.runs.some((r) => !r.counts_every_call)
  return (
    <>
      <title>Ledger | Tokenwise</title>
      <h1>Ledger</h1>
      <p className="mt-3 max-w-[70ch] text-[17px]">
        {plural(history.total_runs, 'run')} cost {partial && 'at least '}<b>{money(history.total_spent_usd)}</b>.
      </p>
      {partial && <p className="mt-1 max-w-[70ch] text-soft">Runs made before version 3.1 didn’t record planning, checking and combining. Their costs have a plus sign, because the real cost was higher.</p>}
      <section className="mt-9">
        <h2 className="mb-3">Runs</h2>
        <table className="table runs">
          <thead><tr><th>Task</th><th>Date</th><th>Result</th><th className="num">Time</th><th className="num">Moves</th><th className="num">Cost</th></tr></thead>
          <tbody>
            {history.runs.map((r) => (
              <tr key={r.run_id}>
                <td className="max-w-[44rem]"><Link className="link" to={`/runs/${r.run_id}`}>{r.task_preview}</Link></td>
                <td className="whitespace-nowrap">{day(r.created_at)}</td>
                <td className="max-sm:text-right">{summaryStatus(r)}</td>
                <td className="num wide-only">{r.completed_at && duration((Date.parse(r.completed_at) - Date.parse(r.created_at)) / 1000)}</td>
                <td className="num wide-only">{r.escalations}</td>
                <td className="num max-sm:col-start-2">{money(r.actual_cost_usd)}{!r.counts_every_call && '+'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2.5 max-w-[70ch] text-soft"><span className="max-[760px]:hidden">Moves counts each change of provider or tier.</span>{history.total_runs > history.runs.length && ` Showing the latest ${history.runs.length} runs.`}</p>
      </section>
    </>
  )
}
