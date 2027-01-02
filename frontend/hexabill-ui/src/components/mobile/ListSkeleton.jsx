/**
 * ListSkeleton — mobile list loading placeholder: a column of card-shaped
 * pulse blocks, matching the standard mobile card look. Use instead of full-screen
 * spinners while a data list is loading.
 */
const ListSkeleton = ({ count = 5, className = '' }) => (
  <div className={`space-y-2.5 ${className}`} role="status" aria-label="Loading">
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={i}
        className="rounded-lg border border-neutral-200 bg-white p-3.5"
        aria-hidden="true"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1 min-w-0 space-y-2">
            <div className="h-4 skeleton w-2/3" />
            <div className="h-3 skeleton w-1/3" />
          </div>
          <div className="h-6 skeleton w-16" />
        </div>
        <div className="grid grid-cols-2 gap-3 mt-3">
          <div className="h-3 skeleton w-full" />
          <div className="h-3 skeleton w-full" />
          <div className="h-3 skeleton w-full" />
          <div className="h-3 skeleton w-full" />
        </div>
      </div>
    ))}
    <span className="sr-only">Loading…</span>
  </div>
)

export default ListSkeleton