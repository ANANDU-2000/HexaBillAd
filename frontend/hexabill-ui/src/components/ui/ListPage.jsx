/**
 * Layout for list pages so every list has the same header, toolbar and spacing.
 *
 * <ListPage title="Payments" count="39 payments" actions={...} toolbar={...}>{table}</ListPage>
 * - title: large title on tablet and desktop; on phones the top bar already shows it, so it is
 *   visually hidden there and the count line leads.
 * - actions: at most one primary button plus one secondary; on phones they share the row.
 * - toolbar: search and filters (see ListToolbar).
 * - fill: let the list stretch to the page height (table scrolls inside).
 */
export function ListPage({ title, count, actions, toolbar, notices, children, fill = false, className = '' }) {
  return (
    <div className={`flex min-w-0 flex-col gap-3 md:gap-4 ${fill ? 'min-h-0 flex-1' : ''} ${className}`}>
      {notices}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 md:items-end" data-page-header>
        <div className="min-w-0">
          <h1 data-keep-size className="sr-only md:not-sr-only md:text-[30px] md:font-bold md:leading-[36px] md:tracking-[-0.025em] xl:text-[34px] xl:leading-[41px] md:text-text-primary">{title}</h1>
          {count != null && <p className="text-[14px] tabular-nums text-neutral-500 md:mt-0.5 md:text-[15px]" aria-live="polite">{count}</p>}
        </div>
        {actions && <div className="flex items-center gap-2 max-md:[&>*]:!min-h-[40px] max-md:[&>*]:!px-4">{actions}</div>}
      </div>
      {toolbar && <div className="shrink-0">{toolbar}</div>}
      {children}
    </div>
  )
}

/**
 * Search plus filters in one row on desktop; on phones the search takes the full width and the
 * filters scroll sideways under it. `end` holds quiet actions such as Refresh.
 */
export function ListToolbar({ tabs, search, filters, end, below }) {
  return (
    <div className="flex flex-col gap-2">
      {tabs}
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        {search && <div className="min-w-0 md:w-[18rem] lg:w-[22rem] xl:w-[26rem]">{search}</div>}
        {(filters || end) && (
          <div className="-mx-1 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
