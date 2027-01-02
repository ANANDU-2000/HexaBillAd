import { playSound } from '../utils/sounds'
import { useState, useEffect } from 'react'
import { X, DollarSign, Download, Calendar, Filter } from 'lucide-react'
import Modal from './Modal'
import ConfirmDangerModal from './ConfirmDangerModal'
import { suppliersAPI } from '../services'
import { formatCurrency, getCurrencySymbol } from '../utils/currency'
import { useBranding } from '../tenant/TenantBrandingContext'
import toast from 'react-hot-toast'
import { localDateString } from '../utils/dateFormat'
import { LoadingCard } from './Loading'
import EmptyState from './ui/EmptyState'

const SupplierLedgerModal = ({ isOpen, onClose, supplierName, onPaymentRecorded, initialShowRecordPayment }) => {
  const { currency: tenantCurrency = 'AED' } = useBranding()
  const money = (value) => formatCurrency(value, tenantCurrency)
  const cashUnit = getCurrencySymbol(tenantCurrency)
  const [loading, setLoading] = useState(false)
  const [balance, setBalance] = useState(null)
  const [transactions, setTransactions] = useState([])
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [showRecordPayment, setShowRecordPayment] = useState(!!initialShowRecordPayment)
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    paymentDate: localDateString(new Date()),
    mode: 'Cash',
    reference: '',
    notes: ''
  })
  const [saving, setSaving] = useState(false)
  const [showOverpaymentConfirm, setShowOverpaymentConfirm] = useState(false)

  useEffect(() => {
    if (isOpen && supplierName) {
      loadData()
    }
  }, [isOpen, supplierName, fromDate, toDate])

  useEffect(() => {
    if (isOpen && initialShowRecordPayment) {
      setShowRecordPayment(true)
    } else if (!isOpen) {
      setShowRecordPayment(false)
    }
  }, [isOpen, initialShowRecordPayment])

  const loadData = async () => {
    if (!supplierName) return
    try {
      setLoading(true)
      const [balanceRes, transactionsRes] = await Promise.all([
        suppliersAPI.getSupplierBalance(supplierName),
        suppliersAPI.getSupplierTransactions(supplierName, fromDate || undefined, toDate || undefined)
      ])
      if (balanceRes?.success && balanceRes?.data) setBalance(balanceRes.data)
      if (transactionsRes?.success && transactionsRes?.data) setTransactions(transactionsRes.data)
    } catch (error) {
      toast.error('Failed to load supplier ledger')
      console.error(error)
    } finally {
      setLoading(false)
    }
  }

  const submitRecordPayment = async () => {
    const amount = parseFloat(paymentForm.amount)
    if (!amount || amount <= 0) return
    try {
      setSaving(true)
      const res = await suppliersAPI.recordPayment(supplierName, {
        amount,
        paymentDate: paymentForm.paymentDate,
        mode: paymentForm.mode,
        reference: paymentForm.reference?.trim() || undefined,
        notes: paymentForm.notes?.trim() || undefined
      })
      if (res?.success) {
        playSound('success')
        toast.success('Payment recorded successfully')
        setShowRecordPayment(false)
        setShowOverpaymentConfirm(false)
        setPaymentForm({ amount: '', paymentDate: localDateString(new Date()), mode: 'Cash', reference: '', notes: '' })
        loadData()
        onPaymentRecorded?.()
      } else {
        toast.error(res?.message || 'Failed to record payment')
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Failed to record payment')
    } finally {
      setSaving(false)
    }
  }

  const handleRecordPayment = async (e) => {
    e.preventDefault()
    const amount = parseFloat(paymentForm.amount)
    if (!amount || amount <= 0) {
      toast.error('Please enter a valid amount')
      return
    }
    const outstanding = balance?.netPayable ?? 0
    if (outstanding > 0 && amount > outstanding) {
      setShowOverpaymentConfirm(true)
      return
    }
    await submitRecordPayment()
  }

  const handleExportCsv = () => {
    const headers = ['Date', 'Type', 'Reference', 'Debit', 'Credit', 'Balance']
    const rows = transactions.map(t => [
      new Date(t.date).toLocaleDateString('en-GB'),
      t.type,
      t.reference || '',
      t.debit?.toFixed(2) || '0.00',
      t.credit?.toFixed(2) || '0.00',
      t.balance?.toFixed(2) || '0.00'
    ])
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `supplier_ledger_${(supplierName || 'export').replace(/\s/g, '_')}_${localDateString(new Date())}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Exported to CSV')
  }

  if (!isOpen) return null

  return (
    <>
    <Modal isOpen={isOpen} onClose={onClose} title={`Supplier Ledger: ${supplierName}`} size="lg" allowFullscreen>
      <div className="space-y-4">
        {loading ? (
          <LoadingCard message="Loading supplier ledger…" />
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-primary-50 rounded-lg p-3 border border-primary-200">
                <p className="text-xs text-primary-700 font-medium">Total Purchases</p>
                <p className="text-lg font-bold text-primary-900">{money(balance?.totalPurchases || 0)}</p>
              </div>
              <div className="bg-success-bg rounded-lg p-3 border border-success-border">
                <p className="text-xs text-success-fg font-medium">Total Payments</p>
                <p className="text-lg font-bold text-green-900">{money(balance?.totalPayments || 0)}</p>
              </div>
              <div className="bg-warning-bg rounded-lg p-3 border border-warning-border">
                <p className="text-xs text-warning-fg font-medium">Outstanding</p>
                <p className="text-lg font-bold text-warning-fg">{money(balance?.netPayable || 0)}</p>
              </div>
              <div className="bg-neutral-50 rounded-lg p-3 border border-neutral-200">
                <p className="text-xs text-neutral-700 font-medium">Overdue</p>
                <p className="text-lg font-bold text-neutral-900">{money(0)}</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 items-center">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-primary-500" />
                <input aria-label="From" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="rounded-lg border-0 bg-[rgba(118,118,128,0.12)] px-2 py-1 text-sm" placeholder="From" />
                <span className="text-primary-500">to</span>
                <input aria-label="To" type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="rounded-lg border-0 bg-[rgba(118,118,128,0.12)] px-2 py-1 text-sm" placeholder="To" />
              </div>
              <button onClick={handleExportCsv} className="inline-flex items-center justify-center min-h-11 min-w-11 p-2 bg-primary-100 hover:bg-primary-200 rounded-lg" title="Export CSV" aria-label="Export CSV">
                <Download className="h-4 w-4" />
              </button>
              <button onClick={() => setShowRecordPayment(true)} className="inline-flex items-center justify-center min-h-11 px-3 gap-1 bg-success hover:bg-green-700 text-white rounded-lg text-sm" title="Record Payment" aria-label="Record Payment">
                <DollarSign className="h-4 w-4" />
                <span className="hidden sm:inline">Pay</span>
              </button>
            </div>

            {showRecordPayment && (
              <div className="bg-lime-50 border-2 border-lime-300 rounded-lg p-4">
                <h4 className="font-medium text-primary-800 mb-3">Record Payment</h4>
                <form onSubmit={handleRecordPayment} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-primary-700 mb-1">Amount ({cashUnit}) *</label>
                    <input aria-label="Number" type="number" inputMode="decimal" step="0.01" min="0.01" required value={paymentForm.amount} onChange={e => setPaymentForm({ ...paymentForm, amount: e.target.value })} className="w-full border rounded px-3 py-2" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-primary-700 mb-1">Date *</label>
                    <input aria-label="Date" type="date" required value={paymentForm.paymentDate} onChange={e => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })} className="w-full border rounded px-3 py-2" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-primary-700 mb-1">Mode</label>
                    <select aria-label="Mode" value={paymentForm.mode} onChange={e => setPaymentForm({ ...paymentForm, mode: e.target.value })} className="w-full border rounded px-3 py-2">
                      <option value="Cash">Cash</option>
                      <option value="Bank">Bank</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-primary-700 mb-1">Reference</label>
                    <input aria-label="Cheque no, etc" type="text" value={paymentForm.reference} onChange={e => setPaymentForm({ ...paymentForm, reference: e.target.value })} className="w-full border rounded px-3 py-2" placeholder="Cheque no, etc." />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-primary-700 mb-1">Notes</label>
                    <input aria-label="Notes" type="text" value={paymentForm.notes} onChange={e => setPaymentForm({ ...paymentForm, notes: e.target.value })} className="w-full border rounded px-3 py-2" />
                  </div>
                  <div className="sm:col-span-2 flex gap-2">
                    <button type="submit" disabled={saving} className="px-4 py-2 bg-success text-white rounded hover:bg-green-700 disabled:opacity-50">
                      {saving ? 'Saving...' : 'Save Payment'}
                    </button>
                    <button type="button" onClick={() => setShowRecordPayment(false)} className="px-4 py-2 border rounded hover:bg-neutral-100">Cancel</button>
                  </div>
                </form>
                {(balance?.netPayable > 0 && parseFloat(paymentForm.amount) > balance.netPayable) && (
                  <p className="text-warning-fg text-xs mt-2">Amount exceeds outstanding ({money(balance.netPayable)}). You may be overpaying.</p>
                )}
              </div>
            )}

            <div className="border rounded overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-primary-100">
                  <tr>
                    <th className="text-left p-2">Date</th>
                    <th className="text-left p-2">Type</th>
                    <th className="text-left p-2">Reference</th>
                    <th className="text-right p-2">Debit</th>
                    <th className="text-right p-2">Credit</th>
                    <th className="text-right p-2">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.length === 0 ? (
                    <tr><td colSpan={6} className="px-4"><EmptyState compact title="No transactions" /></td></tr>
                  ) : (
                    transactions.map((t, i) => (
                      <tr key={i} className="border-t border-primary-100 hover:bg-primary-50">
                        <td className="p-2">{new Date(t.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                        <td className="p-2 font-medium">{t.type}</td>
                        <td className="p-2">{t.reference || '-'}</td>
                        <td className="p-2 text-right">{t.debit > 0 ? money(t.debit) : '-'}</td>
                        <td className="p-2 text-right">{t.credit > 0 ? money(t.credit) : '-'}</td>
                        <td className="p-2 text-right font-medium">{money(t.balance)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
    <ConfirmDangerModal
      isOpen={showOverpaymentConfirm}
      onClose={() => setShowOverpaymentConfirm(false)}
      onConfirm={() => submitRecordPayment()}
      title="Record overpayment?"
      message={balance ? `Amount (${money(parseFloat(paymentForm.amount) || 0)}) exceeds the outstanding balance (${money(balance.netPayable)}). Are you sure you want to record this overpayment?` : ''}
      confirmLabel="Record overpayment"
    />
  </>
  )
}

export default SupplierLedgerModal
