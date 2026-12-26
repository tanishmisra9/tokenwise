import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { currentRun } from '../lib/useRun'
import { Tips } from './Tips'

function ThemeButton() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme)
  const dark = theme === 'dark'
  const label = dark ? 'Switch to the light colours' : 'Switch to the dark colours'
  const flip = () => {
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('tokenwise-theme', next)
    setTheme(next)
  }
  return (
    <button className="-mr-2.5 grid size-11 cursor-pointer place-items-center hover:bg-sel" aria-label={label} data-tip={label} onClick={flip}>
      <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        {dark ? (
          <><circle cx="11" cy="11" r="4.5" /><path d="M11 1v3m0 14v3M1 11h3m14 0h3M4 4l2 2m10 10l2 2M4 18l2-2M16 6l2-2" /></>
        ) : (
          <path d="M18 13A8 8 0 1 1 9 4a6.5 6.5 0 0 0 9 9z" />
        )}
      </svg>
    </button>
  )
}

export function Shell() {
  const { pathname } = useLocation()
  const first = useRef(true)
  // After a page change, move focus to the content. Not to the heading: pages swap theirs once data arrives, which drops the focus.
  useEffect(() => {
    if (first.current) first.current = false
    else if (!location.hash) document.getElementById('main')?.focus({ preventScroll: true })
  }, [pathname])
  const running = currentRun.get()

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="btn btn-main fixed top-2 left-2 z-40 -translate-y-20 focus:translate-y-0">Skip to the content</a>
      <header className="border-b-[1.5px] border-ink">
        <div className="wrap flex flex-wrap items-center gap-x-7 max-sm:gap-x-4">
          <Link to="/" className="mr-auto pt-1 text-[23px] font-extrabold max-sm:w-full max-sm:pt-3">Tokenwise</Link>
          <nav aria-label="Main" className="flex gap-7 max-sm:mr-auto max-sm:gap-5">
            <NavLink to="/" end className="nav">How it works</NavLink>
            {running && <NavLink to={`/runs/${running}`} className="nav">Current run</NavLink>}
            <NavLink to="/ledger" className="nav">Ledger</NavLink>
          </nav>
          <ThemeButton />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="wrap w-full flex-1 pt-8 pb-20 outline-none max-sm:pt-6"><Outlet /></main>
      <footer className="border-t border-rule">
        <div className="wrap flex flex-wrap items-center justify-between gap-x-8 gap-y-1 py-4 text-soft">
          <p>A proof of concept. Run it yourself with your own API keys.</p>
          <p className="flex gap-6">
            <a className="link inline-flex min-h-8 items-center" href="https://github.com/tanishmisra9/tokenwise">Source code</a>
            <Link className="link inline-flex min-h-8 items-center" to="/changelog">Version {__APP_VERSION__}</Link>
          </p>
        </div>
      </footer>
      <Tips />
      <ScrollRestoration />
    </div>
  )
}
