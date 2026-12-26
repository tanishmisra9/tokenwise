import { useCallback, useEffect, useReducer, useState } from 'react'
import { ApiError, getRun } from './api'
import { applyEvent, emptyRun, fromSaved, isOver, move, type Run, type RunEvent } from './run'

const RETRY_MS = 2000
const MAX_RETRIES = 5

/** The run this browser started last, until it ends. Feeds the "Current run" link. */
const KEY = 'tokenwise-current-run'
export const currentRun = {
  get: () => sessionStorage.getItem(KEY),
  set: (id: string) => sessionStorage.setItem(KEY, id),
  clear: (id: string) => sessionStorage.getItem(KEY) === id && sessionStorage.removeItem(KEY),
}

/* How the page is connected to its run, and the only changes allowed. A saved or missing run is never reconnected. */
export const LINK_EDGES = {
  loading: ['live', 'reconnecting', 'saved', 'missing', 'error'],
  live: ['live', 'reconnecting', 'saved'],
  reconnecting: ['live', 'reconnecting', 'lost', 'saved', 'missing'],
  lost: ['loading'],
  error: ['loading'],
  saved: [],
  missing: [],
} as const
export type LinkStatus = keyof typeof LINK_EDGES

type State = { link: LinkStatus; run: Run; problem: string }
type Action = { to: LinkStatus; problem?: string; run?: Run } | { events: RunEvent[] }
function reduce(state: State, action: Action): State {
  if ('events' in action) return { ...state, run: action.events.reduce(applyEvent, state.run) }
  const link = move(LINK_EDGES, state.link, action.to)
  return link ? { link, run: action.run ?? state.run, problem: action.problem ?? '' } : state
}

/** Shows a saved run, or follows a live one and swaps in the saved record when it ends. Mount it with `key={id}`. */
export function useRun(id: string) {
  const [state, dispatch] = useReducer(reduce, id, (id): State => ({ link: 'loading', run: emptyRun(id), problem: '' }))
  const [round, setRound] = useState(0)

  useEffect(() => {
    let closed = false
    let socket: WebSocket | null = null
    let timer = 0
    let retries = 0
    let seen = 0 // The server replays every event on each connection, so skip the ones already applied.
    let over = false

    const finish = async () => {
      currentRun.clear(id)
      const saved = await getRun(id).catch(() => null)
      if (!closed) dispatch({ to: 'saved', run: saved ? fromSaved(saved) : undefined })
    }
    const connect = () => {
      let count = 0
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/runs/${encodeURIComponent(id)}`)
      socket.onmessage = (message) => {
        const event: RunEvent = JSON.parse(message.data)
        if (closed || event.event === 'ping') return
        retries = 0
        dispatch({ to: 'live' })
        if (++count <= seen) return
        seen = count
        dispatch({ events: [event] })
        if (event.event === 'run_completed' || event.event === 'run_failed') {
          over = true
          finish()
        }
      }
      socket.onclose = async (e) => {
        if (closed || over) return
        if (e.code === 4404) {
          // The server doesn't know this run. It may have just been saved; otherwise it is gone.
          const saved = await getRun(id).catch(() => null)
          if (closed) return
          currentRun.clear(id)
          return dispatch(saved ? { to: 'saved', run: fromSaved(saved) } : { to: 'missing' })
        }
        if (retries++ >= MAX_RETRIES) return dispatch({ to: 'lost' })
        dispatch({ to: 'reconnecting' })
        timer = window.setTimeout(connect, RETRY_MS)
      }
    }

    getRun(id).then(
      (saved) => {
        if (closed) return
        currentRun.clear(id)
        dispatch({ to: 'saved', run: fromSaved(saved) })
      },
      (error: ApiError) => {
        if (closed) return
        if (error.status === 404) connect()
        else dispatch({ to: 'error', problem: error.message })
      },
    )
    return () => {
      closed = true
      clearTimeout(timer)
      socket?.close()
    }
  }, [id, round])

  const retry = useCallback(() => {
    dispatch({ to: 'loading', run: emptyRun(id) })
    setRound((n) => n + 1)
  }, [id])
  return { ...state, over: isOver(state.run.status), retry }
}
