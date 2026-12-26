import { ChevronDown } from 'lucide-react'

/**
 * Compact chip-style select for secondary filters. It sizes to its content (never collapses to an
 * empty box) and turns blue when a value other than the "all" option is picked.
 * options: [{ value, label }]; the first option is the "all" choice (value ''). `idleValue` names a
 * default that should not look like an active filter (e.g. a default sort).
 */
export default function FilterSelect({ value, onChange, options = [], label, idleValue = '', className = '' }) {
  const active = value !== idleValue && value !== '' && value != null
  const current = options.find((o) => o.value === value) || options[0]
  return (
    <label className={`relative inline-flex shrink-0 items-center ${className}`}>
      <span className="sr-only">{label}</span>
      {/* The visible chip; the native select sits on top of it, invisible, so the menu and keyboard stay native. */}
      <span
        aria-hidden
        className={`pointer-events-none inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[14px] font-medium max-xl:min-h-[40px] ${
          active ? 'bg-primary-600/10 text-primary-700' : 'bg-[rgba(118,118,128,0.12)] text-neutral-800'
        }`}
      >
        {current?.label}
        <ChevronDown className="h-3.5 w-3.5 opacity-70" />
      </span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
      >
        {options.map((o) => <option key={o.value || 'all'} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}
