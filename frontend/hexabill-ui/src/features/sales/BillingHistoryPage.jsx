import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { askAgentItem } from '../assistant/askAgent'
import { isAssistantEnabled } from '../assistant/assistantDraft'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import {
  Eye,
  Download,
  Printer,
  RefreshCw,
  Wallet,
  Trash2,
  Edit,
  Lock
} from 'lucide-react'
import { TableSkeleton, ModernTable, Badge, Money, RowMenu, ListPage, ListToolbar, SearchField, Segmented, FilterSelect, FilterChip, ErrorState } from '../../components/ui'
import { useAuth } from '../../hooks/useAuth'
import { salesAPI, paymentsAPI, legacyAPI, settingsAPI } from '../../services/index'
import { canDeleteInvoices } from '../../utils/roles'
import { getSettingBool } from '../../utils/settingsKeys'
import { formatCurrency } from '../../utils/currency'
import { getInvoicePaymentBadge, isInvoiceFullySettled } from '../../utils/salePaymentSettlement'
import { historicalCollectionId } from '../../utils/customerBillRows'
import { useDebounce } from '../../hooks/useDebounce'
import toast from 'react-hot-toast'
import InvoicePreviewModal from '../../components/InvoicePreviewModal'
import ReceiptPreviewModal from '../../components/ReceiptPreviewModal'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import { useRequestControl } from '../../hooks/useRequestControl'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import LegacyInvoiceDetailModal from '../../components/LegacyInvoiceDetailModal'
import ChangeInvoiceNumberModal from './ChangeInvoiceNumberModal'
import { readBillingHistorySearchParams, syncBillingHistorySearchParams } from '../../utils/billingHistoryUrl'
import { PERIOD_PRESETS, resolvePeriod } from '../../utils/businessDateRange'
import { buildCustomerLedgerHref } from '../../utils/customerLedgerUrl'
import { onPaymentSaved } from '../../utils/paymentEventBus'
import { patchBillingHistoryAfterPayment } from '../../utils/paymentInvoiceSync'
import { useRememberChoice } from '../../hooks/useRememberChoice'

const STATUS_OPTIONS = [
  { id: 'all', label: 'Any status' },
  { id: 'paid', label: 'Paid' },
  { id: 'partial', label: 'Partial' },
  { id: 'unpaid', label: 'Unpaid' },
  { id: 'voided', label: 'Voided' }
]

const VOIDED_BADGE = { label: 'Voided', colorClass: 'bg-neutral-200 text-neutral-700 ring-1 ring-inset ring-neutral-300' }

// Where a Collect or Customer ledger action lands: a live sale id, or the negative id of a historical invoice.
const collectionTargetFor = (inv) => {
  if (inv.isLegacy) return historicalCollectionId(inv)
  if (inv.isDeleted || !inv.customerId) return undefined
  return isInvoiceFullySettled(toSale(inv)) ? undefined : inv.operatingSaleId
}

/** Shape an operating row so the existing sale helpers (badge, ledger, receipt) work unchanged. */
const toSale = (inv) => ({
  id: inv.operatingSaleId,
  invoiceNo: inv.invoiceNumber,
  customerId: inv.customerId,
  customerName: inv.customerName,
  grandTotal: inv.grandTotal,
  paidAmount: inv.paidAmount,
  paymentStatus: inv.paymentStatus
})

const rowBadge = (inv) => (inv.isDeleted ? VOIDED_BADGE : getInvoicePaymentBadge(toSale(inv)))

/**
 * Billing History: one list of every invoice this business can see, newest first.
 * Historical invoices brought over from the previous system sit in the same list, keep their
 * original number, date, amounts and issuer, and are read-only. Tenants without history simply
 * see their own invoices. The server enforces tenant scope; nothing here is tenant-specific.
 */
const BillingHistoryPage = () => {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const remember = useRememberChoice('billing')
  const initial = useMemo(() => readBillingHistorySearchParams(searchParams), []) // eslint-disable-line react-hooks/exhaustive-deps

  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState(false)
  const [rows, setRows] = useState([])
  // Confirmed payment updates the visible row before the list refetch.
  useEffect(() => onPaymentSaved((detail) => {
    if (!detail.updatedInvoices?.length) return
    setRows(prev => patchBillingHistoryAfterPayment(prev, detail.updatedInvoices))
  }), [])
  const [totalPages, setTotalPages] = useState(1)
  const [totalCount, setTotalCount] = useState(0)

  const [searchTerm, setSearchTerm] = useState(initial.search)
  const debouncedSearch = useDebounce(searchTerm, 300)
  const [currentPage, setCurrentPage] = useState(initial.page)
  const [pageSize, setPageSize] = useState(20)
  const [period, setPeriod] = useState(initial.period)
  const [customRange, setCustomRange] = useState({ from: initial.from, to: initial.to })
  const [status, setStatus] = useState(initial.status)
  const [sort, setSort] = useState(initial.sort)

  const [selectedSale, setSelectedSale] = useState(null)
  const [selectedInvoices, setSelectedInvoices] = useState([])
  const [saleToDelete, setSaleToDelete] = useState(null)
  const [showReceiptPreviewModal, setShowReceiptPreviewModal] = useState(false)
  const [receiptPreviewPaymentIds, setReceiptPreviewPaymentIds] = useState([])
  const [loadingReceiptSaleId, setLoadingReceiptSaleId] = useState(null)
  const [saleToRenumber, setSaleToRenumber] = useState(null)
  const [selectedLegacyInvoiceId, setSelectedLegacyInvoiceId] = useState(null)

  const role = user?.role?.toLowerCase()
  const isAdmin = role === 'admin' || role === 'owner'
  const canEdit = isAdmin
  // SuperAdmin owner-only delete rule: only an Admin login needs the lookup (Owner can always delete).
  const [deleteOwnerOnly, setDeleteOwnerOnly] = useState(false)
  useEffect(() => {
    if (role !== 'admin') return undefined
    let live = true
    settingsAPI.getSettings()
      .then((res) => { if (live) setDeleteOwnerOnly(getSettingBool(res?.data ?? res, 'INVOICE_DELETE_OWNER_ONLY')) })
      .catch(() => {}) // the API still refuses the delete; this only hides the menu item
    return () => { live = false }
  }, [role])
  const canDelete = canDeleteInvoices(user, deleteOwnerOnly)

  // Effective inclusive Dubai date range for the request.
  const range = useMemo(() => {
    if (period === 'custom') return customRange
    return resolvePeriod(period) || { from: '', to: '' }
  }, [period, customRange])

  const listRequest = useRequestControl()
  const fetchData = useCallback(async () => {
    if (range.from && range.to && range.from > range.to) {
      setListError(false)
      setRows([])
      setTotalCount(0)
      setTotalPages(1)
      setLoading(false)
      return
    }
    // P-01: a newer request aborts this one; only the latest response is applied.
    const ticket = listRequest.start()
    setLoading(true)
    setListError(false)
    try {
      const params = { page: currentPage, pageSize }
      const q = debouncedSearch.trim()
      if (q) params.search = q
      if (range.from) params.fromDate = range.from
      if (range.to) params.toDate = range.to
      if (status !== 'all') params.status = status
      if (sort !== 'newest') params.sort = sort
      const response = await legacyAPI.getUnifiedInvoices(params, { signal: ticket.signal, silent: true })
      if (!ticket.isCurrent()) return // a newer request superseded this one
      if (response?.success && response.data) {
        setRows(response.data.items || [])
        setTotalCount(response.data.totalCount || 0)
        setTotalPages(Math.max(1, response.data.totalPages || 1))
      } else {
        setListError(true)
      }
    } catch (error) {
      const kind = ticket.classify(error)
      if (kind === 'superseded') return
      if (kind === 'error') console.error('Error fetching billing history:', error)
      setListError(true)
    } finally {
      if (ticket.isCurrent()) setLoading(false)
      ticket.finish()
    }
  }, [currentPage, pageSize, debouncedSearch, range.from, range.to, status, sort])

  const fetchDataRef = useRef(fetchData)
  fetchDataRef.current = fetchData

  // State → URL (also strips the deprecated ?tab= on first render).
  const lastWrittenSearch = useRef(initial.search.trim())
  useEffect(() => {
    lastWrittenSearch.current = debouncedSearch.trim()
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      syncBillingHistorySearchParams(params, {
        search: debouncedSearch,
        page: currentPage,
        period,
        from: customRange.from,
        to: customRange.to,
        status,
        sort
      })
      return params
    }, { replace: true })
  }, [debouncedSearch, currentPage, period, customRange.from, customRange.to, status, sort, setSearchParams])

  // URL → state for Back/Forward and links into this page.
  useEffect(() => {
    const s = readBillingHistorySearchParams(searchParams)
    setCurrentPage((c) => (c === s.page ? c : s.page))
    setPeriod((p) => (p === s.period ? p : s.period))
    if (s.period === 'custom') {
      setCustomRange((r) => (r.from === s.from && r.to === s.to ? r : { from: s.from, to: s.to }))
    }
    setStatus((v) => (v === s.status ? v : s.status))
    setSort((v) => (v === s.sort ? v : s.sort))
    // Only adopt the URL search when it came from navigation, not from our own debounced write
    // (otherwise characters typed during the debounce window would be lost).
    if (s.search.trim() !== lastWrittenSearch.current) {
      lastWrittenSearch.current = s.search.trim()
      setSearchTerm(s.search)
    }
  }, [searchParams])

  useEffect(() => {
    fetchDataRef.current()
  }, [currentPage, pageSize, debouncedSearch, range.from, range.to, status, sort])

  // Selection is per page and only for current (operating) invoices.
  useEffect(() => {
    setSelectedInvoices([])
  }, [currentPage, pageSize, debouncedSearch, range.from, range.to, status, sort])

  const prevSearch = useRef(debouncedSearch)
  useEffect(() => {
    if (prevSearch.current !== debouncedSearch) {
      prevSearch.current = debouncedSearch
      setCurrentPage(1)
    }
  }, [debouncedSearch])

  useEffect(() => {
    const handleDataUpdate = () => fetchDataRef.current()
    window.addEventListener('dataUpdated', handleDataUpdate)
    return () => window.removeEventListener('dataUpdated', handleDataUpdate)
  }, [])

  const choosePeriod = (id) => {
    if (id === 'custom') {
      // Start the custom range from whatever is currently shown.
      setCustomRange({ from: range.from || '', to: range.to || '' })
    }
    setPeriod(id)
    setCurrentPage(1)
    remember({ period: id === 'custom' || id === 'all' ? '' : id })
  }

  const setCustomDate = (key, value) => {
    setPeriod('custom')
    setCustomRange((r) => ({ ...r, [key]: value }))
    setCurrentPage(1)
  }

  const clearFilters = () => {
    remember({ status: '', period: '' })
    setSearchTerm('')
    setPeriod('all')
    setCustomRange({ from: '', to: '' })
    setStatus('all')
    setSort('newest')
    setCurrentPage(1)
  }

  const hasFilters = !!searchTerm || period !== 'all' || status !== 'all' || sort !== 'newest'
  const rangeInvalid = !!(range.from && range.to && range.from > range.to)

  const billingReturnTo = location.pathname + location.search

  const openInvoice = (inv) => {
    if (inv.isLegacy) {
      setSelectedLegacyInvoiceId(inv.legacyInvoiceId)
    } else if (!inv.isDeleted) {
      setSelectedSale({ id: inv.operatingSaleId, invoiceNo: inv.invoiceNumber })
    }
  }

  const openCustomerLedger = (inv) => {
    if (!inv.customerId) {
      toast.error('This invoice has no customer ledger')
      return
    }
    const paymentTarget = collectionTargetFor(inv)
    navigate(
      buildCustomerLedgerHref({
        customerId: inv.customerId,
        recordPaymentSaleId: paymentTarget
      }),
      { state: { returnTo: billingReturnTo } }
    )
  }

  const handleEditSale = (inv) => {
    navigate(`/pos?editId=${inv.operatingSaleId}`, { state: { returnTo: billingReturnTo } })
  }

  // UI-STATES: the dialog stays open ("Working…") until the server answers; a failure is shown inside it.
  const handleConfirmDeleteSale = async () => {
    if (!saleToDelete) return
    const saleId = saleToDelete
    let response
    try {
      response = await salesAPI.deleteSale(saleId)
    } catch (error) {
      console.error('Failed to delete sale:', error)
      throw new Error(error?.response?.data?.message || 'The invoice may not have been deleted. Check the list before trying again.')
    }
    if (!response?.success) throw new Error(response?.message || 'The invoice was not deleted.')
    setSaleToDelete(null)
    toast.success('Invoice deleted', { id: 'invoice-delete', duration: 4000 })
    window.dispatchEvent(new CustomEvent('dataUpdated'))
    fetchDataRef.current()
  }

  const hasReceipt = (inv) => {
    if (inv.isLegacy || inv.isDeleted) return false
    const badge = getInvoicePaymentBadge(toSale(inv))
    return badge.label === 'Paid' || badge.label === 'Partial'
  }

  const handlePrintPaymentReceipt = async (inv) => {
    const saleId = inv.operatingSaleId
    if (!saleId || !hasReceipt(inv)) {
      toast.error('No payment receipt for unpaid invoices')
      return
    }
    try {
      setLoadingReceiptSaleId(saleId)
      toast.loading('Loading payment receipt...', { id: 'bh-receipt' })
      const response = await paymentsAPI.getInvoiceReceiptPaymentIds(saleId)
      if (!response?.success || !Array.isArray(response.data)) {
        throw new Error(response?.message || 'Invoice payments could not be loaded. Please try again.')
      }
      if (response.data.length === 0) {
        toast.error('No cleared incoming payments found for this invoice', { id: 'bh-receipt' })
        return
      }
      toast.dismiss('bh-receipt')
      setReceiptPreviewPaymentIds(response.data)
      setShowReceiptPreviewModal(true)
    } catch (error) {
      if (!error?._handledByInterceptor) {
        toast.error(error?.response?.data?.message || error?.message || 'Failed to load payment receipt', { id: 'bh-receipt' })
      } else {
        toast.dismiss('bh-receipt')
      }
    } finally {
      setLoadingReceiptSaleId(null)
    }
  }

  const selectableIds = rows.filter((r) => !r.isLegacy && !r.isDeleted).map((r) => r.operatingSaleId)
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedInvoices.includes(id))

  const toggleSelectInvoice = (saleId) => {
    setSelectedInvoices((prev) => (prev.includes(saleId) ? prev.filter((id) => id !== saleId) : [...prev, saleId]))
  }

  const toggleSelectAll = () => {
    setSelectedInvoices(allSelected ? [] : selectableIds)
  }

  const handleCombinedPdf = async () => {
    if (selectedInvoices.length === 0) {
      toast.error('Please select at least one invoice')
      return
    }
    try {
      toast.loading('Generating combined PDF...', { id: 'combined-pdf' })
      const blob = await salesAPI.getCombinedInvoicesPdf(selectedInvoices)
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      const today = new Date()
      const y = today.getFullYear()
      const m = String(today.getMonth() + 1).padStart(2, '0')
      const d = String(today.getDate()).padStart(2, '0')
      link.download = `Combined_Invoices_${y}-${m}-${d}.pdf`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
      toast.success(`Combined PDF generated for ${selectedInvoices.length} invoice(s)`, { id: 'combined-pdf', duration: 4000 })
      setSelectedInvoices([])
    } catch (error) {
      console.error('Failed to generate combined PDF:', error)
      toast.error('Could not export the invoices.', { id: 'combined-pdf' })
    }
  }

  const formatDate = (value) => {
    if (!value) return '—'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return '—'
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' })
  }


  const rowActions = (inv) => {
    const sale = toSale(inv)
    return [
      { label: inv.isLegacy ? 'View invoice & items' : 'View invoice', icon: Eye, hidden: !inv.isLegacy && inv.isDeleted, onClick: () => openInvoice(inv) },
      { label: 'Customer ledger', icon: Wallet, hidden: !inv.customerId, onClick: () => openCustomerLedger(inv) },
      askAgentItem({ kind: 'invoice', label: inv.invoiceNumber }, { hidden: !isAssistantEnabled(import.meta.env) || !inv.invoiceNumber }),
      { label: 'Print receipt', icon: Printer, hidden: !hasReceipt(inv), disabled: loadingReceiptSaleId === sale.id, onClick: () => handlePrintPaymentReceipt(inv) },
      { label: 'Edit invoice', icon: Edit, hidden: !canEdit || inv.isLegacy || inv.isDeleted, onClick: () => handleEditSale(inv) },
      { label: 'Delete invoice', icon: Trash2, hidden: !canDelete || inv.isLegacy || inv.isDeleted, danger: true, separatorBefore: true, onClick: () => setSaleToDelete(inv.operatingSaleId) }
    ]
  }

  const renderInvoiceNumber = (inv) => (
    <span className="flex min-w-0 max-w-full items-center gap-1">
      <span className="truncate">{inv.invoiceNumber}</span>
      {inv.isLegacy && (
        <Lock
          className="h-3 w-3 text-neutral-500"
          aria-label="Original invoice, read-only"
          title={`Original invoice${inv.legacyIssuer ? ` issued by ${inv.legacyIssuer}` : ''}. Read-only.`}
        />
      )}
    </span>
  )

  const PERIOD_LABELS = { today: 'Today', yesterday: 'Yesterday', week: 'This week', last30: 'Last 30 days', month: 'This month', lastMonth: 'Last month', custom: 'Custom dates' }
  const statusVariant = (label) => ({ Paid: 'success', Partial: 'warning' }[label] || 'neutral')
  const money = (v) => <Money value={v || 0} />

  const invoiceColumns = [
    {
      key: 'select',
      mobile: 'hidden',
      hideBelow: 'lg',
      width: '3rem',
      label: (
        <label className="-m-2 flex h-10 w-10 cursor-pointer items-center justify-center">
          <input type="checkbox" checked={allSelected} disabled={selectableIds.length === 0} onChange={toggleSelectAll} className="h-[18px] w-[18px] rounded-[5px] border-neutral-300 disabled:opacity-40" aria-label="Select all current invoices on this page" />
        </label>
      ),
      render: (inv) => (!inv.isLegacy && !inv.isDeleted ? (
        <label className="-m-2 flex h-10 w-10 cursor-pointer items-center justify-center" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={selectedInvoices.includes(inv.operatingSaleId)} onChange={() => toggleSelectInvoice(inv.operatingSaleId)} className="h-[18px] w-[18px] rounded-[5px] border-neutral-300" aria-label={`Select invoice ${inv.invoiceNumber}`} />
        </label>
      ) : null)
    },
    {
      key: 'invoiceNumber',
      label: 'Invoice',
      mobile: 'title',
      render: (inv) => (
        <div className="min-w-0 max-w-[8rem] xl:max-w-[11rem]" title={inv.invoiceNumber}>
          <span className={`block whitespace-nowrap font-medium ${inv.isDeleted ? 'text-neutral-500 line-through' : 'text-text-primary'}`}>{renderInvoiceNumber(inv)}</span>
          <div className="hidden md:block xl:hidden"><div className="text-[13px] text-neutral-500">{formatDate(inv.invoiceDate)}</div></div>
        </div>
      )
    },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (inv) => [inv.customerName || 'Cash customer', formatDate(inv.invoiceDate)].join(' · ') },
    { key: 'invoiceDate', label: 'Date', mobile: 'hidden', hideBelow: 'xl', width: '8.5rem', render: (inv) => <span className="whitespace-nowrap text-neutral-600">{formatDate(inv.invoiceDate)}</span> },
    { key: 'customerName', label: 'Customer', mobile: 'hidden', render: (inv) => <div className="max-w-[8rem] truncate whitespace-nowrap lg:max-w-[14rem] xl:max-w-[18rem] 2xl:max-w-[26rem]" title={inv.customerName || 'Cash customer'}>{inv.customerName || <span className="text-neutral-500">Cash customer</span>}</div> },
    { key: 'subtotal', label: 'Subtotal', align: 'right', hideBelow: '2xl', mobile: 'hidden', render: (inv) => <span className="text-neutral-600">{money(inv.subtotal)}</span> },
    { key: 'vatTotal', label: 'VAT', align: 'right', hideBelow: '2xl', mobile: 'hidden', render: (inv) => <span className="text-neutral-600">{money(inv.vatTotal)}</span> },
    { key: 'grandTotal', label: 'Total', align: 'right', mobile: 'trailing', render: (inv) => <span className="font-semibold">{money(inv.grandTotal)}</span> },
    { key: 'paidAmount', label: 'Paid', align: 'right', hideBelow: '2xl', mobile: 'hidden', render: (inv) => <span className="text-neutral-600">{money(inv.paidAmount)}</span> },
    {
      key: 'outstandingBalance',
      label: 'Outstanding',
      align: 'right',
      hideBelow: 'lg',
      mobile: 'hidden',
      render: (inv) => {
        const outstanding = inv.isDeleted ? 0 : (Number(inv.outstandingBalance) || 0)
        return <span className={outstanding > 0 ? 'font-medium text-text-primary' : 'text-neutral-500'}>{money(outstanding)}</span>
      }
    },
    {
      key: 'status',
      label: 'Status',
      mobile: 'trailingSub',
      width: '7.5rem',
      render: (inv) => {
        const badge = rowBadge(inv)
        return (
          <>
            <span className="md:hidden"><Badge variant={statusVariant(badge.label)} plain>{badge.label}</Badge></span>
            <span className="hidden md:inline-flex"><Badge variant={statusVariant(badge.label)} dot size="sm">{badge.label}</Badge></span>
          </>
        )
      }
    },
  ]

  const menuItemsFor = (inv, { withCollect }) => [
    { label: 'Collect payment', icon: Wallet, hidden: !(withCollect && collectionTargetFor(inv) !== undefined), onClick: () => openCustomerLedger(inv) },
    ...rowActions(inv),
  ]
  const renderInvoiceActions = (inv) => (
    <div className="flex items-center justify-end gap-1">
      {collectionTargetFor(inv) !== undefined && (
        <button type="button" onClick={() => openCustomerLedger(inv)} className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" aria-label={`Collect payment for invoice ${inv.invoiceNumber}`}>
          Collect
        </button>
      )}
      <RowMenu label={`More actions for invoice ${inv.invoiceNumber}`} items={menuItemsFor(inv, { withCollect: false })} />
    </div>
  )

  return (
    <div className="flex min-h-0 max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Billing History"
        count={loading && rows.length === 0 ? 'Loading…' : listError ? '' : `${totalCount.toLocaleString('en-US')} invoice${totalCount === 1 ? '' : 's'}`}
        notices={<LoadStatusNotice phase={listRequest.phase} onCancel={listRequest.cancel} onRetry={() => fetchDataRef.current()} />}
        actions={selectedInvoices.length > 0 ? (
          <button type="button" onClick={handleCombinedPdf} className="btn btn-primary">
            <Download className="h-4 w-4" aria-hidden />
            Combined PDF ({selectedInvoices.length})
          </button>
        ) : null}
        toolbar={(
          <form onSubmit={(e) => { e.preventDefault(); setCurrentPage(1); fetchDataRef.current() }}>
            <ListToolbar
              tabs={(
                <Segmented
                  label="Payment status"
                  value={status}
                  onChange={(v) => { setStatus(v); setCurrentPage(1); remember({ status: v === 'all' ? '' : v }) }}
                  options={STATUS_OPTIONS.map((o) => ({ value: o.id, label: o.id === 'all' ? 'All' : o.label }))}
                />
              )}
              search={<SearchField label="Search invoices" placeholder="Search invoice or customer" value={searchTerm} onChange={setSearchTerm} />}
              chips={(
                /* Phones fold the period menu away; from tablet width it is on screen, so the chip would repeat it. */
                <div className="flex shrink-0 gap-2 md:hidden">
                  <FilterChip active={period === 'today'} aria-pressed={period === 'today'} onClick={() => choosePeriod(period === 'today' ? 'all' : 'today')}>Today</FilterChip>
                </div>
              )}
              filters={(
                <>
                  <FilterSelect
                    label="Date period"
                    value={period === 'all' ? '' : period}
                    onChange={(v) => choosePeriod(v || 'all')}
                    options={[{ value: '', label: 'All time' }, ...PERIOD_PRESETS.filter((p) => p.id !== 'all').map((p) => ({ value: p.id, label: PERIOD_LABELS[p.id] || p.label }))]}
                  />
                  <FilterSelect
                    label="Sort"
                    value={sort === 'newest' ? '' : sort}
                    onChange={(v) => { setSort(v || 'newest'); setCurrentPage(1) }}
                    options={[{ value: '', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }]}
                  />
                  {period !== 'all' && period !== 'custom' && range.from && (
                    <span className="shrink-0 whitespace-nowrap text-[13px] tabular-nums text-neutral-500">
                      {range.from === range.to ? formatDate(range.from) : `${formatDate(range.from)} – ${formatDate(range.to)}`}
                    </span>
                  )}
                  {hasFilters && (
                    <button type="button" onClick={clearFilters} className="shrink-0 px-2 text-[14px] font-medium text-primary-600 hover:underline" aria-label="Clear filters">Clear</button>
                  )}
                </>
              )}
              end={(
                <button type="button" onClick={() => fetchDataRef.current()} aria-label="Refresh" title="Refresh" className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-600 hover:bg-black/[0.05] max-xl:h-10 max-xl:w-10">
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden />
                </button>
              )}
              below={period === 'custom' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="bh-from">From date</label>
                  <input id="bh-from" type="date" value={customRange.from} onChange={(e) => setCustomDate('from', e.target.value)} className="h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px]" />
                  <span className="text-[14px] text-neutral-500">to</span>
                  <label className="sr-only" htmlFor="bh-to">To date</label>
                  <input id="bh-to" type="date" value={customRange.to} onChange={(e) => setCustomDate('to', e.target.value)} className="h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px]" />
                  {rangeInvalid && <p className="basis-full text-[13px] text-error-fg">From date must be on or before To date.</p>}
                </div>
              ) : null}
            />
          </form>
        )}
      >
        {listError ? (
          <div className="shrink-0">
            <ErrorState title="Billing history could not be loaded" message="No totals are shown until it loads." onAction={() => fetchDataRef.current()} />
          </div>
        ) : loading && rows.length === 0 ? (
          <TableSkeleton rows={10} />
        ) : (
          <ModernTable
            highlightNew={false}
            fill
            stickyHeader
            mobileCards
            busy={loading && rows.length > 0}
            caption="Invoices"
            data={rows}
            columns={invoiceColumns}
            onRowClick={(inv) => { if (inv.isLegacy || !inv.isDeleted) openInvoice(inv) }}
            actions={renderInvoiceActions}
            mobileActions={(inv) => <RowMenu label={`Actions for invoice ${inv.invoiceNumber}`} items={menuItemsFor(inv, { withCollect: true })} />}
            totalCount={totalCount}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={(n) => setCurrentPage(n)}
            pageSize={pageSize}
            pageSizeOptions={[20, 50, 100]}
            onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1) }}
            emptyTitle="No invoices found"
            emptyDescription={hasFilters ? 'Try a different period, status or search.' : 'Create your first invoice from POS.'}
            emptyAction={hasFilters ? { label: 'Clear filters', onClick: clearFilters } : undefined}
          />
        )}
      </ListPage>

      {selectedSale && (
        <InvoicePreviewModal
          saleId={selectedSale.id}
          invoiceNo={selectedSale.invoiceNo}
          onInvoiceNumberChanged={() => fetchDataRef.current()}
          onClose={() => setSelectedSale(null)}
        />
      )}

      {selectedLegacyInvoiceId && (
        <LegacyInvoiceDetailModal
          invoiceId={selectedLegacyInvoiceId}
          isOpen
          onClose={() => setSelectedLegacyInvoiceId(null)}
        />
      )}

      <ReceiptPreviewModal
        paymentIds={receiptPreviewPaymentIds}
        isOpen={showReceiptPreviewModal}
        onClose={() => {
          setShowReceiptPreviewModal(false)
          setReceiptPreviewPaymentIds([])
        }}
      />

      <ChangeInvoiceNumberModal
        isOpen={!!saleToRenumber}
        sale={saleToRenumber}
        onClose={() => setSaleToRenumber(null)}
        onChanged={() => fetchDataRef.current()}
      />

      <ConfirmDangerModal
        isOpen={!!saleToDelete}
        onClose={() => setSaleToDelete(null)}
        onConfirm={handleConfirmDeleteSale}
        title="Delete invoice"
        message="This removes the invoice from active billing and balances, restores its stock and voids its payments. The invoice number is never reused and the record stays in the audit log. This cannot be undone from here."
        confirmLabel="Delete"
        requireTypedText="DELETE"
      />
    </div>
  )
}

export default BillingHistoryPage
