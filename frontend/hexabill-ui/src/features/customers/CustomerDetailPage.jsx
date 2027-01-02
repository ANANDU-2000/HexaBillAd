import { useState, useEffect } from 'react'
import { moneyText } from '../../components/ui/Money'
import { useParams, useNavigate, Link, useLocation } from 'react-router-dom'
import { ArrowLeft, Edit, Mail, Phone, MapPin, DollarSign, Calendar, FileText, TrendingUp, TrendingDown, RefreshCw, CreditCard, ShieldAlert } from 'lucide-react'
import { buildCustomerLedgerHref } from '../../utils/customerLedgerUrl'
import { formatCurrency, formatBalanceShort } from '../../utils/currency'
import toast from 'react-hot-toast'
import { customersAPI, legacyAPI } from '../../services/index'
import { LoadingCard } from '../../components/Loading'
import TableSkeleton from '../../components/ui/TableSkeleton'
import StatStrip from '../../components/ui/StatStrip'
import OverflowMenu from '../../components/ui/OverflowMenu'
import { localDateString } from '../../utils/dateFormat'
import { navigationUrl } from '../../utils/shopLocation'
import LegacyInvoiceDetailModal from '../../components/LegacyInvoiceDetailModal'
import EmptyState from '../../components/ui/EmptyState'
import RemindButton from './RemindButton'
import { useBranding } from '../../tenant/TenantBrandingContext'

const fcx = (v) => moneyText(formatCurrency(v))
const fbx = (v) => moneyText(formatBalanceShort(v))

const CustomerDetailPage = () => {
  const { id } = useParams()
  const { companyName } = useBranding()
  const navigate = useNavigate()
  const location = useLocation()
  const returnTo = location.pathname + location.search
  const [customer, setCustomer] = useState(null)
  const [ledger, setLedger] = useState([])
  const [loading, setLoading] = useState(true)
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [statementFrom, setStatementFrom] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 90)
    return localDateString(d)
  })
  const [statementTo, setStatementTo] = useState(() => localDateString(new Date()))
  const [statementDownloading, setStatementDownloading] = useState(false)
  const [legacyInvoices, setLegacyInvoices] = useState([])
  const [legacyLoading, setLegacyLoading] = useState(false)
  const [selectedLegacyInvoiceId, setSelectedLegacyInvoiceId] = useState(null)

  useEffect(() => {
    if (id) {
      loadCustomer()
      loadLedger()
      loadLegacyInvoices()
    }
  }, [id])

  const loadCustomer = async () => {
    try {
      setLoading(true)
      const response = await customersAPI.getCustomer(id)
      if (response.success && response.data) {
        setCustomer(response.data)
      } else {
        toast.error('Customer not found')
        navigate('/customers')
      }
    } catch (error) {
      console.error('Failed to load customer:', error)
      toast.error('Failed to load customer')
      navigate('/customers')
    } finally {
      setLoading(false)
    }
  }

  const loadLedger = async () => {
    try {
      setLedgerLoading(true)
      const response = await customersAPI.getCustomerLedger(id, {})
      if (response.success && response.data) {
        setLedger(response.data || [])
      } else {
        setLedger([])
      }
    } catch (error) {
      console.error('Failed to load ledger:', error)
      setLedger([])
    } finally {
      setLedgerLoading(false)
    }
  }

  const loadLegacyInvoices = async () => {
    try {
      setLegacyLoading(true)
      const res = await legacyAPI.getInvoices({ customerId: id, pageSize: 50 })
      if (res?.success && res.data) {
        setLegacyInvoices(res.data.items || [])
      }
    } catch (err) {
      console.warn('Could not load legacy invoices', err)
    } finally {
      setLegacyLoading(false)
    }
  }

  const handleSendStatement = async () => {
    if (!id) return
    if (!statementFrom || !statementTo) {
      toast.error('Please choose both dates for the statement.')
      return
    }
    if (statementFrom > statementTo) {
      toast.error('From date must be on or before To date.')
      return
    }
    try {
      setStatementDownloading(true)
      const blob = await customersAPI.getCustomerStatement(id, statementFrom, statementTo)
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `customer_statement_${id}_${statementFrom}_${statementTo}.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
      toast.success('Statement downloaded successfully')
    } catch (error) {
      console.error('Failed to download statement:', error)
      const msg = error?.response?.data?.message || 'Failed to download statement'
      toast.error(typeof msg === 'string' ? msg : 'Failed to download statement')
    } finally {
      setStatementDownloading(false)
    }
  }

  if (loading) {
    return (
      <div className="p-6">
        <TableSkeleton rows={8} />
      </div>
    )
  }

  if (!customer) {
    return (
      <div className="p-6">
        <div className="rounded-2xl bg-white shadow-card p-6">
          <p className="text-neutral-500">Customer not found</p>
          <Link to="/customers" className="text-primary-600 hover:underline mt-4 inline-block">
            Back to Customers
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => navigate(location.state?.returnTo || '/customers')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] max-md:hidden"
            aria-label="Go back"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[28px]">{customer.name}</h1>
            <p className="text-sm text-neutral-500">{[customer.phone, customer.trn ? `TRN ${customer.trn}` : null, customer.customerType].filter(Boolean).join(' · ') || 'Customer'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={buildCustomerLedgerHref({ customerId: customer.id, tab: 'payments', openPayment: true })}
            state={{ returnTo }}
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full border-0 bg-[rgba(118,118,128,0.12)] px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-[rgba(118,118,128,0.2)]"
          >
            <DollarSign className="h-4 w-4 mr-2 shrink-0" aria-hidden />
            Record payment
          </Link>
          <Link
            to={buildCustomerLedgerHref({ customerId: customer.id })}
            state={{ returnTo }}
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full border border-transparent bg-primary-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-primary-700"
          >
            <CreditCard className="h-4 w-4 mr-2 shrink-0" aria-hidden />
            Open ledger
          </Link>
          <RemindButton customer={customer} companyName={companyName} withLabel className="!min-h-[44px] !rounded-full !px-4 !text-sm" />
          <OverflowMenu
            label={`More actions for ${customer.name}`}
            items={[
              { label: 'Edit customer', icon: Edit, onClick: () => navigate(`/customers?edit=${customer.id}`) },
              { label: 'Overdue report', icon: FileText, onClick: () => navigate('/reports?tab=overdue') },
            ]}
          />
        </div>
      </div>

      {/* Balance first: what the customer owes leads the page */}
      <StatStrip
        items={[
          { label: (customer.balance || 0) < 0 ? 'Credit held' : 'Owes you', value: formatBalanceShort(customer.balance || 0), tone: (customer.balance || 0) > 0.005 ? 'warning' : undefined },
          { label: 'Unpaid bills', value: formatBalanceShort(customer.pendingBalance || 0), tone: (customer.pendingBalance || 0) > 0.005 ? 'warning' : undefined },
          { label: 'Total sales', value: formatCurrency(customer.totalSales || 0) },
          { label: 'Total payments', value: formatCurrency(customer.totalPayments || 0), tone: (customer.totalPayments || 0) > 0.005 ? 'positive' : undefined },
        ]}
      />

      {/* Account activity on the left, who the customer is on the right (stacked on smaller screens) */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
      {/* Transaction History */}
      <div className="min-w-0 bg-white rounded-2xl p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-neutral-900">Transaction History</h2>
          <button
            onClick={loadLedger}
            disabled={ledgerLoading}
            className="inline-flex items-center px-3 py-1.5 border border-neutral-300 rounded-md shadow-sm text-sm font-medium text-neutral-700 bg-white hover:bg-neutral-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${ledgerLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
        {ledgerLoading ? (
          <TableSkeleton rows={6} className="border-0 rounded-none" />
        ) : ledger.length === 0 ? (
          <EmptyState compact icon={FileText} title="No transactions found" />
        ) : (
          <>
          <div className="md:hidden space-y-3">
            {ledger.map((entry, index) => (
              <div key={index} className="rounded-lg border border-neutral-200 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-neutral-900">{entry.type}</p>
                    <p className="text-xs text-neutral-500">{new Date(entry.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                  </div>
                  <p className={`text-sm font-semibold tabular-nums ${entry.balance > 0 ? 'text-text-primary' : entry.balance < 0 ? 'text-accent' : 'text-neutral-900'}`}>
                    {fbx(entry.balance)}
                  </p>
                </div>
                <p className="text-sm text-neutral-700 break-words">{entry.reference || entry.remarks || '—'}</p>
                <div className="flex justify-between text-xs text-neutral-600">
                  <span>Debit {entry.debit > 0 ? formatCurrency(entry.debit) : '—'}</span>
                  <span className="text-accent">Credit {entry.credit > 0 ? formatCurrency(entry.credit) : '—'}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-200">
              <thead className="bg-neutral-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Date</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Type</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Reference</th>
                  <th className="hidden px-4 py-3 text-left text-xs font-medium text-neutral-500 lg:table-cell">Remarks</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Debit</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Credit</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Balance</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-neutral-200">
                {ledger.map((entry, index) => (
                  <tr key={index} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-900">
                      {new Date(entry.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-900">{entry.type}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-900">{entry.reference || '-'}</td>
                    <td className="hidden px-4 py-3 text-sm text-neutral-900 lg:table-cell">{entry.remarks || '-'}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-neutral-900">
                      {entry.debit > 0 ? fcx(entry.debit) : '-'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-success-fg">
                      {entry.credit > 0 ? fcx(entry.credit) : '-'}
                    </td>
                    <td className={`px-4 py-3 whitespace-nowrap text-sm text-right font-medium ${entry.balance > 0 ? 'text-text-primary' : entry.balance < 0 ? 'text-success-fg' : 'text-neutral-900'}`}>
                      {fbx(entry.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Customer Info Card */}
      <aside className="bg-white rounded-2xl p-5 xl:sticky xl:top-[calc(var(--hb-top)+1rem)]">
        <h2 className="text-[17px] font-semibold text-neutral-900 mb-3">Customer details</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 xl:grid-cols-1">
          <div>
            <label className="text-sm font-medium text-neutral-500">Phone</label>
            <div className="mt-1 flex items-center gap-2">
              <Phone className="h-4 w-4 text-slate-500" />
              <span className="text-sm text-neutral-900">{customer.phone || <span className="text-neutral-500">Not added</span>}</span>
            </div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Email</label>
            <div className="mt-1 flex items-center gap-2">
              <Mail className="h-4 w-4 text-slate-500" />
              <span className="text-sm text-neutral-900">{customer.email || <span className="text-neutral-500">Not added</span>}</span>
            </div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">TRN</label>
            <div className="mt-1 text-sm text-neutral-900">{customer.trn || <span className="text-neutral-500">Not added</span>}</div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Address</label>
            <div className="mt-1 flex items-center gap-2">
              <MapPin className="h-4 w-4 text-slate-500" />
              <span className="text-sm text-neutral-900">{customer.address || <span className="text-neutral-500">Not added</span>}</span>
            </div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Location</label>
            <div className="mt-1 text-sm text-neutral-900">{customer.location || <span className="text-neutral-500">Not added</span>}</div>
            {navigationUrl(customer.mainLatitude, customer.mainLongitude) && (
              <div className="mt-2 text-sm text-neutral-700">
                Shop location saved.{' '}
                <a href={navigationUrl(customer.mainLatitude, customer.mainLongitude)} target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">
                  Open in maps
                </a>
              </div>
            )}
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Customer type</label>
            <div className="mt-1 text-sm text-neutral-900">{customer.customerType || 'Credit'}</div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Payment terms</label>
            <div className="mt-1 text-sm text-neutral-900">{customer.paymentTerms || <span className="text-neutral-500">Not added</span>}</div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Credit limit</label>
            <div className="mt-1 text-sm text-neutral-900">{formatCurrency(customer.creditLimit || 0)}</div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Last activity</label>
            <div className="mt-1 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500" />
              <span className="text-sm text-neutral-900">
                {customer.lastActivity ? new Date(customer.lastActivity).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No activity'}
              </span>
            </div>
          </div>
          <div>
            <label className="text-sm font-medium text-neutral-500">Last Payment</label>
            <div className="mt-1 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500" />
              <span className="text-sm text-neutral-900">
                {customer.lastPaymentDate ? new Date(customer.lastPaymentDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No payments'}
              </span>
            </div>
          </div>
        </div>
      </aside>

      </div>
      {/* Statement PDF — date range + loading / error handled via toast + disabled state */}
      <div className="rounded-2xl bg-white shadow-card p-4 md:p-6">
        <h2 className="text-lg font-semibold text-neutral-900 mb-3">Account statement (PDF)</h2>
        <p className="text-sm text-neutral-600 mb-4">Pick the period, then download. Large ranges may take longer.</p>
        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">From</label>
            <input aria-label="From"
              type="date"
              value={statementFrom}
              onChange={(e) => setStatementFrom(e.target.value)}
              disabled={statementDownloading}
              className="block w-full sm:w-auto border border-neutral-300 rounded-md px-3 py-2 text-sm min-h-11 disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">To</label>
            <input aria-label="To"
              type="date"
              value={statementTo}
              onChange={(e) => setStatementTo(e.target.value)}
              disabled={statementDownloading}
              className="block w-full sm:w-auto border border-neutral-300 rounded-md px-3 py-2 text-sm min-h-11 disabled:opacity-50"
            />
          </div>
          <button
            type="button"
            onClick={handleSendStatement}
            disabled={statementDownloading}
            className="inline-flex items-center justify-center px-4 py-2 min-h-11 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Mail className="h-4 w-4 mr-2 shrink-0" />
            {statementDownloading ? 'Generating…' : 'Download statement'}
          </button>
        </div>
      </div>

      {/* Historical Starplus Legacy Archive (If Customer Has Migrated Bills) */}
      {legacyInvoices.length > 0 && (
        <div className="bg-white rounded-lg shadow-sm border border-warning-border p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-warning-fg" />
              <h2 className="text-lg font-semibold text-neutral-900">
                Historical Archive ({legacyInvoices.length} historical bills)
              </h2>
            </div>
            <Link
              to={`/billing-history?search=${encodeURIComponent(customer?.name || '')}`}
              className="text-xs font-medium text-primary-700 hover:underline"
            >
              View in full archive &rarr;
            </Link>
          </div>

          <div className="rounded-lg bg-warning-bg border border-warning-border p-3 text-xs text-warning-fg">
            <strong>Historical Reference Only:</strong> These invoices were issued by {legacyInvoices[0]?.legacyIssuer || 'the previous company'} before the move to HexaBill.
            The approved opening balance was carried over without re-issuing the historical tax invoices.
          </div>

          <div className="overflow-x-auto border border-neutral-200 rounded-lg">
            <table className="min-w-full divide-y divide-neutral-200 text-xs">
              <thead className="bg-neutral-50 text-neutral-600 font-semibold">
                <tr>
                  <th className="px-3 py-2 text-left">Inv #</th>
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-right">Historical Paid</th>
                  <th className="px-3 py-2 text-right">Outstanding</th>
                  <th className="px-3 py-2 text-center">Status</th>
                  <th className="px-3 py-2 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {legacyInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-neutral-50">
                    <td className="px-3 py-2 font-medium text-neutral-900">#{inv.legacyInvoiceNumber}</td>
                    <td className="px-3 py-2 text-neutral-600">{new Date(inv.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td className="px-3 py-2 text-right font-medium text-neutral-900">{fcx(inv.grandTotal)}</td>
                    <td className="px-3 py-2 text-right text-neutral-700 font-medium">{fcx(inv.paidAmount)}</td>
                    <td className={`px-3 py-2 text-right font-bold ${inv.outstandingCalculated > 0.005 ? 'text-neutral-900' : 'text-slate-500'}`}>
                      {inv.outstandingCalculated > 0.005 ? fcx(inv.outstandingCalculated) : 'AED 0.00'}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span className={`inline-flex px-1.5 py-0.5 rounded text-xs font-medium ${
 inv.outstandingCalculated <= 0.005 ? 'bg-emerald-100 text-emerald-800' : 'bg-warning-bg text-warning-fg'
 }`}>
                        {inv.outstandingCalculated <= 0.005 ? 'Paid' : 'Pending'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => setSelectedLegacyInvoiceId(inv.id)}
                        className="px-2 py-0.5 rounded text-xs font-semibold bg-warning-bg text-warning-fg border border-warning-border hover:bg-warning-border transition"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {selectedLegacyInvoiceId && (
        <LegacyInvoiceDetailModal
          invoiceId={selectedLegacyInvoiceId}
          isOpen={!!selectedLegacyInvoiceId}
          onClose={() => setSelectedLegacyInvoiceId(null)}
        />
      )}
    </div>
  )
}

export default CustomerDetailPage
