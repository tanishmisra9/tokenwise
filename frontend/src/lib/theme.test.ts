import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync('src/index.css', 'utf8')
const tokens = (selector: string) => Object.fromEntries([...css.slice(css.indexOf(selector)).split('}')[0].matchAll(/--([\w-]+): (#\w{6})/g)].map((m) => [m[1], m[2]]))
const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a: string, b: string) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

it.each([':root {', "[data-theme='dark'] {"])('has readable colours in %s', (selector) => {
  const t = tokens(selector)
  for (const text of ['ink', 'soft', 'tier-1', 'tier-2', 'tier-3', 'bad']) for (const ground of ['bg', 'band', 'band-mid', 'sel']) expect(contrast(t[text], t[ground]), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
  for (const tier of ['tier-1', 'tier-2', 'tier-3']) expect(contrast(t['on-tier'], t[tier]), `on ${tier}`).toBeGreaterThanOrEqual(4.5)
  for (const ground of ['bg', 'band', 'band-mid']) expect(contrast(t.wait, t[ground]), `wait on ${ground}`).toBeGreaterThanOrEqual(3)
})
