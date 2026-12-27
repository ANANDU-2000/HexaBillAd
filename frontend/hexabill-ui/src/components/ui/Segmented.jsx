import { useEffect, useRef } from 'react'

/**
 * Segmented control for the one filter people use most on a list (usually status).
 * options: [{ value, label, count? }]. Scrolls sideways on narrow screens instead of wrapping,
 * and keeps the chosen option in view.
 */
export default function Segmented({ options = [], value, onChange, label, className = '', variant = 'segmented' }) {
  const scrollRef = useRef(null)
  const layoutKey = options.map((o) => `${o.value}:${o.count ?? ''}`).join('|')
  useEffect(() => {
    const box = scrollRef.current
    const active = box?.querySelector('[aria-pressed="true"]')
    if (!box || !active) return
    const left = active.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft
    const right = left + active.offsetWidth
    if (left < box.scrollLeft) box.scrollLeft = Math.max(0, left - 8)
    else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth + 8
  }, [value, layoutKey])
  if (variant === 'tabs') {
    // List views (All, Unpaid, Overdue...) shown as underline tabs on top of the list they switch.
    return (
      <div ref={scrollRef} className={`min-w-0 overflow-x-auto border-b border-neutral-200 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
        <div role="group" aria-label={label} className="inline-flex shrink-0 gap-1">
          {options.map((o) => {
            const active = o.value === value
            return (
              <button
                key={o.value || 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(o.value)}
                className={`relative -mb-px inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[14px] font-medium transition-colors ${
                  active ? 'border-primary-600 text-primary-700' : 'border-transparent text-neutral-600 hover:text-text-primary'
                }`}
              >
                {o.label}
                {o.count != null && <span className={`rounded-full px-1.5 text-[12px] tabular-nums ${active ? 'bg-primary-50 text-primary-700' : 'bg-neutral-100 text-neutral-500'}`}>{o.count}</span>}
              </button>
            )
          })}
        </div>
      </div>
    )
  }
  return (
    <div ref={scrollRef} className={`-mx-1 min-w-0 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
      <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-[10px] bg-[rgba(118,118,128,0.12)] p-0.5">
        {options.map((o) => {
          const active = o.value === value
          return (
            <button
              key={o.value || 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(o.value)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-[14px] font-medium transition-colors max-xl:min-h-[40px] ${
                active ? 'bg-white text-text-primary shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_0.5px_rgba(0,0,0,0.04)]' : 'text-neutral-600 hover:text-text-primary'
              }`}
            >
              {o.label}
              {o.count != null && <span className="tabular-nums text-neutral-500">{o.count}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
