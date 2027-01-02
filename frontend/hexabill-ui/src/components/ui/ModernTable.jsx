import { useState, useEffect, useRef, isValidElement, cloneElement } from 'react'
import { useFitsWidth } from '../../hooks/useStickyTable'
import { moneyText } from './Money'

const MONEYISH = /AED/
import { ChevronDown, ChevronUp, ChevronsUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import EmptyState from './EmptyState'
import { TableSkeleton } from './TableSkeleton'

/**
 * Data table for operational screens (tablet-first).
 *
 * columns: [{
 *   key, label, render?(row), align?: 'right', sortable?, mobile?: 'title' | 'subtitle' | 'hidden',
 *   hideBelow?: 'sm' | 'md' | 'lg' | 'xl' | '2xl'   hide this column under that breakpoint (low-priority columns on small tablets),
 *   sticky?: 'start'                        keep this column visible while the table scrolls sideways,
 *   width?: string                          e.g. '9rem'
 *   desktop?: false                         phone-list only (e.g. a combined subtitle line)
 * }]
 *
 * Sorting: uncontrolled by default (sorts the rows given). For server-paged lists pass
 * `sort={{ key, direction: 'asc' | 'desc' }}` and `onSortChange(key, direction)`; the table then only shows
 * the indicator and reports the click, the screen re-fetches.
 *
 * Layout: `stickyHeader` + `maxHeight` give the table its own vertical scroll so the header stays visible.
 * `fill`: stretch to the height of a flex parent (page with a fixed-height list area); the rows scroll inside, header and pagination stay put.
 * `density`: 'compact' (default, ~40 px rows) | 'comfortable' (~48 px). `footer` is a node rendered as a sticky totals row.
 * `mobileCards` (opt-in): below md each row renders as a plain list row inside the same surface.
 *   Column roles for that row: mobile 'title' (left, bold), 'subtitle' and 'meta' (one grey line under
 *   the title, joined with a dot), the first right-aligned column or 'trailing' (right, bold),
 *   'trailingSub' (right, under the amount, e.g. a status), 'leading' (before the title, e.g. a
 *   checkbox), 'hidden'. Columns with no role are shown
 *   as "Label value" pairs (older pages). `mobileActions(row)` renders a compact control at the row's
 *   end (e.g. a RowMenu); without it `actions(row)` sits under the row. `mobileFooter(row)` adds buttons
 *   under a row that also has `mobileActions`.
 * Pagination: `currentPage`, `totalPages`, `onPageChange`, plus optional `totalCount`, `pageSize`,
 * `pageSizeOptions`, `onPageSizeChange` for the "Showing 1-25 of 5,330" bar.
 */
const HIDE_BELOW = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
  xl: 'hidden xl:table-cell',
  '2xl': 'hidden 2xl:table-cell'
}

const pageWindow = (current, total) => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages = new Set([1, total, current - 1, current, current + 1])
  const list = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b)
  const out = []
  list.forEach((p, i) => {
    if (i > 0 && p - list[i - 1] > 1) out.push(`gap-${p}`)
    out.push(p)
  })
  return out
}

// Natural order: "Customer 2" before "Customer 10"; case and accents ignored.
const compare = (a, b) => {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

// A row that has just been added is tinted once, so people can see where it landed.
const useNewRows = (keys) => {
  const seen = useRef(null)
  const [fresh, setFresh] = useState(() => new Set())
  const signature = keys ? keys.join('|') : null
  useEffect(() => {
    if (!keys) return // still loading: keep what was there before
    const before = seen.current
    seen.current = new Set(keys)
    if (!before?.size) return
    const added = keys.filter((key) => !before.has(key))
    // One or two new rows among mostly the same ones is a save; a search or a page change is not.
    if (added.length > 0 && added.length <= 2 && keys.length - added.length >= Math.max(1, before.size - 2)) setFresh(new Set(added))
  }, [signature]) // eslint-disable-line react-hooks/exhaustive-deps
  return fresh
}

const ModernTable = ({
  highlightNew = true,
  data = [],
  columns = [],
  loading = false,
  busy = false,
  onRowClick,
  actions = null,
  actionsLabel = 'Actions',
  rowKey = 'id',
  rowClassName,
  mobileCards = false,
  emptyTitle = 'No records found',
  emptyDescription,
  emptyAction,
  pagination = null, // { currentPage, totalPages, onPageChange, totalCount }
  currentPage: propCurrentPage,
  totalPages: propTotalPages,
  onPageChange: propOnPageChange,
  totalCount: propTotalCount,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
  sort,
  onSortChange,
  stickyHeader = false,
  maxHeight,
  fill = false,
  header = null,
  density = 'compact',
  footer = null,
  caption,
  mobileActions = null,
  mobileFooter = null,
}) => {
  const [wrapRef, fits] = useFitsWidth()
  const currentPage = propCurrentPage || pagination?.currentPage || 1
  const totalPages = propTotalPages || pagination?.totalPages || 1
  const onPageChange = propOnPageChange || pagination?.onPageChange
  const totalCount = propTotalCount ?? pagination?.totalCount
  const [localSort, setLocalSort] = useState({ key: null, direction: 'asc' })
  const controlled = sort !== undefined
  const activeSort = controlled ? (sort || { key: null, direction: 'asc' }) : localSort

  const handleSort = (key) => {
    const direction = activeSort.key === key && activeSort.direction === 'asc' ? 'desc' : 'asc'
    if (controlled) onSortChange?.(key, direction)
    else setLocalSort({ key, direction })
  }

  const sortedData = !controlled && localSort.key
    ? [...data].sort((a, b) => (localSort.direction === 'asc' ? 1 : -1) * compare(a[localSort.key], b[localSort.key]))
    : data

  const keyOf = (row, index) => (typeof rowKey === 'function' ? rowKey(row) : row[rowKey]) ?? index
  const newRows = useNewRows(loading || !highlightNew ? null : data.map((row) => (typeof rowKey === 'function' ? rowKey(row) : row[rowKey])).filter((key) => key != null))
  // Currency text in a cell ("88.46 AED") gets the shared figure style: small grey AED, tabular digits.
  const cell = (column, row) => {
    const v = column.render ? column.render(row) : row[column.key]
    if (typeof v === 'string') return moneyText(v)
    if (isValidElement(v) && typeof v.props?.children === 'string' && MONEYISH.test(v.props.children)) return cloneElement(v, undefined, moneyText(v.props.children))
    return v
  }

  if (loading) return <TableSkeleton rows={8} />

  const empty = (
    <EmptyState title={emptyTitle} description={emptyDescription} primaryAction={emptyAction} className="py-12" />
  )

  const titleCol = columns.find((c) => c.mobile === 'title') || columns[0]
  const subtitleCol = columns.find((c) => c.mobile === 'subtitle')
  const metaCols = columns.filter((c) => c.mobile === 'meta')
  const amountCol = columns.find((c) => c.mobile === 'trailing')
    || columns.find((c) => c.align === 'right' && c !== titleCol && !c.mobile)
  const trailingSubCol = columns.find((c) => c.mobile === 'trailingSub')
  const leadingCol = columns.find((c) => c.mobile === 'leading')
  const detailCols = columns.filter(
    (c) => c !== titleCol && c !== subtitleCol && c !== amountCol && !c.mobile
  )

  const tableColumns = columns.filter((c) => c.desktop !== false)
  const cellPad = density === 'comfortable' ? 'px-4 py-3' : 'px-4 py-2.5'
  const showFooterBar = (onPageChange && totalPages > 1) || (totalCount != null && totalCount > 0)
  const firstShown = totalCount ? (currentPage - 1) * (pageSize || sortedData.length || 1) + 1 : 0
  const lastShown = totalCount ? Math.min(totalCount, firstShown + sortedData.length - 1) : 0
  const scrollStyle = maxHeight ? { maxHeight } : undefined
  const colClass = (column, extra = '') =>
    `${column.hideBelow ? HIDE_BELOW[column.hideBelow] : ''} ${column.sticky === 'start' ? 'sticky left-0 z-10 bg-white' : ''} first:ps-5 last:pe-5 ${extra}`

  return (
    <div className={`overflow-clip rounded-2xl bg-white shadow-card ${fill ? 'flex min-h-0 flex-col' : ''} ${busy ? 'opacity-70 transition-opacity' : ''}`} aria-busy={busy || undefined}>
      {header && <div className="shrink-0 border-b border-black/[0.06] px-3 sm:px-4">{header}</div>}
      {mobileCards && (
        <ul className={`md:hidden ${fill ? 'min-h-0 flex-1 overflow-auto' : ''}`}>
          {sortedData.length === 0 ? (
            <li>{empty}</li>
          ) : (
            sortedData.map((row, index) => {
              const Body = onRowClick ? 'button' : 'div'
              const meta = [subtitleCol, ...metaCols].filter(Boolean).map((c) => ({ key: c.key, node: cell(c, row) }))
                .filter((m) => m.node !== null && m.node !== undefined && m.node !== '' && m.node !== false)
              return (
                <li key={keyOf(row, index)} className={`${newRows.has(keyOf(row, index)) ? 'hb-row-new ' : ''}relative ps-4 after:absolute after:bottom-0 after:end-0 after:start-4 after:h-px after:bg-black/[0.06] last:after:hidden`}>
                  <div className="flex items-center gap-2 py-3 pe-2">
                    {leadingCol && <div className="-ms-1 flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>{cell(leadingCol, row)}</div>}
                    <Body
                      type={onRowClick ? 'button' : undefined}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={`flex min-w-0 flex-1 items-center justify-between gap-3 text-start ${onRowClick ? 'active:opacity-70' : ''} ${mobileActions ? '' : 'pe-2'}`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[15px] font-semibold leading-5 text-text-primary">{cell(titleCol, row)}</div>
                        {meta.length > 0 && (
                          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-[13px] leading-[18px] text-neutral-500">
                            {meta.map((m, i) => (
                              <span key={m.key} className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                                {i > 0 && <span aria-hidden className="text-neutral-500">·</span>}
                                <span className="overflow-hidden text-ellipsis whitespace-nowrap">{m.node}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {(amountCol || trailingSubCol) && (
                        <div className="shrink-0 text-end">
                          {amountCol && <div className="text-[15px] font-semibold leading-5 tabular-nums text-text-primary">{cell(amountCol, row)}</div>}
                          {trailingSubCol && <div className="mt-0.5 flex justify-end text-[13px] leading-[18px]">{cell(trailingSubCol, row)}</div>}
                        </div>
                      )}
                    </Body>
                    {mobileActions && <div className="flex shrink-0 items-center">{mobileActions(row)}</div>}
                  </div>
                  {detailCols.length > 0 && (
                    <dl className="-mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 pb-3 pe-4 text-[13px]">
                      {detailCols.map((column) => (
                        <div key={column.key} className="flex min-w-0 items-baseline gap-1">
                          <dt className="text-neutral-500">{column.label}</dt>
                          <dd className={`truncate text-neutral-800 ${column.align === 'right' ? 'tabular-nums' : ''}`}>
                            {cell(column, row)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {mobileFooter && mobileFooter(row)}
                  {actions && !mobileActions && <div className="-mt-1 flex flex-wrap justify-end gap-1.5 pb-3 pe-4 [&_button]:min-h-9 [&_a]:min-h-9">{actions(row)}</div>}
                </li>
              )
            })
          )}
        </ul>
      )}

      {/* relative: keeps absolutely positioned content (e.g. the sr-only Actions label) inside the
          scroll box; without it that label escaped the clip and widened the whole page. */}
      <div ref={wrapRef} className={`${mobileCards ? 'hidden md:block' : ''} relative ${fits && !maxHeight ? '' : 'overflow-auto'} ${fill ? 'min-h-0 flex-1' : ''}`} style={scrollStyle}>
        <table data-hb-table className="min-w-full border-separate border-spacing-0">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr>
              {tableColumns.map((column) => {
                const active = activeSort.key === column.key
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={active ? (activeSort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                    style={column.width ? { width: column.width } : undefined}
                    className={`${colClass(column, stickyHeader ? '!z-20' : '')} ${stickyHeader ? `sticky z-sticky ${fits && !maxHeight ? 'hb-stick-th' : 'top-0'}` : ''} whitespace-nowrap border-b border-black/[0.07] bg-white/70 backdrop-blur-xl px-4 py-2.5 text-[13px] font-medium text-neutral-500 ${column.align === 'right' ? 'text-right' : 'text-left'}`}
                  >
                    {column.sortable ? (
                      <button
                        type="button"
                        onClick={() => handleSort(column.key)}
                        className={`-my-1 inline-flex min-h-[36px] items-center gap-1 rounded px-1 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${active ? 'text-text-primary' : ''} ${column.align === 'right' ? 'flex-row-reverse' : ''}`}
                        title={`Sort by ${column.label}`}
                      >
                        {column.label}
                        {active
                          ? (activeSort.direction === 'asc'
                            ? <ChevronUp className="h-4 w-4" aria-hidden />
                            : <ChevronDown className="h-4 w-4" aria-hidden />)
                          : <ChevronsUpDown className="h-4 w-4 text-slate-500" aria-hidden />}
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                )
              })}
              {actions && (
                <th
                  scope="col"
                  className={`${stickyHeader ? `sticky z-sticky ${fits && !maxHeight ? 'hb-stick-th' : 'top-0'}` : ''} whitespace-nowrap border-b border-black/[0.07] bg-white px-4 py-2.5 pe-5 text-right text-[13px] font-medium text-neutral-500`}
                >
                  <span className={actionsLabel === 'Actions' ? 'sr-only' : ''}>{actionsLabel}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {sortedData.length === 0 ? (
              <tr>
                <td colSpan={tableColumns.length + (actions ? 1 : 0)}>{empty}</td>
              </tr>
            ) : (
              sortedData.map((row, index) => (
                <tr
                  key={keyOf(row, index)}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={`group transition-colors duration-150 hover:bg-black/[0.02] focus-visible:bg-primary-50 focus-visible:outline-none ${onRowClick ? 'cursor-pointer' : ''} ${rowClassName ? rowClassName(row) || '' : ''} ${newRows.has(keyOf(row, index)) ? 'hb-row-new' : ''}`}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row) } : undefined}
                >
                  {tableColumns.map((column) => (
                    <td
                      key={column.key}
                      className={`${colClass(column, column.sticky === 'start' ? 'group-hover:bg-neutral-50' : '')} border-b border-black/[0.05] ${cellPad} text-[14px] text-text-primary group-last:border-b-0 ${column.align === 'right' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}
                    >
                      {cell(column, row)}
                    </td>
                  ))}
                  {actions && (
                    <td className={`whitespace-nowrap border-b border-black/[0.05] px-4 pe-4 ${density === 'comfortable' ? 'py-2' : 'py-1.5'} text-right text-sm group-last:border-b-0`} onClick={(e) => e.stopPropagation()}>
                      {actions(row)}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
          {footer && (
            <tfoot>
              <tr>
                <td colSpan={tableColumns.length + (actions ? 1 : 0)} className="sticky bottom-0 border-t border-black/[0.07] bg-neutral-50 px-5 py-2.5 text-sm font-semibold text-text-primary">
                  {footer}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {showFooterBar && (
        <nav
          className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-black/[0.07] bg-white px-4 py-2 md:px-5"
          aria-label="Pagination"
        >
          <p className="text-sm text-neutral-600" aria-live="polite">
            {totalCount != null ? (
              <>
                <span className="font-medium tabular-nums text-text-primary">{firstShown.toLocaleString()}–{lastShown.toLocaleString()}</span> of{' '}
                <span className="font-medium tabular-nums text-text-primary">{totalCount.toLocaleString()}</span>
              </>
            ) : (
              <>
                Page <span className="font-medium tabular-nums text-text-primary">{currentPage}</span> of{' '}
                <span className="tabular-nums">{totalPages}</span>
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {onPageSizeChange && pageSizeOptions && (
              <label className="hidden items-center gap-2 text-sm text-neutral-600 sm:flex">
                Rows
                <select
                  value={pageSize}
                  onChange={(e) => onPageSizeChange(Number(e.target.value))}
                  className="h-9 w-[4.5rem] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-2.5 text-sm"
                >
                  {pageSizeOptions.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
            {onPageChange && totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onPageChange(Math.max(1, currentPage - 1))}
                  disabled={currentPage === 1}
                  className="btn btn-secondary min-h-[36px] px-3 max-xl:min-h-[44px]"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                  <span className="hidden sm:inline">Previous</span>
                </button>
                <span className="hidden items-center gap-1 md:flex">
                  {pageWindow(currentPage, totalPages).map((p) =>
                    typeof p === 'string' ? (
                      <span key={p} className="px-1 text-slate-500" aria-hidden>…</span>
                    ) : (
                      <button
                        key={p}
                        type="button"
                        onClick={() => onPageChange(p)}
                        aria-current={p === currentPage ? 'page' : undefined}
                        className={`min-h-[36px] min-w-[36px] rounded-full px-2 text-sm tabular-nums ${
 p === currentPage ? 'bg-text-primary font-semibold text-white' : 'text-neutral-700 hover:bg-black/[0.05]'
 }`}
                      >
                        {p}
                      </button>
                    )
                  )}
                </span>
                <span className="px-2 text-sm text-neutral-600 md:hidden">Page {currentPage} of {totalPages}</span>
                <button
                  type="button"
                  onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage === totalPages}
                  className="btn btn-secondary min-h-[36px] px-3 max-xl:min-h-[44px]"
                  aria-label="Next page"
                >
                  <span className="hidden sm:inline">Next</span>
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </div>
            )}
          </div>
        </nav>
      )}
    </div>
  )
}

export default ModernTable
