import { useState, isValidElement, cloneElement } from 'react'
import { useStickyHeight } from '../../hooks/useStickyTable'
import Segmented from './Segmented'
import { SlidersHorizontal } from 'lucide-react'
/**
 * Layout for list pages so every list has the same header, toolbar and spacing.
 *
 * <ListPage title="Payments" count="39 payments" actions={...} toolbar={...}>{table}</ListPage>
 * - title: large title on tablet and desktop; on phones the top bar already shows it, so it is
 *   visually hidden there and the count line leads.
 * - actions: at most one primary button plus one secondary; on phones they share the row.
 * - toolbar: search and filters (see ListToolbar).
 * - fill: let the list stretch to at least the page height.
 * The page scrolls as a whole; the toolbar stays under the top bar.
 */
export function ListPage({ title, count, actions, toolbar, notices, children, fill = false, className = '' }) {
  const [toolbarRef, toolbarHeight] = useStickyHeight()
  return (
    <div className={`flex min-w-0 flex-col gap-3 ${fill ? 'min-h-0 flex-1' : ''} ${className}`}>
      {notices}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 md:items-end" data-page-header>
        <div className="min-w-0">
          <h1 data-keep-size className="sr-only md:not-sr-only md:text-[28px] md:font-bold md:leading-[34px] md:tracking-[-0.022em] md:text-text-primary">{title}</h1>
          {count != null && <p className="text-[14px] tabular-nums text-neutral-500 md:mt-0.5 md:text-[15px]" aria-live="polite">{count}</p>}
        </div>
        {actions && <div className="flex items-center gap-2 max-md:[&>*]:!min-h-[40px] max-md:[&>*]:!px-4">{actions}</div>}
      </div>
      {/* The list card: view tabs, then search and filters, then the rows, read as one unit. */}
      {toolbar ? (
        <section className="flex min-w-0 flex-col rounded-2xl bg-white shadow-card" style={{ '--hb-toolbar-h': `${toolbarHeight}px` }}>
          <div ref={toolbarRef} className="hb-stick shrink-0 rounded-t-2xl px-3 pb-3 sm:px-4">{toolbar}</div>
          <div className="flex min-w-0 flex-col">{children}</div>
        </section>
      ) : children}
    </div>
  )
}

/**
 * Search plus filters in one row on desktop. On phones the search takes the full width and the
 * filters fold behind a Filters button beside it (progressive disclosure), so the list starts
 * higher on the screen. `end` holds quiet actions such as Refresh.
 */
export function ListToolbar({ tabs, search, chips, filters, end, below }) {
  const [open, setOpen] = useState(false)
  const foldable = Boolean(search && filters)
  // A Segmented that switches the list's view (status, list type) becomes underline tabs on the card.
  // A period or date choice is a filter, so it keeps the segmented look.
  const isView = isValidElement(tabs) && tabs.type === Segmented && !tabs.props.variant && !/period|range|date/i.test(tabs.props.label || '')
  const viewTabs = isView ? cloneElement(tabs, { variant: 'tabs' }) : tabs
  return (
    <div className={`flex flex-col gap-3 ${isView ? '' : 'pt-3'}`}>
      {viewTabs}
      <div className="flex flex-col gap-2 md:flex-row md:items-start">
        {search && (
          <div className="flex min-w-0 items-center gap-2 md:w-[17rem] lg:w-[19rem] xl:w-[22rem] 2xl:w-[26rem]">
            <div className="min-w-0 flex-1">{search}</div>
            {foldable && (
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-label={open ? 'Hide filters' : 'Show filters'}
                className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] md:hidden ${open ? 'bg-primary-50 text-primary-700' : 'bg-[rgb(118_118_128/0.12)] text-neutral-700'}`}
              >
                <SlidersHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {/* Quick chips stay on screen on phones too, outside the fold. */}
        {chips}
        {(filters || end) && (
          <div className={`${foldable && !open ? 'max-md:hidden' : ''} -mx-1 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:min-h-11 md:flex-wrap md:content-center md:overflow-visible xl:min-h-10`}>
            {filters}
            {end && <div className="ms-auto flex shrink-0 items-center gap-1">{end}</div>}
          </div>
        )}
      </div>
      {below}
    </div>
  )
}

export default ListPage
