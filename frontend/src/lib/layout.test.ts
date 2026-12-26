import { expect, it } from 'vitest'
import { layout } from './layout'
import type { Piece } from './run'
import type { Tier } from './api'

let seed = 7
const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
function randomPieces(): Piece[] {
  return Array.from({ length: 1 + rnd(7) }, (_, i) => {
    let tier = 1 + rnd(3)
    const attempts = Array.from({ length: rnd(5) === 0 ? 7 : rnd(5) }, () => {
      const a = { tier: tier as Tier, provider: 'openai' as const }
      if (tier < 3 && rnd(2)) tier++
      return a
    })
    const deps = Array.from({ length: i }, (_, d) => `p${d}`).filter(() => rnd(3) === 0)
    return { id: `p${i}`, deps, attempts, planned: { tier: tier as Tier, provider: 'openai', model_id: '' } } as unknown as Piece
  })
}

it('never draws a line through another stop, on 4,000 random runs', () => {
  let problems = 0
  for (let n = 0; n < 2000; n++) {
    const pieces = randomPieces()
    for (const vertical of [false, true]) {
      const { stops, links, step } = layout({ pieces, status: 'completed' }, vertical, 1022)
      stops.forEach((a, i) => stops.slice(0, i).forEach((b) => Math.hypot(a.x - b.x, a.y - b.y) < 30 && problems++))
      for (const l of links) {
        if (l.to.x - l.from.x < step - 0.01) problems++
        const bend = l.to.x - step + 19
        for (const s of stops) if (s !== l.from && s !== l.to && Math.abs(s.y - l.from.y) < 16 && s.x > l.from.x && s.x < bend) problems++
      }
    }
  }
  expect(problems).toBe(0)
})

it('draws a one-stop Tier 2 run as a straight line', () => {
  const piece = { id: 'task', deps: [], attempts: [{ tier: 2, provider: 'anthropic' }], planned: { tier: 2, provider: 'anthropic', model_id: '' } } as unknown as Piece
  for (const vertical of [false, true]) {
    const { task, answer, stops } = layout({ pieces: [piece], status: 'completed' }, vertical, 1022)
    expect([task.y, answer.y]).toEqual([stops[0].y, stops[0].y])
  }
})
