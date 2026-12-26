import type { Piece, Run } from './run'
import type { Provider, Tier } from './api'

/* Places a run on the map. Two rules keep busy runs readable, and layout.test.ts checks both on random runs:
   1. A piece holds its lane in a tier until the last piece that depends on it starts.
   2. A line changes height only in the gap just before its next stop, never across a column of stops. */
export const STOP = 28
const MIN_STEP = 54
const EDGE = 19 // how far from a stop's centre a line may bend

export type Point = { x: number; y: number }
export type Stop = Point & { piece: Piece; index: number; tier: Tier; provider: Provider }
export type Link = { key: string; pieces: string[]; from: Point; to: Point; tier: Tier; kind: 'retry' | 'handoff'; pending: boolean }
export type Band = { tier: Tier; start: number; size: number }
export type Layout = { stops: Stop[]; links: Link[]; bands: Band[]; task: Point; answer: Point; length: number; cross: number; step: number }

/** `x` runs along the route and `y` across the tiers. When `vertical`, the map component swaps them. */
export function layout(run: Pick<Run, 'pieces' | 'status'>, vertical: boolean, available: number): Layout {
  const byId = new Map(run.pieces.map((p) => [p.id, p]))
  const wave = new Map<string, number>()
  const waveOf = (p: Piece): number => {
    if (!wave.has(p.id)) wave.set(p.id, p.deps.length ? 1 + Math.max(...p.deps.map((d) => waveOf(byId.get(d)!))) : 0)
    return wave.get(p.id)!
  }
  run.pieces.forEach(waveOf)

  const nodes = run.pieces.map((piece) => ({
    piece,
    column: 0,
    lanes: {} as Partial<Record<Tier, number>>,
    stops: (piece.attempts.length ? piece.attempts : [piece.planned]).map(({ tier, provider }) => ({ tier, provider })),
  }))
  let column = 1
  for (let w = 0; w <= Math.max(0, ...wave.values()); w++) {
    const group = nodes.filter((n) => wave.get(n.piece.id) === w)
    group.forEach((n) => (n.column = column))
    column += Math.max(1, ...group.map((n) => n.stops.length))
  }
  const last = column

  const lanePitch = vertical ? 32 : 36
  const pad = vertical ? 14 : 16
  const head = vertical ? 0 : 26
  const bands: Band[] = []
  const laneCount = {} as Record<Tier, number>
  let offset = 0
  for (const tier of (vertical ? [1, 2, 3] : [3, 2, 1]) as Tier[]) {
    const lanes: [number, number][][] = []
    for (const n of nodes) {
      const columns = n.stops.flatMap((s, i) => (s.tier === tier ? [n.column + i] : []))
      if (!columns.length) continue
      let end = columns.at(-1)!
      if (n.stops.at(-1)!.tier === tier) {
        const dependents = nodes.filter((o) => o.piece.deps.includes(n.piece.id))
        end = Math.max(end, (dependents.length ? Math.max(...dependents.map((o) => o.column)) : last) - 1)
      }
      let lane = lanes.findIndex((l) => l.every(([a, b]) => columns[0] > b || end < a))
      if (lane < 0) lane = lanes.push([]) - 1
      lanes[lane].push([columns[0], end])
      n.lanes[tier] = lane
    }
    laneCount[tier] = Math.max(1, lanes.length)
    const size = Math.max(laneCount[tier] * lanePitch + pad * 2 + head - 8, vertical ? 84 : 104)
    bands.push({ tier, start: offset, size })
    offset += size + 6
  }
  const cross = offset - 6

  const step = vertical ? MIN_STEP : Math.max(MIN_STEP, (available - 110) / last)
  const margin = vertical ? 64 : 46
  const along = (c: number) => margin + c * step
  const across = (tier: Tier, lane: number) => {
    const band = bands.find((b) => b.tier === tier)!
    return band.start + head + (band.size - head) / 2 + (lane - (laneCount[tier] - 1) / 2) * lanePitch
  }

  const placed = new Map(nodes.map((n) => [n.piece.id, n.stops.map((s, i): Stop => ({ ...s, piece: n.piece, index: i, x: along(n.column + i), y: across(s.tier, n.lanes[s.tier]!) }))]))
  // The ends sit mid-map, or level with the nearest stop when that is close, so a one-stop run is a straight line.
  const level = (y = cross / 2) => (Math.abs(y - cross / 2) < lanePitch / 2 ? y : cross / 2)
  const task = { x: along(0), y: level(nodes[0] && placed.get(nodes[0].piece.id)![0].y) }
  const answer = { x: along(last), y: level(nodes.length ? placed.get(nodes.at(-1)!.piece.id)!.at(-1)!.y : undefined) }
  const stops: Stop[] = []
  const links: Link[] = []
  for (const { piece } of nodes) {
    const own = placed.get(piece.id)!
    stops.push(...own)
    own.slice(1).forEach((to, i) => links.push({ key: `${piece.id}-${i}`, pieces: [piece.id], from: own[i], to, tier: to.tier, kind: 'retry', pending: false }))
    const handoff = (key: string, pieces: string[], from: Point, to: Point, tier: Tier, pending: boolean) =>
      links.push({ key: `${key}${pending ? '?' : ''}`, pieces, from, to, tier, kind: 'handoff', pending })
    const pending = !piece.attempts.length
    if (!piece.deps.length) handoff(`task-${piece.id}`, [piece.id], task, own[0], own[0].tier, pending)
    for (const d of piece.deps) handoff(`${d}>${piece.id}`, [piece.id, d], placed.get(d)!.at(-1)!, own[0], own[0].tier, pending)
    if (!run.pieces.some((p) => p.deps.includes(piece.id))) handoff(`${piece.id}-answer`, [piece.id], own.at(-1)!, answer, own.at(-1)!.tier, run.status !== 'completed')
  }
  return { stops, links, bands, task, answer, length: vertical ? along(last) + 60 : Math.max(available, along(last) + 64), cross, step }
}

/** The path for a link. It always has the same commands, so a line can animate from one shape to the next. */
export function linkPath({ from: f, to: t }: Pick<Link, 'from' | 'to'>, step: number, vertical: boolean) {
  const a = t.x - step + EDGE
  const b = t.x - EDGE
  const k = Math.min(12, Math.abs(t.y - f.y) / 2)
  const length = Math.hypot(b - a, t.y - f.y) || 1
  const ux = ((b - a) / length) * k
  const uy = ((t.y - f.y) / length) * k
  const lead = Math.min(k, 6)
  const xy = (x: number, y: number) => (vertical ? `${y.toFixed(1)} ${x.toFixed(1)}` : `${x.toFixed(1)} ${y.toFixed(1)}`)
  return `M${xy(f.x, f.y)} L${xy(a - lead, f.y)} Q${xy(a, f.y)} ${xy(a + ux, f.y + uy)} L${xy(b - ux, t.y - uy)} Q${xy(b, t.y)} ${xy(b + lead, t.y)} L${xy(t.x, t.y)}`
}
