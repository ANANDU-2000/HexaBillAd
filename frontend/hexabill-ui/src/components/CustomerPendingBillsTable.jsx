import { moneyText } from './ui/Money'
import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ChevronDown, ChevronRight, RefreshCw, Search } from 'lucide-react'
import { formatCurrency } from '../utils/currency'
import { billKey, filterPendingRows, isLiveBill, overdueLabel, paySelectedPath, receivePaymentPath, selectedBillsTotal, totalOutstanding } from '../utils/pendingBills'
import LoadingSkeleton from './ui/LoadingSkeleton'
import EmptyState from './ui/EmptyState'
import { moneyTone } from '../utils/moneyTone'

// Customers with open bills. Dense rows so a full screen of customers is visible, and every action stays on screen
// (no sideways scroll). "Pay" opens the customer ledger on the Payments tab with Receive Payment open, which runs the
// existing idempotent payment flow (partial, full). Ticking live bills and pressing "Pay selected" pays just those.
// `leading` / `trailing` let the page put its title and buttons on the same row as the search and the total.
const CustomerPendingBillsTable = ({ rows = [], loading = false, error = null, onRetry, leading = null, trailing = null }) => {
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState(null)
  // customerId -> Set of billKey() of selected LIVE bills (historical/Starplus rows are paid from the ledger via "Pay").
  const [selected, setSelected] = useState({})
  const toggleBill = (customerId, key) => {
    setSelected((prev) => {
      const set = new Set(prev[customerId] || [])
      if (set.has(key)) set.delete(key); else set.add(key)
      return { ...prev, [customerId]: set }
    })
  }
  const setCustomerSelection = (customerId, keys) => setSelected((prev) => ({ ...prev, [customerId]: new Set(keys) }))
  const visible = useMemo(() => filterPendingRows(rows, query), [rows, query])

  const overdueCount = visible.filter((row) => row.overdueDays > 0).length
  const toolbar = (
    <div className="space-y-3">
      <div data-page-header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {leading}
          <p className="mt-0.5 text-[14px] text-neutral-500 md:text-[15px]">
            <span className="font-semibold tabular-nums text-neutral-900"><span className={moneyTone('due', totalOutstanding(visible))}>{formatCurrency(totalOutstanding(visible))}</span></span> due from {visible.length} {visible.length === 1 ? 'customer' : 'customers'}
            {overdueCount > 0 && <span className="text-error-fg"> · {overdueCount} overdue</span>}
          </p>
        </div>
        {trailing && <div className="flex items-center gap-2">{trailing}</div>}
      </div>
      <div className="relative w-full sm:max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, phone or TRN"
          aria-label="Search pending bills"
          className="min-h-[40px] w-full rounded-xl border-0 bg-[rgba(118,118,128,0.12)] pl-9 pr-3 text-sm placeholder:text-neutral-500 focus:bg-white focus:ring-2 focus:ring-primary-500/40"
        />
      </div>
    </div>
  )

  if (loading) return <div className="space-y-2">{toolbar}<div className="p-3"><LoadingSkeleton variant="line" count={4} label="Loading pending bills" /></div></div>
  if (error) {
    return (
      <div className="space-y-2">
        {toolbar}
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-10 text-center shadow-sm">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-error-bg text-error-fg" aria-hidden>
            <AlertCircle className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold text-neutral-900">Pending bills could not be loaded</p>
          <p className="max-w-xs text-xs text-neutral-500">{error}</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="mt-1 inline-flex min-h-touch items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-700 active:scale-[0.99]">
              <RefreshCw className="h-4 w-4" aria-hidden />
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {toolbar}

      <div className="overflow-hidden rounded-2xl bg-white shadow-card">
        <table data-hb-table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-white/70 text-[13px] text-neutral-500 backdrop-blur-xl">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-left font-medium">Customer</th>
              <th scope="col" className="hidden px-3 py-2.5 text-left font-medium xl:table-cell">Phone / TRN</th>
              <th scope="col" className="hidden px-2 py-2.5 text-right font-medium sm:table-cell">Bills</th>
              <th scope="col" className="px-2 py-2.5 text-right font-medium sm:px-3">Outstanding</th>
              <th scope="col" className="hidden px-3 py-2.5 text-left font-medium lg:table-cell">Overdue</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr><td colSpan={6} className="px-4"><EmptyState compact title="No customers with pending bills." /></td></tr>
            )}
            {visible.map((row) => {
              const open = openId === row.customerId
              const contact = [row.phone, row.trn].filter(Boolean).join(' / ')
              const overdue = row.overdueDays > 0
              const liveBills = (row.bills || []).filter(isLiveBill)
              const sel = selected[row.customerId] || new Set()
              const selBills = (row.bills || []).filter((bill) => sel.has(billKey(bill)))
              const allLiveSelected = liveBills.length > 0 && liveBills.every((bill) => sel.has(billKey(bill)))
              return (
                <React.Fragment key={row.customerId}>
                  <tr className="border-t border-black/[0.06] hover:bg-black/[0.02]">
                    <td className="w-full max-w-0 px-2 py-2 sm:w-auto sm:max-w-[16rem] sm:px-3">
                      <button type="button" onClick={() => setOpenId(open ? null : row.customerId)} aria-expanded={open}
                        className="flex w-full min-w-0 items-center gap-1.5 text-left font-medium text-neutral-900">
                        {open ? <ChevronDown className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden />}
                        <span className="min-w-0">
                          <span className="block truncate">{row.customerName}</span>
                          {/* Contact and overdue move under the name where their columns are hidden (tablet portrait, phone). */}
                          <span className="block truncate text-xs font-normal text-neutral-500 xl:hidden">
                            <span className="lg:hidden"><span className={overdue ? 'text-error-fg' : ''}>{overdueLabel(row.overdueDays)}</span>{contact ? ' · ' : ''}</span>{contact}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="hidden px-3 py-2 text-neutral-600 xl:table-cell">{contact || '—'}</td>
                    <td className="hidden px-2 py-2 text-right tabular-nums sm:table-cell">{row.pendingBillCount}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right font-medium tabular-nums sm:px-3"><span className={moneyTone('due', row.totalOutstanding)}>{moneyText(formatCurrency(row.totalOutstanding))}</span></td>
                    <td className={`hidden whitespace-nowrap px-3 py-2 lg:table-cell ${overdue ? 'text-error-fg' : 'text-neutral-600'}`}>{overdueLabel(row.overdueDays)}</td>
                    <td className="px-2 py-2 sm:px-3">
                      <div className="flex items-center justify-end gap-2">
                        <Link to={receivePaymentPath(row.customerId)} aria-label={`Receive payment from ${row.customerName}`}
                          className="inline-flex min-h-[36px] items-center whitespace-nowrap rounded-full bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700">Pay</Link>
                      </div>
                    </td>
                  </tr>
                  {open && (
                    <tr className="bg-black/[0.02]">
                      <td colSpan={6} className="px-3 py-2">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <label className={`inline-flex items-center gap-2 text-xs ${liveBills.length ? 'text-neutral-700' : 'text-slate-500'}`}>
                            <input
                              type="checkbox"
                              disabled={!liveBills.length}
                              checked={allLiveSelected}
                              onChange={() => setCustomerSelection(row.customerId, allLiveSelected ? [] : liveBills.map(billKey))}
                              className="h-4 w-4 accent-primary-600"
                            />
                            Select all live bills
                          </label>
                          {selBills.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-xs font-semibold tabular-nums">{selBills.length} selected · Total <span className={moneyTone('due', selectedBillsTotal(row.bills, sel))}>{formatCurrency(selectedBillsTotal(row.bills, sel))}</span></p>
                              <button type="button" onClick={() => setCustomerSelection(row.customerId, [])} className="min-h-[36px] rounded-full bg-[rgba(118,118,128,0.12)] px-3.5 text-sm font-medium text-neutral-800">Clear</button>
                              <Link to={paySelectedPath(row.customerId, selBills)} className="inline-flex min-h-[36px] items-center rounded-full bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700">Pay selected</Link>
                            </div>
                          ) : (
                            <p className="text-xs text-neutral-500">Tick live bills to pay just those. Historical bills are paid with “Pay”.</p>
                          )}
                        </div>
                        <table data-hb-table className="w-full text-xs">
                          <thead className="text-neutral-500">
                            <tr>
                              <th className="w-8 px-2 py-1 text-left"><span className="sr-only">Select</span></th>
                              <th className="px-2 py-1 text-left">Invoice</th>
                              <th className="hidden px-2 py-1 text-left md:table-cell">Source</th>
                              <th className="hidden px-2 py-1 text-left md:table-cell">Invoice date</th>
                              <th className="px-2 py-1 text-left">Due</th>
                              <th className="hidden px-2 py-1 text-right sm:table-cell">Total</th>
                              <th className="hidden px-2 py-1 text-right sm:table-cell">Paid</th>
                              <th className="px-2 py-1 text-right">Balance</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(row.bills || []).map((bill) => (
                              <tr key={`${bill.source}-${bill.saleId ?? bill.legacyInvoiceId}`} className="border-t border-black/[0.06]">
                                <td className="px-2 py-1">
                                  {isLiveBill(bill) ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`Select ${bill.invoiceNo || 'bill'}`}
                                      checked={sel.has(billKey(bill))}
                                      onChange={() => toggleBill(row.customerId, billKey(bill))}
                                      className="h-4 w-4 accent-primary-600"
                                    />
                                  ) : null}
                                </td>
                                <td className="px-2 py-1">{bill.invoiceNo || '—'}</td>
                                <td className="hidden px-2 py-1 md:table-cell">{bill.source === 'Historical' ? 'Historical (Starplus)' : 'Live'}</td>
                                <td className="hidden whitespace-nowrap px-2 py-1 md:table-cell">{new Date(bill.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                <td className="whitespace-nowrap px-2 py-1">{new Date(bill.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                <td className="hidden px-2 py-1 text-right tabular-nums sm:table-cell">{Number(bill.grandTotal).toFixed(2)}</td>
                                <td className={`hidden px-2 py-1 text-right tabular-nums sm:table-cell ${moneyTone('paid', bill.paidAmount)}`}>{Number(bill.paidAmount).toFixed(2)}</td>
                                <td className={`px-2 py-1 text-right font-semibold tabular-nums ${moneyTone('due', bill.balanceDue)}`}>{Number(bill.balanceDue).toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default CustomerPendingBillsTable
