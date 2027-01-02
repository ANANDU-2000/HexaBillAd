import { formatDay } from '../../utils/dateFormat'
import { DatePresetChips } from '../../components/ui/DateRangeFilter'
import { useState, useEffect, useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { RefreshCw, CalendarDays } from 'lucide-react'
import toast from 'react-hot-toast'
import { productsAPI } from '../../services/index'
import { ModernTable, ListPage, ListToolbar, FilterChip, Alert, TableSkeleton } from '../../components/ui'
import { localDateString } from '../../utils/dateFormat'

const todayStr = () => localDateString(new Date())

const StockAdjustmentsHistoryPage = () => {
  const [searchParams] = useSearchParams()
  const productIdParam = searchParams.get('productId')
  const productIdNum = productIdParam ? parseInt(productIdParam, 10) : NaN
  const filterProductId = !Number.isNaN(productIdNum) && productIdNum > 0 ? productIdNum : null

  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState([])
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 90)
    return localDateString(d)
  })
  const [toDate, setToDate] = useState(todayStr)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const res = await productsAPI.getStockAdjustments({
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        ...(filterProductId ? { productId: filterProductId } : {})
      })
      if (res?.success && Array.isArray(res.data)) {
        setRows(res.data)
      } else {
        setRows([])
        if (res && res.success === false) toast.error(res.message || 'Failed to load adjustments')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error(e?.response?.data?.message || 'Failed to load stock adjustments')
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [fromDate, toDate, filterProductId])

  useEffect(() => {
    load()
  }, [load])

  const [showDates, setShowDates] = useState(false)
  const fmtWhen = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
  const changeOf = (r) => {
    const n = Number(r.adjustment)
    return <span className={`font-medium tabular-nums ${n < 0 ? 'text-error-fg' : 'text-text-primary'}`}>{n > 0 ? '+' : ''}{r.adjustment}</span>
  }
  const columns = [
    { key: 'productName', label: 'Product', mobile: 'title', render: (r) => <span className="text-text-primary">{r.productName || `#${r.productId}`}</span> },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (r) => [fmtWhen(r.adjustedAt), r.reason].filter(Boolean).join(' · ') },
    { key: 'adjustedAt', label: 'Date', mobile: 'hidden', render: (r) => <span className="whitespace-nowrap text-neutral-600">{fmtWhen(r.adjustedAt)}</span> },
    { key: 'adjustment', label: 'Change', align: 'right', mobile: 'trailing', render: changeOf },
    { key: 'stock', label: 'Stock', align: 'right', mobile: 'trailingSub', render: (r) => <span className="whitespace-nowrap text-[13px] tabular-nums text-neutral-500 md:text-[14px] md:text-neutral-600">{r.oldStock} → {r.newStock}</span> },
    { key: 'reason', label: 'Reason', mobile: 'hidden', hideBelow: 'lg', render: (r) => <span className="text-neutral-600">{r.reason || '—'}</span> },
  ]

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Stock Adjustments"
        count={loading ? 'Loading…' : `${rows.length} manual correction${rows.length === 1 ? '' : 's'} from the product catalog`}
        actions={(
          <>
            <button type="button" onClick={() => load()} aria-label="Refresh" title="Refresh" className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] max-md:!px-0">
              <RefreshCw className="h-4 w-4" aria-hidden />
            </button>
            <Link to="/products" className="btn btn-secondary">Products</Link>
          </>
        )}
        notices={filterProductId ? (
          <Alert tone="info">
            <span>Showing one product only. </span>
            <Link to="/stock-adjustments" className="font-medium underline">Show all products</Link>
          </Alert>
        ) : null}
        toolbar={(
          <ListToolbar
            filters={(
              <FilterChip active aria-expanded={showDates} onClick={() => setShowDates((v) => !v)}>
                <CalendarDays className="h-4 w-4" aria-hidden />
                {`${formatDay(fromDate) || 'Any'} – ${formatDay(toDate) || 'Any'}`}
              </FilterChip>
            )}
            below={showDates ? (
              <div className="flex flex-wrap items-end gap-2 rounded-2xl bg-white p-3 shadow-card sm:p-4">
                <label className="text-[13px] text-neutral-500">From
                  <input type="date" value={fromDate} aria-label="From" onChange={(e) => setFromDate(e.target.value)} className="mt-1 block h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary" />
                </label>
                <label className="text-[13px] text-neutral-500">To
                  <input type="date" value={toDate} aria-label="To" onChange={(e) => setToDate(e.target.value)} className="mt-1 block h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary" />
                </label>
                <DatePresetChips from={fromDate} to={toDate} onChange={(r) => { setFromDate(r.from); setToDate(r.to) }} className="lg:w-auto" />
              </div>
            ) : null}
          />
        )}
      >
        {loading ? (
          <TableSkeleton rows={6} />
        ) : (
          <ModernTable
            fill
            stickyHeader
            mobileCards
            caption="Stock adjustments"
            data={rows}
            columns={columns}
            emptyTitle="No stock adjustments in this date range"
            emptyDescription="Adjust stock from a product to see it here."
          />
        )}
      </ListPage>
    </div>
  )
}

export default StockAdjustmentsHistoryPage
