import { useEffect, useRef } from 'react'

/**
 * Segmented control for the one filter people use most on a list (usually status).
 * options: [{ value, label, count? }]. When the options are too wide for a phone, phones get a
 * menu button (native picker) instead of a strip that scrolls sideways; wider screens keep the strip.
 */
const estimateWidth = (options) => options.reduce((w, o) => w + String(o.label ?? '').length * 8 + (o.count != null ? 26 : 0) + 26, 8)

export function PhonePicker({ options, value, onChange, label, tabs }) {
  return (
    <div className={`sm:hidden ${tabs ? 'border-b border-neutral-200 pb-2' : ''}`}>
      <label className="relative inline-flex max-w-full items-center">
        <span className="sr-only">{label}</span>
        <select
          value={value ?? ''}
          onChange={(e) => onChange(options.find((o) => String(o.value ?? '') === e.target.value)?.value ?? e.target.value)}
          className="min-h-[40px] max-w-full appearance-none truncate rounded-full border-0 bg-[rgba(118,118,128,0.12)] py-0 pl-4 pr-9 text-[15px] font-medium text-text-primary"
        >
          {options.map((o) => (
            <option key={o.value || 'all'} value={o.value ?? ''}>{o.label}{o.count != null ? ` (${o.count})` : ''}</option>
          ))}
        </select>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="pointer-events-none absolute right-3 h-4 w-4 text-neutral-500"><path fill="currentColor" d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4Z" /></svg>
      </label>
    </div>
  )
}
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
  const phonePicker = estimateWidth(options) > 330
  const strip = phonePicker ? 'max-sm:hidden' : ''
  if (variant === 'tabs') {
    // List views (All, Unpaid, Overdue...) shown as underline tabs on top of the list they switch.
    return (
      <>
      {phonePicker && <PhonePicker options={options} value={value} onChange={onChange} label={label} tabs />}
      <div ref={scrollRef} className={`min-w-0 overflow-x-auto border-b border-neutral-200 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${strip} ${className}`}>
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
      </>
    )
  }
  return (
    <>
    {phonePicker && <PhonePicker options={options} value={value} onChange={onChange} label={label} />}
    <div ref={scrollRef} className={`-mx-1 min-w-0 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${strip} ${className}`}>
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
    </>
  )
}
