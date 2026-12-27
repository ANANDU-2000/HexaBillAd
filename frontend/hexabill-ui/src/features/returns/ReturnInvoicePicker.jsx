import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { salesAPI } from '../../services/index'
import { formatCurrency } from '../../utils/currency'
import { buildInvoiceQuery, pickableInvoices, returnHrefForSale, RECENT_DAYS } from './invoicePickerQuery'

/** Shown on /returns/create when no invoice is in the URL: pick one, and the existing return flow opens (UX-A04). */
export default function ReturnInvoicePicker ({ onBack }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryTick, setRetryTick] = useState(0)
  const latest = useRef(0)

  useEffect(() => {
    const id = ++latest.current
    const timer = setTimeout(async () => {
      setLoading(true)
      setError('')
      try {
        const res = await salesAPI.getSales(buildInvoiceQuery(search))
        if (id !== latest.current) return // a newer search already started
        if (res?.success === false) throw new Error(res?.message || 'failed')
        setRows(pickableInvoices(res?.data?.items))
      } catch (e) {
        if (id !== latest.current) return
        setRows([])
        setError(e?.response?.data?.message || 'Invoices could not be loaded. Check your connection, then try again.')
      } finally {
        if (id === latest.current) setLoading(false)
      }
    }, search ? 300 : 0)
    return () => clearTimeout(timer)
  }, [search, retryTick])

  const open = (sale) => navigate(returnHrefForSale(sale.id), { replace: true, state: location.state })
  const searching = search.trim().length >= 2

  const fmtDate = (iso) => { const d = iso ? new Date(String(iso).slice(0, 10) + 'T00:00:00') : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '' }

  return (
    <div className="max-w-3xl space-y-4 py-2">
      {/* A return is a three-step job; the steps show where you are. */}
      <div>
        <button type="button" className="-ml-1 mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-[15px] font-medium text-primary-600 hover:text-primary-700" onClick={onBack}>‹ Back</button>
        <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[30px]">New return</h1>
        <ol className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Return steps">
          <li className="inline-flex items-center gap-2 font-semibold text-primary-700"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-600 text-xs text-white">1</span>Choose the invoice</li>
          <li aria-hidden="true" className="text-neutral-300">—</li>
          <li className="inline-flex items-center gap-2 text-neutral-500"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-neutral-200 text-xs text-neutral-600">2</span>Pick items</li>
          <li aria-hidden="true" className="text-neutral-300">—</li>
          <li className="inline-flex items-center gap-2 text-neutral-500"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-neutral-200 text-xs text-neutral-600">3</span>Confirm</li>
        </ol>
      </div>
      <section className="rounded-2xl bg-white" aria-label="Invoices">
      <div className="px-4 pb-2 pt-4">
      <label className="block">
        <span className="sr-only">Search by invoice number or customer</span>
        <input
          type="search"
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Invoice number or customer"
          className="w-full min-h-11 rounded-md border border-neutral-300 px-3 text-sm"
        />
      </label>
      <p className="mt-2 text-xs text-neutral-500">
        {searching ? 'Searching all invoices.' : `Showing invoices from the last ${RECENT_DAYS} days. Type to search older ones.`}
      </p>
      </div>
      <div className="divide-y divide-black/[0.06] border-t border-black/[0.06]" aria-busy={loading}>
        {loading && <p className="p-4 text-sm text-neutral-500">Loading invoices…</p>}
        {!loading && error && (
          <div className="p-4">
            <p className="text-sm text-neutral-800">{error}</p>
            <button type="button" className="mt-2 min-h-11 text-sm text-primary-700" onClick={() => setRetryTick((n) => n + 1)}>Try again</button>
          </div>
        )}
        {!loading && !error && rows.length === 0 && (
          <p className="p-4 text-sm text-neutral-600">{searching ? 'No invoice matches that search.' : `No invoices in the last ${RECENT_DAYS} days. Type a number or customer to search older ones.`}</p>
        )}
        {!loading && !error && rows.map((sale) => (
          <button
            key={sale.id}
            type="button"
            onClick={() => open(sale)}
            className="flex w-full min-h-[56px] items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-neutral-50"
            aria-label={`Return from ${sale.invoiceNo}`}
          >
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold text-neutral-900">{sale.invoiceNo}</span>
              <span className="block truncate text-xs text-neutral-500">
                {sale.customerName || 'Cash customer'} · {fmtDate(sale.invoiceDate)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2 text-[15px] font-semibold tabular-nums text-neutral-900">{formatCurrency(sale.grandTotal)}<span aria-hidden="true" className="text-neutral-300">›</span></span>
          </button>
        ))}
      </div>
      </section>
    </div>
  )
}
