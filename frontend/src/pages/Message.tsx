import type { ReactNode } from 'react'

/** A whole page that is only a message: loading, missing or failed. */
export function Message({ title, text, action, busy }: { title: string; text?: string; action?: ReactNode; busy?: boolean }) {
  return (
    <div aria-busy={busy} className="min-h-[50vh]">
      <title>{`${title} | Tokenwise`}</title>
      <h1>{title}</h1>
      {text && <p role={busy ? undefined : 'alert'} className="mt-3 max-w-[60ch]">{text}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}
