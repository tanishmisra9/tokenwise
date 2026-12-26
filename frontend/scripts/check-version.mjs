// The version rule: package.json holds the release number, pyproject.toml matches it, changelog.json records it,
// and shipped code never changes without a new one.
// Usage: npm run check:version [-- <base commit>]   (default origin/main; compares it with the working tree)
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const SHIPPED = ['frontend', 'tokenwise', 'pyproject.toml', 'uv.lock', ':(exclude,glob)**/*.md', ':(exclude,glob)**/*.test.ts', ':(exclude)frontend/scripts']
const errors = []

const { version } = JSON.parse(read('frontend/package.json'))
const releases = JSON.parse(read('frontend/src/changelog.json'))
const python = /^version = "(.+)"$/m.exec(read('pyproject.toml'))?.[1]
if (python !== version) errors.push(`pyproject.toml is ${python} but package.json is ${version}.`)
if (releases[0].version !== version) errors.push(`The top of changelog.json is ${releases[0].version} but package.json is ${version}.`)

const number = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v)
  if (!m) errors.push(`"${v}" is not a major.minor.patch version.`)
  return m ? m[1] * 1e8 + m[2] * 1e4 + +m[3] : 0
}
releases.forEach((r, i) => {
  number(r.version)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) errors.push(`${r.version}: the date must be YYYY-MM-DD.`)
  if (!r.changes.length) errors.push(`${r.version}: no changes listed.`)
  const older = releases[i + 1]
  if (older && number(r.version) <= number(older.version)) errors.push(`${r.version} must be higher than ${older.version}.`)
  if (older && r.date < older.date) errors.push(`${r.version} is dated before ${older.version}.`)
})

const base = process.argv[2] || 'origin/main'
let before
try {
  before = JSON.parse(git('show', `${base}:frontend/package.json`)).version
} catch {
  console.log(`No base commit "${base}" (new branch or first push): skipping the bump check.`)
}
if (before) {
  const changed = [git('diff', '--name-only', base, '--', ...SHIPPED), git('ls-files', '--others', '--exclude-standard', '--', ...SHIPPED)].filter(Boolean).join('\n')
  if (changed && number(version) <= number(before)) errors.push(`Shipped code changed since ${base} but the version is still ${version}. Bump it:\n${changed}`)
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(`Version ${version} OK.`)
