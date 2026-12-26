import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { m, useReducedMotion } from 'framer-motion'
import { layout, linkPath, STOP, type Point } from '../lib/layout'
import { modelName, OUTCOME } from '../lib/format'
import type { Run } from '../lib/run'

export type Pick = { piece: string; index: number }

export function RouteMap({ run, pick, onPick }: { run: Run; pick: Pick | null; onPick: (p: Pick) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const reduce = useReducedMotion()
  useLayoutEffect(() => {
    const el = box.current!
    const watch = new ResizeObserver(() => setWidth(el.clientWidth))
    setWidth(el.clientWidth)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const vertical = width < 620
  const map = useMemo(() => (width ? layout(run, vertical, width) : null), [run, vertical, width])
  // Only stops and lines added after the first drawing fade in; a map that is already finished is just there.
  const drawn = useRef(false)
  useEffect(() => {
    if (map) drawn.current = true
  }, [map])
  if (!map) return <div ref={box} className="map min-h-80" />

  // On a phone the tiers stand side by side and stretch to fill the screen; only that direction is scaled.
  const scale = vertical ? Math.max(0.9, width / map.cross) : 1
  const scaled = <T extends Point>(p: T) => ({ ...p, y: p.y * scale })
  const at = (p: Point) => (vertical ? { x: p.y * scale, y: p.x } : { x: p.x, y: p.y })
  const size = vertical ? { width: map.cross * scale, height: map.length } : { width: map.length, height: map.cross }
  const spring = reduce ? { duration: 0 } : { duration: 0.45, ease: [0.16, 1, 0.3, 1] as const }
  const lit = (piece: string) => !pick || pick.piece === piece
  const links = [...map.links].sort((a, b) => Number(lit(a.pieces[0])) - Number(lit(b.pieces[0])))

  return (
    <div ref={box} className={`map ${vertical ? 'vertical' : ''}`} role="group" aria-label="Map of the run. Each button is one attempt.">
      <div className="relative" style={size}>
        <svg {...size} aria-hidden="true" className="block">
          {map.bands.map((b) => {
            const span = { start: b.start * scale, size: b.size * scale }
            const area = vertical ? { x: span.start, y: 0, width: span.size, height: size.height } : { x: 0, y: span.start, width: size.width, height: span.size }
            return <rect key={b.tier} {...area} fill={b.tier === 2 ? 'var(--band-mid)' : 'var(--band)'} />
          })}
          {links.map((l) => {
            const d = linkPath({ from: scaled(l.from), to: scaled(l.to) }, map.step, vertical)
            return (
              <m.path
                key={l.key}
                d={d}
                initial={drawn.current && { opacity: 0, d }}
                animate={{ opacity: lit(l.pieces[0]) ? 1 : 0.3, d }}
                transition={spring}
                fill="none"
                stroke={l.pending ? 'var(--wait)' : `var(--tier-${l.tier})`}
                strokeWidth={l.kind === 'retry' ? 7 : 4}
                strokeDasharray={l.pending ? '2 9' : undefined}
                strokeLinecap={l.pending ? 'round' : undefined}
              />
            )
          })}
        </svg>
        {map.bands.map((b) => (
          <span key={b.tier} aria-hidden="true" className="absolute text-[15px] leading-none font-bold" style={{ color: `var(--tier-${b.tier})`, ...(vertical ? { left: b.start * scale + 8, top: 12 } : { left: 12, top: b.start + 13 }) }}>
            Tier {b.tier}
          </span>
        ))}
        {([['Task', map.task, true], ['Answer', map.answer, run.status === 'completed']] as const).map(([name, p, reached]) => (
          <m.div key={name} aria-hidden="true" className={`terminus ${reached ? 'reached' : ''}`} initial={false} animate={at(p)} transition={spring}><span>{name}</span></m.div>
        ))}
        {map.stops.map((s) => {
          const attempt = s.piece.attempts[s.index]
          const outcome = attempt?.outcome ?? 'waiting'
          const model = modelName(attempt?.model ?? s.piece.planned.model_id)
          const text = attempt
            ? `${s.piece.letter}, attempt ${s.index + 1}: ${model}, Tier ${s.tier}. ${OUTCOME[attempt.outcome]}.`
            : `${s.piece.letter}: planned for ${model}, Tier ${s.tier}.`
          const spot = { x: at(s).x - STOP / 2, y: at(s).y - STOP / 2 }
          const looks = outcome === 'degraded' ? 'accepted' : outcome
          return (
            <m.button
              key={`${s.piece.id}-${s.index}`}
              type="button"
              className={`stop tier-${s.tier} ${s.provider} ${looks}`}
              initial={drawn.current && { ...spot, opacity: 0 }}
              animate={{ ...spot, opacity: 1 }}
              transition={spring}
              aria-label={text}
              aria-pressed={pick?.piece === s.piece.id && pick.index === s.index}
              data-tip={`${text} Select to see why.`}
              onClick={() => onPick({ piece: s.piece.id, index: s.index })}
            >
              {s.piece.letter}
            </m.button>
          )
        })}
      </div>
    </div>
  )
}

export function Legend({ run }: { run: Run }) {
  const has = (...o: string[]) => run.pieces.some((p) => (p.attempts.length ? p.attempts.some((a) => o.includes(a.outcome)) : o.includes('waiting')))
  const items: [string, string, boolean][] = [
    ['openai', 'OpenAI', true], ['', 'Claude', true], ['accepted', 'Accepted', true],
    ['short', 'Fell short or failed', has('short', 'error')], ['waiting', 'Not started', has('waiting')],
  ]
  return (
    <ul className="legend mt-3.5 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-soft">
      {items.filter((i) => i[2]).map(([look, name]) => (
        <li key={name} className="flex items-center gap-2"><span className={`stop ${look}`} aria-hidden="true" />{name}</li>
      ))}
    </ul>
  )
}
