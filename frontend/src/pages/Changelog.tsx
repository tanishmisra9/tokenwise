import releases from '../changelog.json'
import { day } from '../lib/format'

export function Changelog() {
  return (
    <>
      <title>Changelog | Tokenwise</title>
      <h1>Changelog</h1>
      <ol className="mt-8 grid gap-10">
        {releases.map((r) => (
          <li key={r.version} className="grid grid-cols-[11rem_minmax(0,1fr)] gap-x-8 gap-y-2 border-t border-rule pt-5 max-sm:grid-cols-1">
            <div><h2>{r.version}</h2><p className="text-soft">{day(`${r.date}T12:00:00`)}</p></div>
            <ul className="grid max-w-[70ch] list-disc gap-2 pl-5">{r.changes.map((c) => <li key={c}>{c}</li>)}</ul>
          </li>
        ))}
      </ol>
    </>
  )
}
