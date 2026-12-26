import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

export default function Answer({ text }: { text: string }) {
  const [copied, setCopied] = useState<'' | 'Copied' | 'Couldn’t copy'>('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text) // the clipboard is undefined on plain http from another machine
      setCopied('Copied')
    } catch {
      setCopied('Couldn’t copy')
    }
    setTimeout(() => setCopied(''), 2000)
  }
  return (
    <section className="mt-11">
      <div className="mb-3 flex max-w-[calc(70ch*1.0625)] items-center justify-between gap-4">
        <h2>Answer</h2>
        <button type="button" className="btn" data-tip="Copy the whole answer as Markdown" onClick={copy}><span aria-live="polite">{copied || 'Copy answer'}</span></button>
      </div>
      <div className="answer">
        {/* The answer sits under this page's own headings, so its headings start one level lower. */}
        <Markdown remarkPlugins={[remarkGfm]} components={{ h1: 'h3', h2: 'h3', h3: 'h4', h4: 'h5', pre: ({ children }) => <pre tabIndex={0}>{children}</pre>, table: ({ children }) => <div className="scroll" tabIndex={0}><table>{children}</table></div> }}>{text}</Markdown>
      </div>
    </section>
  )
}
