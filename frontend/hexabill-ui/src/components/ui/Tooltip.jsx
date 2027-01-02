/**
 * One hover label for the whole app, mounted once. It shows for anything with `data-tip`, and for every
 * button or link that is only an icon and has a title or aria-label. Mouse and keyboard show it at once;
 * on a touch screen press and hold shows it (a normal tap still does the button's job).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { placeTip } from '../../utils/placeTip'

const HOLD_MS = 450

function labelFor (node) {
  const el = node?.closest?.('[data-tip], button, a[href], [role="button"]')
  if (!el) return null
  if (el.dataset.tip) return { el, text: el.dataset.tip }
  // Buttons with visible words explain themselves; only bare icons need a label.
  // Text kept only for screen readers is not something the person can see.
  let words = el.innerText || ''
  el.querySelectorAll('.sr-only').forEach((hidden) => { words = words.replace(hidden.textContent, '') })
  if (words.trim()) return null
  const text = el.getAttribute('title') || el.dataset.tipTitle || el.getAttribute('aria-label')
  return text ? { el, text } : null
}

export default function TooltipLayer () {
  const [tip, setTip] = useState(null)
  const [pos, setPos] = useState(null)
  const ref = useRef(null)

  useEffect(() => {
    let current = null
    let hold = null
    let held = false

    const release = () => {
      clearTimeout(hold)
      // Give the browser's own title back, so nothing else that reads it changes.
      if (current?.dataset.tipTitle) {
        current.setAttribute('title', current.dataset.tipTitle)
        delete current.dataset.tipTitle
      }
      current = null
      setTip(null)
      setPos(null)
    }
    const show = ({ el, text }) => {
      if (el === current) return
      release()
      current = el
      if (el.getAttribute('title')) {
        el.dataset.tipTitle = el.getAttribute('title')
        el.removeAttribute('title') // or the browser draws a second label over ours
      }
      setTip({ el, text })
    }
    const over = (event) => {
      if (event.pointerType === 'touch') return
      const found = labelFor(event.target)
      if (found) show(found)
      else release()
    }
    const out = (event) => {
      if (event.pointerType !== 'touch' && current && !current.contains(event.relatedTarget)) release()
    }
    const down = (event) => {
      held = false
      release()
      if (event.pointerType !== 'touch') return
      const found = labelFor(event.target)
      if (found) hold = setTimeout(() => { held = true; show(found) }, HOLD_MS)
    }
    const up = (event) => {
      clearTimeout(hold)
      if (event.pointerType === 'touch' && held) setTimeout(release, 1200)
    }
    // A press and hold only asks what the button is; it must not also press it.
    const click = (event) => {
      if (!held) return
      held = false
      event.preventDefault()
      event.stopPropagation()
    }
    const focus = (event) => {
      if (!event.target.matches?.(':focus-visible')) return
      const found = labelFor(event.target)
      if (found) show(found)
    }
    const key = (event) => { if (event.key === 'Escape') release() }
    // Scrolling the menu moves the button: follow it while it is still the one pointed at, else close.
    const scroll = () => {
      if (!current) return
      if (current.matches(':hover, :focus-visible')) setTip((shown) => shown && { ...shown })
      else release()
    }

    const listeners = [
      ['pointerover', over], ['pointerout', out], ['pointerdown', down], ['pointerup', up], ['pointercancel', release],
      ['click', click], ['focusin', focus], ['focusout', release], ['keydown', key], ['scroll', scroll]
    ]
    listeners.forEach(([name, fn]) => document.addEventListener(name, fn, true))
    return () => {
      release()
      listeners.forEach(([name, fn]) => document.removeEventListener(name, fn, true))
    }
  }, [])

  useLayoutEffect(() => {
    if (!tip || !ref.current) return
    if (!tip.el.isConnected) { setTip(null); return }
    const menu = tip.el.closest('[data-side-nav]')
    const box = ref.current.getBoundingClientRect()
    setPos(placeTip({
      target: tip.el.getBoundingClientRect(),
      tip: { width: box.width, height: box.height },
      viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
      side: menu ? 'right' : undefined,
      clear: menu ? menu.getBoundingClientRect().right : 0
    }))
  }, [tip])

  if (!tip) return null
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="no-print pointer-events-none fixed z-[10000] w-max max-w-[16rem] rounded-md bg-[#2c2c2e] px-2 py-1 text-xs font-medium leading-snug text-white shadow-md ring-1 ring-white/10"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      {tip.text}
    </div>,
    document.body
  )
}
