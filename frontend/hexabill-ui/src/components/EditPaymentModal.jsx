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
      title={`${isVoided ? 'Edit cancelled payment' : 'Edit payment'} – ${payment.customerName || payment.customer?.name || 'Customer'}`}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {isVoided && (
          <div role="status" className="rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-fg">
            This payment is cancelled. Saving will restore it with the status you choose and recalculate its invoice. The change is recorded in the audit log.
          </div>
        )}
        {isLegacyLinked && (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
            Linked to Invoice #{legacyInvoiceNo} (Starplus). The historical Starplus bill stays read-only.
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Date *</label>
            <input aria-label="Date"
              type="date"
              required
              max={localDateString(new Date())}
              value={form.paymentDate}
              onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
              className="w-full min-h-[44px] border border-neutral-300 rounded-lg px-3 py-2.5"
              disabled={saving}
            />
          </div>

          <Select
            label="Linked invoice (optional)"
            value={form.saleId}
            onChange={(e) => setForm((f) => ({ ...f, saleId: e.target.value }))}
            disabled={saving || isLegacyLinked}
            options={[
              isLegacyLinked
                ? { value: '', label: `Invoice #${legacyInvoiceNo} (Starplus) — read-only` }
                : { value: '', label: '-- No Invoice (General Payment) --' },
              ...invoices.map((inv) => ({
                value: String(inv.id),
                label: inv.invoiceNo,
                meta: money(inv.grandTotal),
                hint: inv.balanceAmount > 0.005 ? `Balance: ${money(inv.balanceAmount)}` : 'Paid',
                hintClassName: inv.balanceAmount > 0.005 ? 'text-red-600' : 'text-green-700',
              })),
            ]}
          />

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Amount *</label>
            <input aria-label="Amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
              className="w-full min-h-[44px] border border-neutral-300 rounded-lg px-3 py-2.5"
              disabled={saving}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Payment Mode *</label>
            <select aria-label="Payment Mode"
              value={form.mode}
              onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value }))}
              className="w-full min-h-[44px] border border-neutral-300 rounded-lg px-3 py-2.5"
              disabled={saving}
            >
              {MODES.map((m) => (
                <option key={m} value={m}>{m === 'ONLINE' ? 'Online Transfer' : m.charAt(0) + m.slice(1).toLowerCase()}</option>
              ))}
            </select>
          </div>

          {canSetStatus && (
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Money received?</label>
              <select aria-label="Payment status"
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                className="w-full min-h-[44px] border border-neutral-300 rounded-lg px-3 py-2.5"
                disabled={saving}
              >
                <option value="CLEARED">Yes, cleared</option>
                <option value="PENDING">No, pending</option>
                {currentStatus === 'RETURNED' && <option value="RETURNED">Returned / bounced</option>}
              </select>
              <p className="mt-1 text-xs text-neutral-500">Cleared counts toward the bill. Pending does not.</p>
            </div>
          )}

          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-neutral-700 mb-1">Reference / Remarks</label>
            <input aria-label="Cheque number, transaction reference, notes"
              type="text"
              value={form.reference}
              onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
              placeholder="Cheque number, transaction reference, notes..."
              className="w-full min-h-[44px] border border-neutral-300 rounded-lg px-3 py-2.5"
              disabled={saving}
            />
          </div>
        </div>

        {selectedInv ? (
          <div className={`border rounded-lg p-3 text-sm ${selectedInv.isOutstanding ? 'bg-primary-50 border-primary-200' : 'bg-neutral-50 border-neutral-200'}`}>
            <p className="font-medium">{selectedInv.invoiceNo}</p>
            <p className="text-neutral-600 mt-0.5">
              Total {money(selectedInv.grandTotal)}
              {selectedInv.balanceAmount > 0.005 ? ` · Balance ${money(selectedInv.balanceAmount)}` : ' · Paid'}
            </p>
          </div>
        ) : isLegacyLinked ? (
          <div className="border border-neutral-200 bg-white rounded-sm p-3 text-sm text-neutral-800">
            This payment stays linked to Invoice #{legacyInvoiceNo} (Starplus).
          </div>
        ) : (
          <div className="border border-neutral-200 bg-white rounded-sm p-3 text-sm text-neutral-800">
            General payment — not linked to a specific invoice.
          </div>
        )}

        <div className="sticky bottom-0 -mx-4 -mb-4 px-4 py-3 bg-white border-t border-neutral-100 flex flex-wrap gap-2 justify-end">
          <button
            type="button"
            onClick={() => { if (!saving) onClose?.() }}
            className="px-4 min-h-[44px] border border-neutral-300 rounded-lg hover:bg-neutral-50 font-medium"
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 min-h-[44px] bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 font-medium"
          >
            {saving ? 'Saving...' : isVoided ? 'Restore and save' : 'Save payment'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
