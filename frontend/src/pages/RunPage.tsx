import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { stopRun } from '../lib/api'
import { day, duration, whyFailed } from '../lib/format'
import type { Run } from '../lib/run'
import { useRun } from '../lib/useRun'
import { runSummary, RunView, useElapsed } from '../components/RunView'
import { Message } from './Message'

// The Markdown code is large, so it loads only when there is an answer to show.
const Answer = lazy(() => import('../components/Answer'))
const LONG = 150

function Heading({ task }: { task: string }) {
  const [open, setOpen] = useState(false)
  if (task.length <= LONG) return <h1 className="max-w-[26em] [overflow-wrap:anywhere]">{task}</h1>
  return (
    <>
      <h1 className="max-w-[26em] [overflow-wrap:anywhere]">{task.slice(0, LONG).replace(/\s+\S*$/, '')}…</h1>
      <button type="button" className="link mt-2 min-h-8" aria-expanded={open} data-tip={open ? 'Hide the full wording' : 'Show the task exactly as it was written'} onClick={() => setOpen(!open)}>
        {open ? 'Hide the full task' : 'Show the full task'}
      </button>
      {open && <p className="mt-2 max-w-[70ch] whitespace-pre-wrap [overflow-wrap:anywhere]">{task}</p>}
    </>
  )
}

function Stop({ id }: { id: string }) {
  const [state, setState] = useState<'ready' | 'asked' | string>('ready')
  const asked = state === 'asked'
  const button = useRef<HTMLButtonElement>(null)
  // This button goes away when the run ends. If it had the keyboard focus, hand that to the button that replaces it.
  useLayoutEffect(() => {
    const el = button.current
    return () => {
      if (el === document.activeElement) queueMicrotask(() => document.getElementById('use-again')?.focus())
    }
  }, [])
  const stop = () => {
    if (asked) return
    setState('asked')
    stopRun(id).catch((e: Error) => setState(e.message))
  }
  return (
    <div className="max-w-64 sm:text-right">
      <button ref={button} type="button" className="btn" aria-disabled={asked} data-tip={asked ? 'Waiting for the calls already sent to finish' : 'End this run. The pieces already finished are kept'} onClick={stop}>{asked ? 'Stopping…' : 'Stop run'}</button>
      <p role="status" className="mt-2 empty:hidden">{asked ? 'Ends when the current calls finish.' : state !== 'ready' && state}</p>
    </div>
  )
}

function phase(run: Run) {
  if (run.status !== 'running') return 'Starting'
  if (run.pieces.length === 1) return 'Writing the answer'
  const sections = run.pieces.filter((p) => p.status !== 'split')
  const now = sections.findIndex((p) => p.status === 'running' || p.status === 'waiting')
  return now < 0 ? 'Finishing' : `Writing section ${now + 1} of ${sections.length}`
}

export function RunPage() {
  const { id = '' } = useParams()
  return <RunById key={id} id={id} />
}

function RunById({ id }: { id: string }) {
  const { link, run, problem, over, retry } = useRun(id)
  const elapsed = useElapsed(run.startedAt, !over && link !== 'missing' && link !== 'error')

  if (link === 'missing')
    return <Message title="This run isn’t here" text="The link may be wrong, or the server restarted before the run finished." action={<Link to="/ledger" className="btn" data-tip="See every run that was saved">Open the ledger</Link>} />
  if (link === 'error') return <Message title="Couldn’t load this run" text={problem} action={<button type="button" className="btn" data-tip="Ask the server for this run again" onClick={retry}>Try again</button>} />
  if (!run.task && link === 'lost')
    return <Message title="No connection to the server" text="The run may be going on without this page." action={<button type="button" className="btn" data-tip="Connect to this run again and catch up" onClick={retry}>Reconnect</button>} />
  if (!run.task) return <Message title={link === 'reconnecting' ? 'Connection lost. Reconnecting' : 'Loading the run'} busy />

  const took = run.startedAt && run.endedAt ? duration((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000) : ''
  const when = run.startedAt ? ` on ${day(run.startedAt)}` : ''
  const status = run.status === 'completed' ? `Finished in ${took}${when}.` : run.status === 'failed' ? `Failed after ${took}${when}.` : run.status === 'stopped' ? `Stopped after ${took}${when}.` : ''
  return (
    <>
      <title>{`${run.task.slice(0, 60)} | Tokenwise`}</title>
      <div className="mb-5 flex items-start justify-between gap-x-8 gap-y-4 max-sm:flex-col">
        <div className="min-w-0">
          <Heading task={run.task} />
          <p className="mt-2 text-soft">
            <span role="status">{over ? status : `${phase(run)}.`}</span>{!over && ` ${duration(elapsed)} so far.`} {runSummary(run)}
          </p>
        </div>
        {over
          ? <Link id="use-again" className="btn" to="/#new" state={{ task: run.task }} data-tip="Open a new run with this task filled in">Use task again</Link>
          : <Stop id={id} />}
      </div>
      {link === 'reconnecting' && <p role="status" className="mb-5 border-[1.5px] border-ink px-4 pt-3 pb-2.5">Connection lost. Reconnecting. The run carries on without this page.</p>}
      {link === 'lost' && (
        <div role="alert" className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-[1.5px] border-ink px-4 py-3">
          <p>Still no connection to the server. The run may be going on without this page.</p>
          <button type="button" className="btn" data-tip="Connect to this run again and catch up" onClick={retry}>Reconnect</button>
        </div>
      )}
      {run.error && <div className="mb-5 max-w-[80ch] border-[1.5px] border-bad px-4 pt-3 pb-2.5"><p className="font-bold text-bad">Why it failed</p><p className="[overflow-wrap:anywhere]">{whyFailed(run)}</p></div>}
      {run.pieces.length > 0
        ? <RunView run={run}>{run.answer && <Suspense fallback={<p className="mt-11">Loading the answer</p>}><Answer text={run.answer} /></Suspense>}</RunView>
        : !over
          ? <div className="map grid h-80 place-items-center bg-band text-soft">The map appears when the first call starts.</div>
          : <p>The run ended before the first call, so there is no map to show.</p>}
    </>
  )
}
