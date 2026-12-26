/** Chip button for a filter that opens more controls (e.g. a date range). `active` marks a set filter. */
export default function FilterChip({ active = false, children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[14px] font-medium transition-colors max-xl:min-h-[40px] ${
        active ? 'bg-primary-600/10 text-primary-700' : 'bg-[rgba(118,118,128,0.12)] text-neutral-800 hover:bg-[rgba(118,118,128,0.18)]'
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}
