import { Search, X } from 'lucide-react'

/**
 * One search box for list pages: grey fill, icon, clear button. Width is set by the parent
 * (ListToolbar gives it the flexible slot). Pass the same value/onChange you would give an input.
 */
export default function SearchField({ value, onChange, placeholder = 'Search', label, maxLength = 120, className = '', inputProps = {} }) {
  return (
    <div className={`relative min-w-0 ${className}`} data-search-field>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden />
      <input
        type="search"
        aria-label={label || placeholder}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`h-10 w-full rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] pl-9 ${value ? 'pr-9' : 'pr-3'} text-[15px] text-text-primary placeholder:text-neutral-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/60 max-xl:h-11 [&::-webkit-search-cancel-button]:hidden`}
        {...inputProps}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-neutral-500 hover:text-neutral-800"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  )
}
