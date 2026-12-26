import { TableSkeleton } from './TableSkeleton'
import ErrorState from './ErrorState'
import EmptyState from './EmptyState'
import ListSkeleton from '../mobile/ListSkeleton'
import { listViewState, showStaleError } from '../../utils/listState'

/**
 * UI-STATES: one loading/error/empty contract for list pages, composed from existing parts only.
 *  - first load  -> TableSkeleton (desktop) / ListSkeleton (phone)
 *  - failed load -> ErrorState with Retry (never the empty state)
 *  - empty       -> EmptyState (or `empty` node)
 *  - refreshing  -> rows stay, faded and aria-busy (no blanking)
 *  - failed refresh with rows -> rows stay, compact error + Retry above them
 *
 * Props: loading, error, hasLoaded, count, onRetry, errorTitle, errorMessage,
 *        empty (node) | emptyProps (EmptyState props), skeletonRows, children.
 */
export default function ListState ({
  loading = false,
  error = null,
  hasLoaded = false,
  count = 0,
  onRetry,
  errorTitle = 'This list could not be loaded',
  errorMessage = 'Check your connection and try again. Nothing was changed.',
  empty = null,
  emptyProps = null,
  skeletonRows = 6,
  className = '',
  children,
}) {
  const view = listViewState({ loading, error, hasLoaded, count })

  if (view === 'initial') {
    return (
      <div className={className} data-list-state="initial">
        <TableSkeleton rows={skeletonRows} className="hidden md:block" />
        <ListSkeleton count={Math.min(skeletonRows, 5)} className="md:hidden" />
      </div>
    )
  }
  if (view === 'error') {
    return (
      <div className={className} data-list-state="error">
        <ErrorState title={errorTitle} message={errorMessage} onAction={onRetry} />
      </div>
    )
  }
  if (view === 'empty') {
    return (
      <div className={className} data-list-state="empty">
        {empty || (emptyProps ? <EmptyState {...emptyProps} /> : <EmptyState title="Nothing here yet" />)}
      </div>
    )
  }
  return (
    <div className={className} data-list-state={view}>
      {showStaleError({ error, hasLoaded, count }) && (
        <div role="alert" className="mb-2 flex flex-wrap items-center gap-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-sm text-error-fg">
          <span>Could not refresh. Showing the last loaded list.</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="min-h-touch rounded-md border border-error-border bg-white px-3 text-sm font-medium text-error-fg hover:bg-error-bg">
              Try again
            </button>
          )}
        </div>
      )}
      <div aria-busy={view === 'refreshing' || undefined} className={`flex min-h-0 flex-col transition-opacity duration-ui ${view === 'refreshing' ? 'opacity-70' : 'opacity-100'}`}>
        {children}
      </div>
    </div>
  )
}
