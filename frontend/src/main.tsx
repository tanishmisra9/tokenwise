import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { domAnimation, LazyMotion } from 'framer-motion'
import { createBrowserRouter, Link } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { Shell } from './components/Shell'
import './index.css'
import { Changelog } from './pages/Changelog'
import { Home } from './pages/Home'
import { Ledger } from './pages/Ledger'
import { Message } from './pages/Message'
import { RunPage } from './pages/RunPage'

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/runs/:id', element: <RunPage /> },
      { path: '/ledger', element: <Ledger /> },
      { path: '/changelog', element: <Changelog /> },
      { path: '*', element: <Message title="There’s no page here" text="The address may be mistyped." action={<Link className="btn" to="/" data-tip="Go to the start page">Go home</Link>} /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LazyMotion features={domAnimation} strict><RouterProvider router={router} /></LazyMotion>
  </StrictMode>,
)
