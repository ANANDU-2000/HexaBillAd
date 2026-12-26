/**
 * Segmented control for the one filter people use most on a list (usually status).
 * options: [{ value, label, count? }]. Scrolls sideways on narrow screens instead of wrapping.
 */
export default function Segmented({ options = [], value, onChange, label, className = '' }) {
  return (
    <div className={`-mx-1 min-w-0 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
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
