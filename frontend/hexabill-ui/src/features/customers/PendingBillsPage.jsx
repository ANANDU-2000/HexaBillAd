import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Layers, RefreshCw } from 'lucide-react'
import { customersAPI } from '../../services/index'
import { mobilePageShellClass } from '../../components/tallyFormClasses'
import CustomerPendingBillsTable from '../../components/CustomerPendingBillsTable'
import { onPaymentSaved } from '../../utils/paymentEventBus'
import { patchPendingBillsAfterPayment } from '../../utils/paymentInvoiceSync'

// Customers with open bills (live + historical Starplus). "Receive payment" within the table deep-links to the
// customer's ledger Payments tab, where the existing idempotent flow records partial or full payments, refreshes
// the balance, and guards against duplicate postings. This page reloads the summary on mount, on focus (returning
// after recording a payment) and on payment/save events so amounts and "now paid" rows stay in sync.
const PendingBillsPage = () => {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const requestIdRef = useRef(0)

  const load = useCallback(async (options = {}) => {
    const silent = options?.silent === true
    const requestId = ++requestIdRef.current
    if (!silent) setLoading(true)
    setError('')
    try {
      const res = await customersAPI.getPendingSummary()
      if (requestId !== requestIdRef.current) return
      if (res?.success && Array.isArray(res.data)) {
        setRows(res.data)
      } else {
        setRows([])
        setError(res?.message || 'Pending bills could not be loaded.')
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return
      setRows([])
      setError(err?.response?.data?.message || err?.message || 'Pending bills could not be loaded.')
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Paid bills disappear and the customer total drops in the same frame; the refetch below reconciles.
  useEffect(() => onPaymentSaved((detail) => {
    if (!detail.updatedInvoices?.length) return
    setRows(prev => patchPendingBillsAfterPayment(prev, detail.updatedInvoices))
  }), [])

  // Refetch when returning to this tab and after any payment/save recorded elsewhere (balances and "paid" rows change).
  useEffect(() => {
    const refresh = () => load({ silent: true })
    window.addEventListener('focus', refresh)
    window.addEventListener('dataUpdated', refresh)
    window.addEventListener('paymentCreated', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('dataUpdated', refresh)
      window.removeEventListener('paymentCreated', refresh)
    }
  }, [load])

  return (
    <div className={`min-h-0 flex-1 overflow-y-auto ${mobilePageShellClass}`}>
      {/* One row: title, search, total due and the two page buttons. Press "Pay" on a row to record a payment. */}
      <CustomerPendingBillsTable
        rows={rows}
        loading={loading}
        error={error}
        onRetry={() => load()}
        leading={(
          <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[30px] xl:text-[34px]">Pending bills</h1>
        )}
        trailing={(
          <>
            <Link
              to="/payments?bulk=1"
              className="inline-flex min-h-[36px] items-center gap-2 whitespace-nowrap rounded-full bg-[rgba(118,118,128,0.12)] px-3.5 text-sm font-medium text-neutral-800 hover:bg-[rgba(118,118,128,0.2)]"
              title="Record payments for several customers in one batch"
            >
              <Layers className="h-4 w-4" aria-hidden />
              Bulk payment
            </Link>
            <button
              type="button"
              onClick={() => load()}
              className="inline-flex min-h-[36px] items-center gap-2 whitespace-nowrap rounded-full bg-[rgba(118,118,128,0.12)] px-3.5 text-sm font-medium text-neutral-800 hover:bg-[rgba(118,118,128,0.2)]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </button>
          </>
        )}
      />
    </div>
  )
}

export default PendingBillsPage