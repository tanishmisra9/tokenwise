import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { getHistory, startRun, type Floor } from '../lib/api'
import { money, plural } from '../lib/format'
import { SAMPLE_STEPS, sampleAt } from '../lib/sample'
import { currentRun } from '../lib/useRun'
import { runSummary, RunView } from '../components/RunView'

const MAX = 2000
const FLOORS: [Floor, string, string][] = [
  ['low', 'As planned', 'Easy pieces start on the cheapest models and hard ones on the strongest.'],
  ['medium', 'Tier 2 or higher', 'No piece starts on the cheapest models.'],
  ['high', 'Tier 3 only', 'Every piece uses the strongest models. Costs the most.'],
]

function Sample() {
  const [step, setStep] = useState(SAMPLE_STEPS)
  const playing = step < SAMPLE_STEPS
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => setStep((s) => s + 1), 900)
    return () => clearTimeout(timer)
  }, [playing, step])
  const run = sampleAt(step)
  return (
    <section aria-labelledby="sample" className="mt-9">
      <div className="mb-4 flex items-start justify-between gap-x-8 gap-y-4 max-sm:flex-col">
        <div>
          <h2 id="sample">Sample: {run.task}</h2>
          <p className="mt-1 text-soft">This run and its figures are made up. {playing ? 'Playing now.' : runSummary(run)}</p>
        </div>
        <button type="button" className="btn" data-tip={playing ? 'Jump to the end of the sample' : 'Watch the sample build up one step at a time'} onClick={() => setStep(playing ? SAMPLE_STEPS : 2)}>
          {playing ? 'Skip to the end' : 'Play the sample'}
        </button>
      </div>
      <RunView run={run} list={false} />
    </section>
  )
}

function PastCosts() {
  const [text, setText] = useState('')
  useEffect(() => {
    getHistory().then(({ runs }) => {
      const costs = runs.filter((r) => r.status === 'completed').map((r) => r.actual_cost_usd)
      const latest = costs[0] // the history is newest first
      costs.sort((a, b) => a - b)
      if (!costs.length) return setText('There are no finished runs to compare with yet.')
      const middle = costs[Math.floor(costs.length / 2)]
      setText(costs.length < 3
        ? `Your last finished run cost ${money(latest)} in worker calls.`
        : `Your ${plural(costs.length, 'finished run')} cost ${money(costs[0])} to ${money(costs.at(-1)!)} each in worker calls, typically ${money(middle)}. The rest of the calls aren’t counted.`)
    }, () => {})
  }, [])
  return <p className="mt-3 text-soft">A run makes paid calls with your API keys. {text}</p>
}

function NewRun() {
  const { state, hash, key } = useLocation()
  const navigate = useNavigate()
  const [task, setTask] = useState<string>(state?.task ?? '')
  const [floor, setFloor] = useState<Floor>('medium')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (hash === '#new') field.current?.focus({ preventScroll: true })
  }, [hash, key])

  const submit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    if (!task.trim()) {
      setProblem('Write a task first.')
      return field.current?.focus()
    }
    setBusy(true)
    setProblem('')
    try {
      const { run_id } = await startRun(task.trim(), floor)
      currentRun.set(run_id)
      navigate(`/runs/${run_id}`)
    } catch (error) {
      setProblem((error as Error).message)
      setBusy(false)
    }
  }

  return (
    <section id="new" className="mt-14 border-t-[1.5px] border-ink pt-8">
      <h2>Try your own task</h2>
      <form onSubmit={submit} className="mt-4 grid max-w-3xl gap-5" noValidate>
        <div>
          <label htmlFor="task" className="font-semibold">Task</label>
          <p id="task-help" className="text-soft">Tasks with several parts work best, such as a comparison, a plan or a report.</p>
          <textarea ref={field} id="task" rows={5} maxLength={MAX} value={task} onChange={(e) => setTask(e.target.value)} aria-describedby="task-help task-problem" aria-invalid={!!problem}
            className="mt-2 block w-full resize-y border-[1.5px] border-ink bg-transparent px-3.5 py-3" />
          {task.length > MAX - 300 && <p className="mt-1 text-soft">{plural(MAX - task.length, 'character')} left</p>}
        </div>
        <fieldset>
          <legend className="font-semibold">Where pieces may start</legend>
          <div className="mt-1 grid gap-1">
            {FLOORS.map(([value, name, help]) => (
              <label key={value} className="flex cursor-pointer gap-3 py-2">
                <input type="radio" name="floor" value={value} checked={floor === value} onChange={() => setFloor(value)} className="mt-0.5 size-5 shrink-0 accent-ink" />
                <span><span className="font-semibold">{name}.</span> {help}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <button className="btn btn-main" aria-disabled={busy} data-tip="Split this task up and start the paid model calls">{busy ? 'Starting…' : 'Start run'}</button>
          <p id="task-problem" role="alert" className="mt-3 font-semibold text-bad empty:hidden">{problem}</p>
          <PastCosts />
        </div>
      </form>
    </section>
  )
}

export function Home() {
  return (
    <>
      <title>Tokenwise: each piece of a task on the cheapest model that can do it</title>
      <h1 className="max-w-[24em]">Split a task up, and send each piece to the cheapest model that can do it</h1>
      <p className="mt-3 max-w-[68ch] text-[17px] text-soft">
        Tokenwise plans a task as three to seven pieces. Each starts on the model tier its difficulty calls for, and climbs only when its reply falls short. The finished pieces are then combined into one answer. Select a stop on the map to see why a piece moved.
      </p>
      <Sample />
      <NewRun />
    </>
  )
}
