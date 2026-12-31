import { useState, useEffect, useMemo } from 'react'
import toast from 'react-hot-toast'
import Modal from './Modal'
import { Select } from './Form'
import { paymentsAPI, customersAPI } from '../services'
import { formatCurrency } from '../utils/currency'
import { useBranding } from '../tenant/TenantBrandingContext'
import { localDateString } from '../utils/dateFormat'

const MODES = ['CASH', 'CHEQUE', 'ONLINE', 'CREDIT']

function toDateInputValue (d) {
  if (!d) return localDateString(new Date())
  const date = new Date(d)
  if (Number.isNaN(date.getTime())) return localDateString(new Date())
  return localDateString(date)
}

function normalizeMode (raw) {
  const s = String(raw || 'CASH').trim().toUpperCase()
  if (MODES.includes(s)) return s
  if (s === 'BANK' || s === 'CARD') return 'ONLINE'
  return 'CASH'
}

function buildInvoiceOptions (outstandingInvoices = [], allInvoices = [], currentSaleId, currentInvoiceNo) {
  const map = new Map()
  for (const inv of outstandingInvoices) {
    if (inv?.id == null) continue
    map.set(inv.id, {
      id: inv.id,
      invoiceNo: inv.invoiceNo || `INV-${inv.id}`,
      grandTotal: Number(inv.grandTotal ?? inv.total) || 0,
      balanceAmount: Number(inv.balanceAmount) || 0,
      isOutstanding: true
    })
  }
  for (const inv of allInvoices) {
    if (inv?.id == null || map.has(inv.id)) continue
    const grandTotal = Number(inv.grandTotal ?? inv.total) || 0
    const paidAmount = Number(inv.paidAmount) || 0
    const returnedAmount = Number(inv.returnedAmount) || 0
    const balanceAmount = Math.max(0, grandTotal - paidAmount - returnedAmount)
    map.set(inv.id, {
      id: inv.id,
      invoiceNo: inv.invoiceNo || `INV-${inv.id}`,
      grandTotal,
      balanceAmount,
      isOutstanding: balanceAmount > 0.005
    })
  }
  if (currentSaleId && !map.has(currentSaleId)) {
    map.set(currentSaleId, {
      id: currentSaleId,
      invoiceNo: currentInvoiceNo || `INV-${currentSaleId}`,
      grandTotal: 0,
      balanceAmount: 0,
      isOutstanding: false
    })
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.isOutstanding !== b.isOutstanding) return a.isOutstanding ? -1 : 1
    return String(b.invoiceNo).localeCompare(String(a.invoiceNo))
  })
}

/**
 * Compact edit payment modal — same field layout as Add Payment.
 * Save always PUTs updatePayment (never create / never auto-print).
 */
export default function EditPaymentModal ({
  isOpen,
  payment,
  onClose,
  onSaved,
  outstandingInvoices = [],
  allInvoices = [],
  canSetStatus = false
}) {
  const { currency: tenantCurrency = 'AED' } = useBranding()
  const money = (value) => formatCurrency(value, tenantCurrency)
  const [saving, setSaving] = useState(false)
  const [fetchedOutstanding, setFetchedOutstanding] = useState([])
  const [form, setForm] = useState({
    amount: '',
    paymentDate: '',
    mode: 'CASH',
    reference: '',
    saleId: '',
    status: 'CLEARED'
  })

  const currentSaleId = payment?.saleId || payment?.invoiceId || null
  const currentInvoiceNo = payment?.invoiceNo || payment?.saleInvoiceNo || null
  const customerId = payment?.customerId || payment?.customer?.id || null
  const currentStatus = String(payment?.status || '').toUpperCase()
  const isVoided = currentStatus === 'VOID'
  // VOID restores as CLEARED; PENDING/RETURNED are preserved so an amount edit does not silently settle them.
  const initialStatus = currentStatus === 'PENDING' || currentStatus === 'RETURNED' ? currentStatus : 'CLEARED'
  const legacyInvoiceNo = payment?.legacyInvoiceNumber || (payment?.legacyInvoiceId ? payment?.invoiceNo : null)
  const isLegacyLinked = Boolean(payment?.legacyInvoiceId)

  const effectiveOutstanding = outstandingInvoices?.length ? outstandingInvoices : fetchedOutstanding
  const invoices = useMemo(
    () => buildInvoiceOptions(effectiveOutstanding, allInvoices, currentSaleId, currentInvoiceNo),
    [effectiveOutstanding, allInvoices, currentSaleId, currentInvoiceNo]
  )

  useEffect(() => {
    if (!isOpen || !customerId || outstandingInvoices?.length) {
      if (!isOpen) setFetchedOutstanding([])
      return
    }
    let cancelled = false
    customersAPI.getOutstandingInvoices(customerId)
      .then((res) => {
        if (!cancelled) setFetchedOutstanding(res?.success ? (res.data || []) : [])
      })
      .catch(() => { if (!cancelled) setFetchedOutstanding([]) })
    return () => { cancelled = true }
  }, [isOpen, customerId, outstandingInvoices?.length])

  useEffect(() => {
    if (!isOpen || !payment) return
    setForm({
      amount: String(payment.amount ?? ''),
      paymentDate: toDateInputValue(payment.paymentDate),
      mode: normalizeMode(payment.method || payment.mode),
      reference: payment.ref || payment.reference || '',
      saleId: currentSaleId != null ? String(currentSaleId) : '',
      status: initialStatus
    })
  }, [isOpen, payment, currentSaleId, initialStatus])

  const selectedInv = invoices.find((inv) => String(inv.id) === String(form.saleId))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!payment?.id || saving) return

    const amountValue = parseFloat(form.amount)
    if (!form.amount || Number.isNaN(amountValue) || amountValue <= 0) {
      toast.error('Enter a valid payment amount greater than zero.')
      return
    }
    if (!form.paymentDate) {
      toast.error('Payment date is required.')
      return
    }
    const modeUpper = normalizeMode(form.mode)
    if (!MODES.includes(modeUpper)) {
      toast.error('Select a valid payment mode.')
      return
    }

    const nextSaleId = form.saleId === '' || form.saleId == null ? null : parseInt(form.saleId, 10)
    if (form.saleId && Number.isNaN(nextSaleId)) {
      toast.error('Select a valid invoice.')
      return
    }

    const prevSaleId = currentSaleId != null ? Number(currentSaleId) : null
    const saleChanged = (prevSaleId || null) !== (nextSaleId || null)

    setSaving(true)
    try {
      toast.loading('Updating payment...', { id: 'edit-payment' })
      const payload = {
        amount: amountValue,
        mode: modeUpper,
        reference: form.reference?.trim() || null,
        paymentDate: form.paymentDate
      }
      if (canSetStatus) {
        // Preserve the current status by default; Admin may explicitly choose Pending or Cleared.
        payload.status = form.status
      }
      if (saleChanged) {
        payload.reassignSale = true
        payload.saleId = nextSaleId
      }
      const response = await paymentsAPI.updatePayment(payment.id, payload)
      if (response?.success) {
        toast.success('Payment updated successfully', { id: 'edit-payment' })
        // Parent onSaved reloads once — do not fire dataUpdated/paymentCreated (refresh storms).
        onSaved?.(response?.data || response)
        onClose?.()
      } else {
        toast.error(response?.message || 'Failed to update payment', { id: 'edit-payment' })
      }
    } catch (error) {
      const errorMsg = error?.response?.data?.message || 'Failed to update payment'
      if (!error?._handledByInterceptor) toast.error(errorMsg, { id: 'edit-payment' })
    } finally {
      setSaving(false)
    }
  }

  if (!payment) return null

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!saving) onClose?.() }}
      title={isVoided ? 'Edit cancelled payment' : 'Edit payment'}
      subtitle={payment.customerName || payment.customer?.name || 'Customer'}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {isVoided && (
          <div role="status" className="rounded-[14px] bg-warning-bg px-3.5 py-2.5 text-[13.5px] leading-[1.45] text-neutral-800 ring-1 ring-inset ring-warning-border">
            This payment is cancelled. Saving restores it with the status below and recalculates its invoice. Recorded in the audit log.
          </div>
        )}
        {isLegacyLinked && (
          <div className="rounded-[14px] bg-[#F5F5F7] px-3.5 py-2.5 text-[13.5px] text-neutral-700 ring-1 ring-inset ring-black/[0.04]">
            Linked to Invoice #{legacyInvoiceNo} (Starplus). The historical bill stays read-only.
          </div>
        )}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Select
              label="Invoice (optional)"
              value={form.saleId}
              onChange={(e) => setForm((f) => ({ ...f, saleId: e.target.value }))}
              disabled={saving || isLegacyLinked}
              options={[
                isLegacyLinked
                  ? { value: '', label: `Invoice #${legacyInvoiceNo} (Starplus) — read-only` }
                  : { value: '', label: 'Unallocated (general payment)' },
                ...invoices.map((inv) => ({
                  value: String(inv.id),
                  label: inv.balanceAmount > 0.005
                    ? `Invoice ${inv.invoiceNo} · ${money(inv.balanceAmount)} due`
                    : `Invoice ${inv.invoiceNo} · Paid`
                })),
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Amount *</label>
            <input
              aria-label="Amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 font-semibold text-neutral-900 tabular-nums outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              disabled={saving}
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Method *</label>
            <select
              aria-label="Method"
              value={form.mode}
              onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              disabled={saving}
            >
              {MODES.map((m) => (
                <option key={m} value={m}>{m === 'ONLINE' ? 'Bank transfer' : m.charAt(0) + m.slice(1).toLowerCase()}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Date *</label>
            <input
              aria-label="Date"
              type="date"
              required
              max={localDateString(new Date())}
              value={form.paymentDate}
              onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              disabled={saving}
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Reference or note</label>
            <input
              aria-label="Reference or note"
              type="text"
              value={form.reference}
              onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
              placeholder={form.mode === 'CHEQUE' ? 'Cheque number and bank' : form.mode === 'ONLINE' ? 'Transfer reference' : 'Optional note'}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              disabled={saving}
            />
          </div>

          {canSetStatus && (
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-medium text-neutral-700">Money received?</label>
              <select
                aria-label="Payment status"
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
                disabled={saving}
              >
                <option value="CLEARED">Yes, cleared</option>
                <option value="PENDING">No, pending</option>
                {currentStatus === 'RETURNED' && <option value="RETURNED">Returned / bounced</option>}
              </select>
              <p className="mt-1 text-[13px] text-neutral-500">Cleared counts toward the bill. Pending does not.</p>
            </div>
          )}
        </div>

        {selectedInv ? (
          <div className="rounded-[14px] bg-[#F5F5F7] px-4 py-3 text-[13.5px] ring-1 ring-inset ring-black/[0.04]">
            <p className="font-semibold text-neutral-900">Invoice {selectedInv.invoiceNo}</p>
            <p className="mt-0.5 text-neutral-600 tabular-nums">
              Total {money(selectedInv.grandTotal)}
              {selectedInv.balanceAmount > 0.005 ? ` · ${money(selectedInv.balanceAmount)} due` : ' · Paid'}
            </p>
          </div>
        ) : isLegacyLinked ? (
          <div className="rounded-[14px] bg-[#F5F5F7] px-4 py-3 text-[13.5px] text-neutral-700 ring-1 ring-inset ring-black/[0.04]">
            This payment stays linked to Invoice #{legacyInvoiceNo} (Starplus).
          </div>
        ) : (
          <div className="rounded-[14px] bg-[#F5F5F7] px-4 py-3 text-[13.5px] text-neutral-600 ring-1 ring-inset ring-black/[0.04]">
            Unallocated payment — not linked to a specific invoice.
          </div>
        )}

        <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => { if (!saving) onClose?.() }}
            className="flex min-h-[44px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)]"
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex min-h-[44px] items-center justify-center rounded-full bg-primary-600 px-6 text-[15px] font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {saving ? 'Saving…' : isVoided ? 'Restore and save' : 'Save payment'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
