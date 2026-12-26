import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const DELAY = 500
const WARM = 400

/** The one tooltip bubble. Any element with `data-tip` gets it on hover (after a short wait) and on keyboard focus. */
export function Tips() {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const bubble = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer = 0
    let hiddenAt = -Infinity
    let shown: HTMLElement | null = null
    const find = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null)
    const show = (el: HTMLElement | null) => {
      clearTimeout(timer)
      if (shown && !el) hiddenAt = performance.now()
      shown?.removeAttribute('aria-describedby')
      el?.setAttribute('aria-describedby', 'tip')
      shown = el
      setTarget(el)
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      const el = find(e)
      if (el === shown) return
      clearTimeout(timer)
      if (!el) return show(null)
      if (shown || performance.now() - hiddenAt < WARM) show(el)
      else timer = window.setTimeout(() => show(el), DELAY)
    }
    const focus = (e: FocusEvent) => {
      const el = find(e)
      if (el?.matches(':focus-visible')) show(el)
    }
    const hide = () => show(null)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && hide()
    document.addEventListener('pointerover', over)
    document.documentElement.addEventListener('pointerleave', hide)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', hide)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerover', over)
      document.documentElement.removeEventListener('pointerleave', hide)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', hide, { capture: true })
    }
  }, [])

  // Runs after every render, so a toggle's bubble follows its new wording. A removed target hides it.
  useLayoutEffect(() => {
    const el = bubble.current
    if (!el || !target) return
    if (!target.isConnected) return setTarget(null)
    const place = () => {
      el.textContent = target.dataset.tip ?? ''
      const t = target.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      const above = t.top - b.height - 12
      el.style.left = `${Math.max(8, Math.min(window.innerWidth - b.width - 8, t.left + t.width / 2 - b.width / 2))}px`
      el.style.top = `${above < 4 ? t.bottom + 12 : above}px`
    }
    place()
    const watch = new MutationObserver(place)
    watch.observe(target, { attributes: true, attributeFilter: ['data-tip'] })
    return () => watch.disconnect()
  }, [target])

  return target && <div ref={bubble} id="tip" role="tooltip" className="tip" />
}
