import { DatePresetChips } from '../../components/ui/DateRangeFilter'
import TableSkeleton from '../../components/ui/TableSkeleton'
import React, { useState, useEffect, useRef } from 'react'

import { statusTone } from '../../utils/statusTone'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import {
  Download,
  Filter,
  FileText,
  MessageCircle,
  Pencil,
  Banknote,
  Printer,
  Trash2,
  ChevronDown
} from 'lucide-react'
import { formatCurrency, formatBalance } from '../../utils/currency'
import toast from 'react-hot-toast'
import { mobileFormFieldClass, mobilePageShellClass, mobileFilterGridClass } from '../../components/tallyFormClasses'
import { mobilePageTitleClass, MobileActionStrip } from '../../components/mobilePageUi'
import { Input, Select } from '../../components/Form'
import PaymentModal from '../../components/PaymentModal'
import EditPaymentModal from '../../components/EditPaymentModal'
import ReceiptPreviewModal from '../../components/ReceiptPreviewModal'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import { reportsAPI, adminAPI, salesAPI, customersAPI, paymentsAPI } from '../../services/index'
import { getWhatsAppShareUrl } from '../../utils/whatsapp'
import { getApiBaseUrl } from '../../services/apiConfig'
import { useAuth } from '../../hooks/useAuth'
import { isAdminOrOwner, canManagePayments } from '../../utils/roles'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { readSalesLedgerStateFromParams, syncSalesLedgerSearchParams } from '../../utils/salesLedgerUrl'
import { canReceivePaymentReceipt, receiptIneligibilityReason } from '../../utils/receiptEligibility'
import { buildSalesLedgerKpis } from '../../utils/salesLedgerKpis'
import { onPaymentSaved } from '../../utils/paymentEventBus'
import { patchSalesLedgerAfterPayment } from '../../utils/paymentInvoiceSync'
import { useRequestControl } from '../../hooks/useRequestControl'
import LoadStatusNotice from '../../components/LoadStatusNotice'

// Literal class names so Tailwind keeps them in the build.
const SALES_KPI_ACCENT = {
  primary: '',
  emerald: '',
  rose: '',
  amber: '',
  teal: '',
  violet: '',
  slate: '',
}

const SHOW_FILTERS_KEY = 'hexabill_sales_ledger_show_filters'
const NARROW_QUERY = '(max-width: 639.98px)'

/** True below Tailwind `sm` (640px); phones collapse the date/filter block by default. */
function useIsNarrow () {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(NARROW_QUERY).matches
  const [narrow, setNarrow] = useState(get)
  useEffect(() => {
    if (!window.matchMedia) return undefined
    const mq = window.matchMedia(NARROW_QUERY)
    const on = () => setNarrow(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return narrow
}
const SORT_ORDER_KEY = 'hexabill_sales_ledger_sort_order'

/** Canonical row type for filter/sort (API may send Type/type or different casing). */
function normalizeLedgerRowType(raw) {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'sale') return 'Sale'
  if (s === 'payment') return 'Payment'
  if (s === 'return') return 'Return'
  return ''
}

/** Payment rows share saleId with the invoice; keys must be unique per row (React reconciliation). */
function ledgerRowKey(entry, idx) {
  const t = normalizeLedgerRowType(entry.type)
  if (t === 'Payment' && entry.paymentId) return `pay-${entry.paymentId}`
  if (t === 'Sale' && entry.saleId) return `sale-${entry.saleId}`
  if (t === 'Return' && entry.returnId != null) return `ret-${entry.returnId}`
  if (entry.paymentId) return `pay-${entry.paymentId}`
  if (entry.saleId) return `sale-${entry.saleId}`
  if (entry.returnId != null) return `ret-${entry.returnId}`
  return `row-${idx}`
}

function timeMs(d) {
  const n = new Date(d).getTime()
  return Number.isFinite(n) ? n : 0
}

/** Settlement tolerance aligned with backend (AED). */
const LEDGER_PENDING_EPS = 0.05

/** Days since invoice date for unpaid sale rows (null if not applicable). */
function getSaleDaysOutstanding(entry) {
  if (normalizeLedgerRowType(entry.type) !== 'Sale') return null
  const pending = Number(entry.realPending) || 0
  if (pending <= LEDGER_PENDING_EPS) return null
  const d = new Date(entry.date)
  if (!Number.isFinite(d.getTime())) return null
  d.setHours(0, 0, 0, 0)
  const t = new Date()
  t.setHours(0, 0, 0, 0)
  return Math.max(0, Math.floor((t - d) / 86400000))
}

/** Overdue = outstanding balance and invoice not from today (previous calendar days). */
function isSaleOverdueForFilter(entry) {
  const days = getSaleDaysOutstanding(entry)
  return days != null && days >= 1
}

function primarySortId(e) {
  const t = normalizeLedgerRowType(e.type)
  if (t === 'Sale') return Number(e.saleId) || 0
  if (t === 'Payment') return Number(e.paymentId) || 0
  if (t === 'Return') return Number(e.returnId) || 0
  return Math.max(
    Number(e.saleId) || 0,
    Number(e.paymentId) || 0,
    Number(e.returnId) || 0
  )
}

/** Max sale/payment/return id on a row (one type is usually set per row). */
function rowActivityId(e) {
  return Math.max(
    Number(e.saleId) || 0,
    Number(e.paymentId) || 0,
    Number(e.returnId) || 0
  )
}

function maxActivityIdInGroup(rows) {
  return rows.reduce((m, e) => Math.max(m, primarySortId(e)), 0)
}

function minActivityIdInGroup(rows) {
  const ids = rows.map(primarySortId).filter((id) => id > 0)
  return ids.length ? Math.min(...ids) : 0
}

/** Group by customer; order blocks by latest/earliest activity; sort lines within block. Keeps subtotal rows valid. */
function sortLedgerForDisplay(entries, order) {
  if (!entries || entries.length === 0) return []
  const byCustomer = new Map()
  for (const e of entries) {
    const name = e.customerName || 'Cash Customer'
    if (!byCustomer.has(name)) byCustomer.set(name, [])
    byCustomer.get(name).push(e)
  }

  const typeRank = (t) => {
    const n = normalizeLedgerRowType(t)
    if (n === 'Sale') return 0
    if (n === 'Return') return 1
    return 2
  }

  const compareLines = (a, b, mult) => {
    const da = timeMs(a.date)
    const db = timeMs(b.date)
    if (da !== db) return mult * (da - db)
    const ta = typeRank(a.type)
    const tb = typeRank(b.type)
    if (ta !== tb) return mult * (ta - tb)
    const c = String(a.invoiceNo || '').localeCompare(String(b.invoiceNo || ''), undefined, { numeric: true })
    if (c !== 0) return mult * c
    const ida = primarySortId(a)
    const idb = primarySortId(b)
    return mult * (ida - idb)
  }

  const mult = order === 'newest' ? -1 : 1
  for (const arr of byCustomer.values()) {
    arr.sort((a, b) => compareLines(a, b, mult))
  }

  const customerNames = [...byCustomer.keys()]
  customerNames.sort((a, b) => {
    const rowsA = byCustomer.get(a)
    const rowsB = byCustomer.get(b)
    const datesA = rowsA.map(e => timeMs(e.date)).filter((t) => t > 0)
    const datesB = rowsB.map(e => timeMs(e.date)).filter((t) => t > 0)
    const maxA = datesA.length ? Math.max(...datesA) : 0
    const maxB = datesB.length ? Math.max(...datesB) : 0
    const minA = datesA.length ? Math.min(...datesA) : 0
    const minB = datesB.length ? Math.min(...datesB) : 0
    if (order === 'newest') {
      if (maxB !== maxA) return maxB - maxA
      const idA = maxActivityIdInGroup(rowsA)
      const idB = maxActivityIdInGroup(rowsB)
      if (idB !== idA) return idB - idA
      return a.localeCompare(b)
    }
    if (minA !== minB) return minA - minB
    const minIdA = minActivityIdInGroup(rowsA)
    const minIdB = minActivityIdInGroup(rowsB)
    if (minIdA !== minIdB) return minIdA - minIdB
    return a.localeCompare(b)
  })

  const flat = []
  for (const name of customerNames) {
    flat.push(...byCustomer.get(name))
  }
  return flat
}

/** Global invoice order when Type = Sale only: one timeline for all customers (newest at top). */
function sortFlatSalesLedger(entries, order) {
  if (!entries || entries.length === 0) return []
  const copy = [...entries]
  const mult = order === 'newest' ? -1 : 1
  copy.sort((a, b) => {
    const da = timeMs(a.date)
    const db = timeMs(b.date)
    if (da !== db) return mult * (da - db)
    const ida = Number(a.saleId) || 0
    const idb = Number(b.saleId) || 0
    if (ida !== idb) return mult * (ida - idb)
    const inv = String(a.invoiceNo || '').localeCompare(String(b.invoiceNo || ''), undefined, { numeric: true })
    if (inv !== 0) return mult * inv
    return mult * String(a.customerName || '').localeCompare(String(b.customerName || ''))
  })
  return copy
}

const SalesLedgerPage = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const canEditPayments = canManagePayments(user)
  const { branches, routes } = useBranchesRoutes()
  const [loading, setLoading] = useState(true)
  const [ledgerLoadFailed, setLedgerLoadFailed] = useState(false)
  const ledgerRequest = useRequestControl()
  const getDefaultDateRange = () => {
    const today = new Date()
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
    const localDateString = (date) => {
      const y = date.getFullYear()
      const m = String(date.getMonth() + 1).padStart(2, '0')
      const d = String(date.getDate()).padStart(2, '0')
      return `${y}-${m}-${d}`
    }
    return {
      from: localDateString(firstDayOfMonth),
      to: localDateString(today)
    }
  }
  const [dateRange, setDateRange] = useState(() => {
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    if (fromParam && toParam) return { from: fromParam, to: toParam }
    return { from: '', to: '' }
  })
  const [filters, setFilters] = useState(() => ({
    date: searchParams.get('date') || '',
    name: searchParams.get('name') || '',
    type: searchParams.get('type') || '',
    status: searchParams.get('status') || '',
    invoiceNo: searchParams.get('invoiceNo') || '',
    branchId: searchParams.get('branchId') || '',
    routeId: searchParams.get('routeId') || '',
    staffId: searchParams.get('staffId') || '',
    realPendingMin: searchParams.get('realPendingMin') || '',
    realPendingMax: searchParams.get('realPendingMax') || '',
    realGotPaymentMin: searchParams.get('realGotPaymentMin') || '',
    realGotPaymentMax: searchParams.get('realGotPaymentMax') || ''
  }))
  const [reportData, setReportData] = useState({
    salesLedger: [],
    salesLedgerSummary: null
  })

  // A confirmed payment updates this page in the same frame; the page callback then reconciles.
  useEffect(() => onPaymentSaved((detail) => {
    if (!detail.updatedInvoices?.length) return
    setReportData(prev => ({
      ...prev,
      salesLedger: patchSalesLedgerAfterPayment(prev.salesLedger, detail.updatedInvoices, detail.customer)
    }))
  }), [])
  const [routesForBranch, setRoutesForBranch] = useState([]) // Routes for selected branch (filtered from context)
  const [staffUsers, setStaffUsers] = useState([])
  const isNarrow = useIsNarrow()
  const [showFilters, setShowFilters] = useState(() => {
    try {
      const v = localStorage.getItem(SHOW_FILTERS_KEY)
      return v === null ? false : v === 'true'
    } catch { return false }
  })
  // Day-to-day filters stay visible; branch/route/staff and the amount ranges are one tap away.
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false)
  const [sortOrder, setSortOrder] = useState(() => {
    const fromUrl = searchParams.get('sort')
    if (fromUrl === 'oldest' || fromUrl === 'newest') return fromUrl
    try {
      const v = localStorage.getItem(SORT_ORDER_KEY)
      if (v === 'oldest' || v === 'newest') return v
      return 'newest'
    } catch { return 'newest' }
  })
  const [sharingSaleId, setSharingSaleId] = useState(null)
  const [overdueOnly, setOverdueOnly] = useState(() => searchParams.get('overdue') === '1')
  const [paymentModal, setPaymentModal] = useState({ open: false, saleId: null, customerId: null })
  const [editingPayment, setEditingPayment] = useState(null)
  const [paymentToDelete, setPaymentToDelete] = useState(null)
  const [showReceiptPreviewModal, setShowReceiptPreviewModal] = useState(false)
  const [receiptPreviewPaymentIds, setReceiptPreviewPaymentIds] = useState([])
  const fetchSalesLedgerRef = useRef(null)

  // Sync date range, filters, sort, overdue to URL (replace so history does not balloon)
  useEffect(() => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      syncSalesLedgerSearchParams(params, {
        dateRange,
        overdueOnly,
        sortOrder,
        filters
      })
      return params
    }, { replace: true })
  }, [dateRange.from, dateRange.to, overdueOnly, sortOrder, filters, setSearchParams])

  // Browser Back/forward: restore applied filters from URL
  useEffect(() => {
    const parsed = readSalesLedgerStateFromParams(searchParams)
    if (parsed.dateRange) {
      setDateRange((d) => (
        d.from === parsed.dateRange.from && d.to === parsed.dateRange.to ? d : parsed.dateRange
      ))
    }
    setOverdueOnly((o) => (o === parsed.overdueOnly ? o : parsed.overdueOnly))
    if (parsed.sortOrder) {
      setSortOrder((s) => (s === parsed.sortOrder ? s : parsed.sortOrder))
    }
    setFilters((f) => {
      const same = Object.keys(parsed.filters).every(
        (k) => String(f[k] || '') === String(parsed.filters[k] || '')
      )
      return same ? f : { ...f, ...parsed.filters }
    })
  }, [searchParams])

  // Load staff users only (branches/routes from shared context)
  useEffect(() => {
    const load = async () => {
      try {
        if (isAdminOrOwner(user)) {
          const uRes = await adminAPI.getUsers().catch(() => ({ success: false }))
          if (uRes?.success && uRes?.data) {
            const items = Array.isArray(uRes.data) ? uRes.data : (uRes.data?.items || [])
            setStaffUsers(items.filter(u => (u.role || '').toLowerCase() === 'staff'))
          }
        } else if (user) {
          setStaffUsers([user])
        }
        // Auto-select first branch for staff when branches load (ensures data fetches, fixes "not updating" for staff)
        if (user && !isAdminOrOwner(user) && branches?.length > 0 && !filters.branchId) {
          const firstBranch = branches[0]
          const branchRoutes = (routes || []).filter(r => r.branchId === firstBranch.id)
          setFilters(prev => ({
            ...prev,
            branchId: String(firstBranch.id),
            routeId: branchRoutes.length > 0 ? String(branchRoutes[0].id) : prev.routeId,
            staffId: String(user.id)
          }))
        }
      } catch (_) { /* ignore */ }
    }
    load()
  }, [user, branches, routes, filters.branchId])

  // Filter routes by selected branch (branches/routes from context)
  useEffect(() => {
    if (!filters.branchId) {
      setRoutesForBranch(routes || [])
      return
    }
    const branchId = parseInt(filters.branchId, 10)
    setRoutesForBranch((routes || []).filter(r => r.branchId === branchId))
  }, [filters.branchId, routes])

  // A failed load is not "no transactions": say so and offer a retry, so an empty ledger is never mistaken for zero sales.
  const ledgerLoadFailedNotice = (
    <div role="alert" className="text-center">
      <p className="font-medium text-error-fg">The sales ledger could not be loaded.</p>
      <p className="mt-1 text-sm text-neutral-600">Nothing was changed. Check the connection and try again.</p>
      <button type="button" onClick={() => fetchSalesLedgerRef.current?.()} className="mt-3 min-h-11 rounded-lg border border-neutral-300 bg-white px-4 text-sm text-neutral-700 hover:bg-neutral-50">Try again</button>
    </div>
  )

  const fetchSalesLedger = async () => {
    // P-01: a newer filter aborts this call; only the latest response is applied.
    const ticket = ledgerRequest.start()
    setLoading(true)
    setLedgerLoadFailed(false)
    try {
      const params = {
        fromDate: dateRange.from,
        toDate: dateRange.to
      }
      if (filters.branchId) params.branchId = parseInt(filters.branchId, 10)
      if (filters.routeId) params.routeId = parseInt(filters.routeId, 10)
      if (filters.staffId) params.staffId = parseInt(filters.staffId, 10)
      if (filters.type) params.entryType = filters.type
      const ledgerResponse = await reportsAPI.getComprehensiveSalesLedger(params, { signal: ticket.signal })
      if (!ticket.isCurrent()) return

      if (ledgerResponse?.success && ledgerResponse?.data) {
        const entries = Array.isArray(ledgerResponse?.data?.entries) ? ledgerResponse.data.entries : []
        const summary = ledgerResponse.data.summary || {}

        const ledgerWithBalance = entries.map(entry => ({
          date: new Date(entry.date),
          type: normalizeLedgerRowType(entry.type ?? entry.Type),
          invoiceNo: entry.invoiceNo || '-',
          customerId: entry.customerId,
          customerName: entry.customerName || 'Cash Customer',
          paymentMode: entry.paymentMode || '-',
          // CRITICAL: Handle both camelCase and PascalCase from backend
          grandTotal: Number(entry.grandTotal || entry.GrandTotal || 0), // Full invoice amount
          paidAmount: Number(entry.paidAmount || entry.PaidAmount || 0), // Amount paid for invoice
          realPending: Number(entry.realPending || entry.RealPending || 0),
          realGotPayment: Number(entry.realGotPayment || entry.RealGotPayment || 0), // For sales: shows paidAmount, for payments: shows payment amount
          status: entry.status || 'Unpaid',
          paymentLineStatus: entry.paymentLineStatus ?? entry.PaymentLineStatus,
          isSettlementAdjustment: Boolean(entry.isSettlementAdjustment ?? entry.IsSettlementAdjustment),
          customerBalance: Number(entry.customerBalance || entry.CustomerBalance || 0),
          planDate: entry.planDate ? new Date(entry.planDate) : null,
          saleId: entry.saleId || entry.SaleId,
          paymentId: entry.paymentId || entry.PaymentId,
          returnId: entry.returnId ?? entry.ReturnId,
          vatTotal: Number(entry.vatTotal ?? entry.VatTotal ?? 0),
          subtotal: Number(entry.subtotal ?? entry.Subtotal ?? 0)
        }))

        setReportData({
          salesLedger: ledgerWithBalance,
          salesLedgerSummary: summary
        })
      } else {
        setReportData({ salesLedger: [], salesLedgerSummary: null })
      }
    } catch (error) {
      const kind = ticket.classify(error)
      if (kind === 'superseded') return
      if (kind === 'timedOut' || kind === 'cancelled') {
        setLedgerLoadFailed(true)
        setReportData({ salesLedger: [], salesLedgerSummary: null })
        return
      }
      console.error('Error loading sales ledger:', error)
      const msg = error?.response?.data?.message || 'Failed to load sales ledger'
      if (!error?._handledByInterceptor) toast.error(msg)
      setLedgerLoadFailed(true)
      setReportData({ salesLedger: [], salesLedgerSummary: null })
    } finally {
      if (ticket.isCurrent()) setLoading(false)
      ticket.finish()
    }
  }

  useEffect(() => {
    fetchSalesLedgerRef.current = fetchSalesLedger
  })

  // Refresh data when date range or server-side filters change (entryType = Type filter)
  useEffect(() => {
    fetchSalesLedger()
  }, [dateRange, filters.branchId, filters.routeId, filters.staffId, filters.type])
  
  // Client-side filters (date, name, type, status, invoiceNo) are applied in getFilteredLedger()
  // These don't require API refresh, but we should ensure filteredLedger updates when filters change

  useEffect(() => {
    const handleDataUpdate = () => fetchSalesLedgerRef.current?.()
    window.addEventListener('dataUpdated', handleDataUpdate)
    return () => window.removeEventListener('dataUpdated', handleDataUpdate)
  }, [])

  // Apply filters to sales ledger data
  const getFilteredLedger = () => {
    let filteredLedger = [...reportData.salesLedger]

    if (filters.date) {
      const filterDate = new Date(filters.date)
      filterDate.setHours(0, 0, 0, 0)
      const filterDateEnd = new Date(filterDate)
      filterDateEnd.setHours(23, 59, 59, 999)

      filteredLedger = filteredLedger.filter(entry => {
        const entryDate = new Date(entry.date)
        return entryDate >= filterDate && entryDate <= filterDateEnd
      })
    }

    if (filters.name) {
      const nameFilter = filters.name.toLowerCase()
      filteredLedger = filteredLedger.filter(entry =>
        (entry.customerName || '').toLowerCase().includes(nameFilter)
      )
    }

    if (filters.type) {
      const want = normalizeLedgerRowType(filters.type)
      if (want) {
        filteredLedger = filteredLedger.filter(
          (entry) => normalizeLedgerRowType(entry.type) === want
        )
      }
    }

    if (filters.status) {
      filteredLedger = filteredLedger.filter(entry => {
        const normalizeStatus = (status) => {
          if (!status || status === '-') return 'Unpaid'
          const statusUpper = status.toUpperCase()
          if (statusUpper === 'PAID' || statusUpper === 'CLEARED' || statusUpper === 'COMPLETED') return 'Paid'
          if (statusUpper === 'PARTIAL') return 'Partial'
          if (entry.type === 'Payment' && statusUpper === 'PENDING') return 'Pending'
          if (statusUpper === 'UNPAID' || statusUpper === 'PENDING' || statusUpper === 'DUE') return 'Unpaid'
          return status
        }

        const normalizedEntryStatus = normalizeStatus(entry.status)
        const normalizedFilterStatus = normalizeStatus(filters.status)

        return normalizedEntryStatus === normalizedFilterStatus
      })
    }

    if (filters.invoiceNo) {
      const invoiceFilter = filters.invoiceNo.toLowerCase()
      filteredLedger = filteredLedger.filter(entry =>
        (entry.invoiceNo || '').toLowerCase().includes(invoiceFilter)
      )
    }

    if (filters.branchId) {
      const bid = parseInt(filters.branchId, 10)
      if (!isNaN(bid)) {
        filteredLedger = filteredLedger.filter(entry => {
          const entryBranchId = entry.branchId || entry.branchID
          return entryBranchId !== null && entryBranchId !== undefined && parseInt(entryBranchId, 10) === bid
        })
      }
    }
    if (filters.routeId) {
      const rid = parseInt(filters.routeId, 10)
      if (!isNaN(rid)) {
        filteredLedger = filteredLedger.filter(entry => {
          const entryRouteId = entry.routeId || entry.routeID
          return entryRouteId !== null && entryRouteId !== undefined && parseInt(entryRouteId, 10) === rid
        })
      }
    }
    if (filters.staffId) {
      const sid = parseInt(filters.staffId, 10)
      if (!isNaN(sid)) {
        filteredLedger = filteredLedger.filter(entry => {
          const entryStaffId = entry.createdById || entry.createdBy || entry.staffId || entry.userId
          return entryStaffId !== null && entryStaffId !== undefined && parseInt(entryStaffId, 10) === sid
        })
      }
    }

    if (filters.realPendingMin) {
      const realPendingMin = parseFloat(filters.realPendingMin)
      filteredLedger = filteredLedger.filter(entry =>
        (entry.realPending || 0) >= realPendingMin
      )
    }
    if (filters.realPendingMax) {
      const realPendingMax = parseFloat(filters.realPendingMax)
      filteredLedger = filteredLedger.filter(entry =>
        (entry.realPending || 0) <= realPendingMax
      )
    }

    if (filters.realGotPaymentMin) {
      const realGotPaymentMin = parseFloat(filters.realGotPaymentMin)
      filteredLedger = filteredLedger.filter(entry =>
        (entry.realGotPayment || 0) >= realGotPaymentMin
      )
    }
    if (filters.realGotPaymentMax) {
      const realGotPaymentMax = parseFloat(filters.realGotPaymentMax)
      filteredLedger = filteredLedger.filter(entry =>
        (entry.realGotPayment || 0) <= realGotPaymentMax
      )
    }

    if (overdueOnly) {
      filteredLedger = filteredLedger.filter(isSaleOverdueForFilter)
    }

    return filteredLedger.map(entry => ({
      ...entry,
      balance: entry.customerBalance || 0
    }))
  }

  // Memoize filtered ledger to ensure it updates when filters or data change
  const filteredLedger = React.useMemo(() => {
    return getFilteredLedger()
  }, [reportData.salesLedger, filters.date, filters.name, filters.type, filters.status, filters.invoiceNo, filters.branchId, filters.routeId, filters.staffId, filters.realPendingMin, filters.realPendingMax, filters.realGotPaymentMin, filters.realGotPaymentMax, overdueOnly])
  
  const hasActiveFilters = overdueOnly || Object.values(filters).some(v => v !== '')
  const activeFilterCount = Object.values(filters).filter(v => v !== '').length + (overdueOnly ? 1 : 0)
  const clearAllFilters = () => {
    setFilters({
      date: '',
      name: '',
      type: '',
      status: '',
      invoiceNo: '',
      branchId: '',
      routeId: '',
      staffId: '',
      realPendingMin: '',
      realPendingMax: '',
      realGotPaymentMin: '',
      realGotPaymentMax: ''
    })
    setOverdueOnly(false)
    setShowAdvancedFilters(false)
  }
  const rangeLabel = dateRange.from && dateRange.to
    ? `${new Date(dateRange.from).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${new Date(dateRange.to).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`
    : 'Any date'

  // Sale-only: flat global timeline (newest invoices at top of whole list). Otherwise: grouped by customer + subtotals.
  const displayLedgerSorted = React.useMemo(() => {
    if (filters.type === 'Sale' && filteredLedger.length > 0) {
      return sortFlatSalesLedger(filteredLedger, sortOrder)
    }
    return sortLedgerForDisplay(filteredLedger, sortOrder)
  }, [filteredLedger, sortOrder, filters.type])

  const showGroupedSubtotals = filters.type !== 'Sale'

  const setSortOrderPersist = (next) => {
    setSortOrder(next)
    try { localStorage.setItem(SORT_ORDER_KEY, next) } catch (_) { }
  }

  // Pagination state
  const [displayLimit, setDisplayLimit] = useState(150) // Show first N entries by default
  const INITIAL_DISPLAY_LIMIT = 150
  const LOAD_MORE_INCREMENT = 100

  // Group entries by customer for subtotals
  const customerGroups = React.useMemo(() => {
    const groups = new Map()
    filteredLedger.forEach(entry => {
      const customerName = entry.customerName || 'Cash Customer'
      if (!groups.has(customerName)) {
        groups.set(customerName, [])
      }
      groups.get(customerName).push(entry)
    })
    return Array.from(groups.entries()).map(([customerName, entries]) => {
      // Sort entries by date to get the last balance
      const sortedEntries = [...entries].sort((a, b) => new Date(a.date) - new Date(b.date))
      const lastEntry = sortedEntries[sortedEntries.length - 1]
      
      // Calculate totals correctly
      const salesEntries = entries.filter(e => e.type === 'Sale')
      const paymentEntries = entries.filter(e => e.type === 'Payment')
      
      // Total sales = sum of all invoice amounts
      const totalSales = salesEntries.reduce((sum, e) => sum + (e.grandTotal || 0), 0)
      
      // Total payments = sum of payment entries only
      // Note: sales.paidAmount already includes payments, but payment entries are separate transactions
      // For accuracy, use payment entries' realGotPayment (actual payment amounts)
      const totalPayments = paymentEntries.reduce((sum, e) => sum + (e.realGotPayment || 0), 0)
      
      // Total pending = sum of unpaid amounts from sales (realPending field)
      const totalPending = salesEntries.reduce((sum, e) => sum + (e.realPending || 0), 0)
      
      // VAT: output VAT from sales minus returns for this customer
      const returnEntriesForCustomer = entries.filter(e => e.type === 'Return')
      const totalSalesVat = salesEntries.reduce((sum, e) => sum + (e.vatTotal || 0), 0)
      const totalReturnsVat = returnEntriesForCustomer.reduce((sum, e) => sum + (e.vatTotal || 0), 0)
      const totalVat = totalSalesVat - totalReturnsVat
      
      // Balance = use the last entry's customerBalance from backend (most accurate, already calculated correctly)
      // This ensures consistency with backend balance calculation
      const balance = lastEntry?.customerBalance ?? (totalSales - totalPayments)
      
      return {
        customerName,
        entries,
        subtotal: {
          totalSales,
          totalReturns: returnEntriesForCustomer.reduce((sum, e) => sum + (e.grandTotal || 0), 0),
          totalPayments,
          totalPending,
          totalInvoices: salesEntries.length,
          balance, // Use backend-calculated balance
          totalVat
        }
      }
    })
  }, [filteredLedger])

  // Check if customer filter is active (showing single customer)
  const isCustomerFiltered = filters.name && customerGroups.length === 1

  // Paginated entries with customer grouping (uses display sort order)
  const displayedLedger = React.useMemo(() => {
    return displayLedgerSorted.slice(0, displayLimit)
  }, [displayLedgerSorted, displayLimit])

  const hasMore = displayLedgerSorted.length > displayLimit
  const handleLoadMore = () => {
    setDisplayLimit(prev => prev + LOAD_MORE_INCREMENT)
  }

  // Reset pagination when filters or sort change
  React.useEffect(() => {
    setDisplayLimit(INITIAL_DISPLAY_LIMIT)
  }, [dateRange.from, dateRange.to, filters.branchId, filters.routeId, filters.staffId, filters.type, filters.status, filters.name, filters.invoiceNo, sortOrder])

  // Summary from filtered data only (PRODUCTION_MASTER_TODO #8): totals must match the displayed list.
  // Do not use reportData.salesLedgerSummary for UI totals — it is server summary for initial query only.
  const salesEntries = filteredLedger.filter((e) => normalizeLedgerRowType(e.type) === 'Sale')
  const returnEntries = filteredLedger.filter((e) => normalizeLedgerRowType(e.type) === 'Return')
  const paymentEntries = filteredLedger.filter((e) => normalizeLedgerRowType(e.type) === 'Payment')

  // CRITICAL CORRECTIONS - REAL DATA CALCULATIONS (from filteredLedger):
  // 1. Total Sales = Sum of GrandTotal from all sales (invoice amounts) - REAL BILL AMOUNTS
  const totalSales = salesEntries.reduce((sum, e) => sum + (e.grandTotal || 0), 0)

  // 1b. Total Returns (ERP)
  const totalReturns = returnEntries.reduce((sum, e) => sum + (e.grandTotal || 0), 0)
  const netSales = totalSales - totalReturns

  // 2. Total Paid Amount = ONLY from sales entries (paidAmount field)
  // CRITICAL: paidAmount on sales already includes all payments received for that invoice
  // We should NOT add payment entries separately to avoid double-counting
  // When type="Sale" is selected, payment entries should not be in the list anyway
  let totalPayments = salesEntries.reduce((sum, e) => sum + (e.paidAmount || 0), 0)

  // Only add payment entries if type filter is "Payment" only (not "Sale")
  // This ensures: Total Payments <= Total Sales (logically correct)
  if (filters.type === 'Payment' && paymentEntries.length > 0) {
    // When showing only payments, use payment amounts
    totalPayments = paymentEntries.reduce((sum, e) => sum + (e.realGotPayment || 0), 0)
  } else if (filters.type === '' && paymentEntries.length > 0) {
    // When showing both, use sales paidAmount (more accurate, already includes payments)
    // Don't double-count by adding payment entries
    totalPayments = salesEntries.reduce((sum, e) => sum + (e.paidAmount || 0), 0)
  }

  // 3. Real Pending = Sum of unpaid amounts (GrandTotal - PaidAmount) from sales only
  // This is the amount still owed on invoices
  const totalRealPending = salesEntries.reduce((sum, e) => sum + (e.realPending || 0), 0)

  // 4. Pending Balance = Total Sales - Total Returns - Total Payments (net outstanding)
  const pendingBalance = totalSales - totalReturns - totalPayments

  // Total Invoices = Count of sales entries (not transactions)
  const totalInvoices = salesEntries.length

  // 5. VAT (Gulf VAT reporting): output VAT from sales minus returns
  const totalSalesVat = salesEntries.reduce((sum, e) => sum + (e.vatTotal || 0), 0)
  const totalReturnsVat = returnEntries.reduce((sum, e) => sum + (e.vatTotal || 0), 0)
  const totalVat = totalSalesVat - totalReturnsVat

  const filteredSummary = {
    totalSales,
    totalReturns,
    netSales,
    totalPayments,
    totalRealPending,
    totalRealGotPayment: totalPayments,
    pendingBalance,
    totalInvoices,
    totalSalesVat,
    totalReturnsVat,
    totalVat
  }

  const goRecordPaymentForSale = (entry) => {
    if (normalizeLedgerRowType(entry.type) !== 'Sale' || !entry.saleId) {
      toast.error('Record payment is only available for invoices.')
      return
    }
    const pending = Number(entry.realPending) || 0
    if (pending <= LEDGER_PENDING_EPS) {
      toast.error('This invoice has no outstanding balance.')
      return
    }
    const cid = entry.customerId
    if (!cid) {
      toast.error('Record payment needs a linked customer. Use Customer Ledger or POS for this invoice.')
      return
    }
    // Stay on Sales Ledger — open payment modal in-place (avoids Customer Ledger search / back stack)
    setPaymentModal({ open: true, saleId: entry.saleId, customerId: cid })
  }

  const paymentFromLedgerEntry = (entry) => ({
    id: entry.paymentId,
    amount: entry.realGotPayment ?? entry.amount,
    paymentDate: entry.date,
    method: entry.paymentMode,
    mode: entry.paymentMode,
    reference: entry.reference || entry.remarks,
    ref: entry.reference || entry.remarks,
    invoiceNo: entry.invoiceNo,
    customerId: entry.customerId,
    customerName: entry.customerName,
    saleId: entry.saleId,
    status: entry.paymentLineStatus ?? '',
    isRefund: entry.isRefund ?? entry.IsRefund,
    saleReturnId: entry.saleReturnId ?? entry.SaleReturnId,
    isSettlementAdjustment: entry.isSettlementAdjustment ?? entry.IsSettlementAdjustment
  })

  const ledgerPaymentReceiptUi = (entry) => {
    const payment = paymentFromLedgerEntry(entry)
    const eligible = canReceivePaymentReceipt(payment)
    return {
      eligible,
      title: eligible ? 'Print payment receipt' : receiptIneligibilityReason(payment)
    }
  }

  const openPaymentReceipt = (paymentId) => {
    if (!paymentId) return
    const entry = reportData.salesLedger.find(
      (e) => normalizeLedgerRowType(e.type) === 'Payment' && Number(e.paymentId) === Number(paymentId)
    )
    if (entry) {
      const { eligible, title } = ledgerPaymentReceiptUi(entry)
      if (!eligible) {
        toast.error(title)
        return
      }
    }
    setReceiptPreviewPaymentIds([paymentId])
    setShowReceiptPreviewModal(true)
  }

  const handleEditLedgerPayment = (entry) => {
    if (!entry?.paymentId) return
    setEditingPayment(paymentFromLedgerEntry(entry))
  }

  const handleDeleteLedgerPayment = (entry) => {
    if (!entry?.paymentId) return
    setPaymentToDelete(paymentFromLedgerEntry(entry))
  }

  const confirmDeleteLedgerPayment = async () => {
    if (!paymentToDelete?.id) return
    try {
      toast.loading('Deleting payment...', { id: 'sl-delete-payment' })
      const response = await paymentsAPI.deletePayment(paymentToDelete.id)
      if (response?.success) {
        toast.success('Payment deleted successfully', { id: 'sl-delete-payment' })
        setPaymentToDelete(null)
        fetchSalesLedgerRef.current?.()
        window.dispatchEvent(new CustomEvent('dataUpdated'))
      } else {
        toast.error(response?.message || 'Failed to delete payment', { id: 'sl-delete-payment' })
      }
    } catch (error) {
      if (!error?._handledByInterceptor) {
        toast.error(error?.response?.data?.message || 'Failed to delete payment', { id: 'sl-delete-payment' })
      }
    }
  }

  const handleShareInvoiceWhatsApp = async (entry) => {
    if (entry.type !== 'Sale' || !entry.saleId) return
    setSharingSaleId(entry.saleId)
    try {
      let phone = null
      if (entry.customerId) {
        try {
          const custRes = await customersAPI.getCustomer(entry.customerId)
          const cust = custRes?.data ?? custRes
          phone = cust?.phone ?? null
        } catch (_) { /* ignore */ }
      }
      const blob = await salesAPI.getInvoicePdf(entry.saleId, { layout: 'full' })
      if (blob) {
        const url = window.URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `Invoice_${entry.invoiceNo || entry.saleId}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
        window.URL.revokeObjectURL(url)
      }
      const dateStr = new Date(entry.date).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
      const message = `Invoice ${entry.invoiceNo || entry.saleId}\nCustomer: ${entry.customerName || 'N/A'}\nDate: ${dateStr}\nTotal: ${formatCurrency(entry.grandTotal || 0)}\n\nPlease find the invoice attached.`
      const whatsappUrl = getWhatsAppShareUrl(message, phone)
      window.open(whatsappUrl, '_blank')
    } catch (err) {
      console.error('Share invoice WhatsApp:', err)
      if (!err?._handledByInterceptor) toast.error('Failed to prepare invoice for WhatsApp')
    } finally {
      setSharingSaleId(null)
    }
  }

  const handleExport = async () => {
    try {
      toast.loading('Generating PDF...')
      const API_BASE_URL = getApiBaseUrl()

      // Mirror on-screen filters + sort (same parity as Excel / displayLedgerSorted)
      const params = new URLSearchParams({
        fromDate: dateRange.from,
        toDate: dateRange.to,
        sortOrder: sortOrder || 'newest'
      })
      if (filters.type) {
        params.append('type', filters.type)
        params.append('entryType', filters.type)
      }
      if (filters.status) params.append('status', filters.status)
      if (filters.name) params.append('name', filters.name)
      if (filters.invoiceNo) params.append('invoiceNo', filters.invoiceNo)
      if (filters.branchId) params.append('branchId', filters.branchId)
      if (filters.routeId) params.append('routeId', filters.routeId)
      if (filters.staffId) params.append('staffId', filters.staffId)
      if (filters.realPendingMin) params.append('realPendingMin', filters.realPendingMin)
      if (filters.realPendingMax) params.append('realPendingMax', filters.realPendingMax)
      if (filters.realGotPaymentMin) params.append('realGotPaymentMin', filters.realGotPaymentMin)
      if (filters.realGotPaymentMax) params.append('realGotPaymentMax', filters.realGotPaymentMax)
      if (overdueOnly) params.append('overdue', '1')

      const response = await fetch(
        `${API_BASE_URL}/reports/sales-ledger/export/pdf?${params.toString()}`,
        {
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          }
        }
      )

      if (response.ok) {
        const blob = await response.blob()
        const url = window.URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        const fileName = filters.type
          ? `sales_ledger_${filters.type.toLowerCase()}_${dateRange.from}_${dateRange.to}.pdf`
          : `sales_ledger_${dateRange.from}_${dateRange.to}.pdf`
        a.download = fileName
        document.body.appendChild(a)
        a.click()
        a.remove()
        window.URL.revokeObjectURL(url)
        toast.dismiss()
        toast.success('PDF exported successfully!')
      } else {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.message || 'Failed to export PDF')
      }
    } catch (error) {
      console.error('Failed to export PDF:', error)
      toast.dismiss()
      if (!error?._handledByInterceptor) toast.error('Could not export the sales ledger.')
    }
  }

  const stickyActionTh = 'sticky right-0 z-30 bg-neutral-100 shadow-[-8px_0_12px_-4px_rgba(0,0,0,0.12)] border-l border-neutral-300'
  const stickyActionCell = (bgClass) =>
    `sticky right-0 z-20 border-l border-neutral-200 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.1)] px-1 lg:px-2 py-1.5 lg:py-2 whitespace-nowrap text-center ${bgClass}`

  const handleExportExcel = () => {
    if (filteredLedger.length === 0) {
      toast.error('No data to export')
      return
    }
    try {
      const headers = ['Date', 'Type', 'Invoice No', 'Customer', 'Payment Mode', 'Bill Amount', 'VAT', 'Paid Amount', 'Returns', 'Pending', 'Days overdue', 'Status', 'Balance']
      const rows = displayLedgerSorted.map(entry => {
        const dateStr = new Date(entry.date).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
        const billAmt = entry.type === 'Sale' ? (entry.grandTotal || 0) : entry.type === 'Payment' ? (entry.realGotPayment || 0) : 0
        const vatAmt = entry.type === 'Payment' ? 0 : (entry.vatTotal || 0)
        const paidAmt = entry.type === 'Sale' ? (entry.paidAmount || 0) : entry.type === 'Payment' ? (entry.realGotPayment || 0) : 0
        const pending = entry.type === 'Sale' ? (entry.realPending || 0) : 0
        const daysOd = getSaleDaysOutstanding(entry)
        return [
          dateStr,
          entry.type || '',
          entry.invoiceNo || '-',
          entry.customerName || 'Cash Customer',
          entry.paymentMode || '-',
          billAmt.toFixed(2),
          vatAmt.toFixed(2),
          paidAmt.toFixed(2),
          (entry.type === 'Return' ? (entry.grandTotal || 0) : 0).toFixed(2),
          pending.toFixed(2),
          daysOd == null ? '' : String(daysOd),
          entry.status || 'Unpaid',
          (entry.type === 'Sale' ? (entry.realPending ?? 0) : (entry.customerBalance ?? 0)).toFixed(2)
        ]
      })
      const csvContent = [headers.join(','), ...rows.map(row => row.map(cell => `"${cell}"`).join(','))].join('\n')
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `sales_ledger_${dateRange.from}_${dateRange.to}.csv`
      link.style.visibility = 'hidden'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      toast.success('Excel exported successfully!')
    } catch (error) {
      console.error('Export error:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to export Excel')
    }
  }

  return (
    <div className={`flex flex-col flex-1 min-h-0 ${mobilePageShellClass} overflow-y-auto overscroll-contain lg:overflow-hidden bg-neutral-50`} data-testid="sales-ledger-scroll">
      {/* Header — full width, filters horizontal, export right */}
      <div className="flex-shrink-0 bg-white border-b border-neutral-200 px-2 sm:px-4 lg:px-6 py-2 md:py-3">
        <h1 className={`${mobilePageTitleClass} mb-2`}>Sales Ledger</h1>
        {isNarrow && !showFilters && (
          <button
            type="button"
            onClick={() => {
              setShowFilters(true)
              try { localStorage.setItem(SHOW_FILTERS_KEY, 'true') } catch (_) { }
            }}
            aria-expanded={false}
            aria-label="Show date range and filters"
            className={`mb-2 flex w-full min-h-11 items-center gap-2 rounded-lg border px-3 text-sm ${hasActiveFilters ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-neutral-300 bg-white text-neutral-700'}`}
          >
            <Filter className="h-4 w-4 shrink-0" />
            <span className="shrink-0 font-semibold">Filters</span>
            <span className="truncate text-xs text-neutral-500">{rangeLabel}</span>
            {hasActiveFilters && <span className="ml-auto shrink-0 rounded-full bg-primary-600 px-2 py-0.5 text-xs font-medium text-white">Filtered</span>}
          </button>
        )}
        {(!isNarrow || showFilters) && <div className={`${mobileFilterGridClass} mb-2 md:hidden`}>
          <input
            type="date"
            value={dateRange.from}
            onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
            aria-label="From date"
            className={`${mobileFormFieldClass} min-w-0 px-1.5 text-base tabular-nums [&::-webkit-calendar-picker-indicator]:ml-0.5 [&::-webkit-calendar-picker-indicator]:shrink-0`}
          />
          <input
            type="date"
            value={dateRange.to}
            onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
            aria-label="To date"
            className={`${mobileFormFieldClass} min-w-0 px-1.5 text-base tabular-nums [&::-webkit-calendar-picker-indicator]:ml-0.5 [&::-webkit-calendar-picker-indicator]:shrink-0`}
          />
        </div>}
        <MobileActionStrip className="md:flex-nowrap md:overflow-x-auto">
            <div className="hidden md:flex md:flex-nowrap items-center gap-1.5 sm:gap-2 min-w-0 overflow-x-auto">
              <input aria-label="Date"
                type="date"
                value={dateRange.from}
                onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
                className={`${mobileFormFieldClass} hidden xl:block xl:min-h-0 xl:py-1.5 xl:text-xs xl:w-36`}
              />
              <input aria-label="Date"
                type="date"
                value={dateRange.to}
                onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
                className={`${mobileFormFieldClass} hidden xl:block xl:min-h-0 xl:py-1.5 xl:text-xs xl:w-36`}
              />
            </div>              <button
                type="button"
                onClick={() => setOverdueOnly((v) => !v)}
                className={`inline-flex items-center justify-center gap-1 shrink-0 min-h-10 md:min-h-8 px-2.5 border rounded-lg text-xs font-medium whitespace-nowrap ${overdueOnly ? 'bg-warning-fg text-white border-warning' : 'bg-white text-neutral-700 hover:bg-neutral-50'}`}
                title="Show only overdue invoices (unpaid balance, invoice date before today)"
              >
                Overdue
              </button>
            <div className="flex shrink-0 rounded-lg border border-neutral-300 overflow-hidden text-xs font-medium" role="group" aria-label="Sort order">
              <button
                type="button"
                onClick={() => setSortOrderPersist('newest')}
                title="Sorted by latest customer activity"
                className={`min-h-10 md:min-h-8 px-2.5 ${sortOrder === 'newest' ? 'bg-primary-600 text-white' : 'bg-white text-neutral-700 hover:bg-neutral-50'}`}
              >
                Newest
              </button>
              <button
                type="button"
                onClick={() => setSortOrderPersist('oldest')}
                className={`min-h-10 md:min-h-8 px-2.5 border-l border-neutral-300 ${sortOrder === 'oldest' ? 'bg-primary-600 text-white' : 'bg-white text-neutral-700 hover:bg-neutral-50'}`}
              >
                Oldest
              </button>
            </div>
            <button
              onClick={() => {
                const next = !showFilters
                setShowFilters(next)
                try { localStorage.setItem(SHOW_FILTERS_KEY, String(next)) } catch (_) { }
              }}
              aria-label={showFilters ? 'Hide filters' : 'Show filters'}
              aria-expanded={showFilters}
              className={`inline-flex items-center justify-center gap-1 shrink-0 min-h-10 md:min-h-8 px-2.5 border rounded-lg text-xs font-medium whitespace-nowrap ${hasActiveFilters ? 'border-primary-500 text-primary-700 bg-primary-50' : 'border-neutral-300 text-neutral-700 bg-white hover:bg-neutral-50'}`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Filters</span>
            </button>
            <button
              aria-label="Export Excel"
              onClick={handleExportExcel}
              className="inline-flex items-center justify-center gap-1 shrink-0 min-h-10 md:min-h-8 px-2.5 border rounded-lg text-xs font-medium whitespace-nowrap border-success text-success-fg hover:bg-success-bg"
            >
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">Excel</span>
            </button>
            <button
              onClick={handleExport}
              aria-label="Export PDF"
              className={`inline-flex items-center justify-center gap-1 shrink-0 min-h-10 md:min-h-8 px-2.5 border rounded-lg text-xs font-medium whitespace-nowrap border-primary-600 bg-primary-600 text-white hover:bg-primary-700`}
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">PDF</span>
            </button>
        </MobileActionStrip>
      </div>

      {/* Filters - Collapsible */}
      {showFilters && (
        <div className="flex-shrink-0 bg-neutral-50 border-b border-neutral-200 px-3 py-2">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-primary-600" />
              <h3 className="text-sm lg:text-base font-semibold text-neutral-900">Filters</h3>
              {hasActiveFilters && (
                <span className="rounded-full bg-primary-600 px-2 py-0.5 text-xs font-medium text-white">
                  {activeFilterCount} active
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowAdvancedFilters((v) => !v)}
                aria-expanded={showAdvancedFilters}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                {showAdvancedFilters ? 'Fewer filters' : 'More filters'}
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvancedFilters ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex min-h-8 items-center rounded-lg px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
                >
                  Clear all
                </button>
              )}
            </div>
          </div>
          {/* Date presets live here, not in the toolbar: no sideways scroller above the list. */}
          <div className="mb-3">
            <DatePresetChips from={dateRange.from} to={dateRange.to} onChange={(r) => setDateRange(r)} />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 lg:gap-3">
            <Input
              label="Date"
              type="date"
              value={filters.date}
              onChange={(e) => setFilters(prev => ({ ...prev, date: e.target.value }))}
            />
            <Input
              label="Customer Name"
              type="text"
              placeholder="Search..."
              value={filters.name}
              onChange={(e) => setFilters(prev => ({ ...prev, name: e.target.value }))}
            />
            <Select
              label="Type"
              options={[
                { value: '', label: 'All Types' },
                { value: 'Sale', label: 'Sale' },
                { value: 'Return', label: 'Return' },
                { value: 'Payment', label: 'Payment' }
              ]}
              value={filters.type}
              onChange={(e) => setFilters(prev => ({ ...prev, type: e.target.value }))}
            />
            <Select
              label="Status"
              options={[
                { value: '', label: 'All Status' },
                { value: 'Paid', label: 'Paid' },
                { value: 'Partial', label: 'Partial' },
                { value: 'Unpaid', label: 'Unpaid' }
              ]}
              value={filters.status}
              onChange={(e) => setFilters(prev => ({ ...prev, status: e.target.value }))}
            />
            <Input
              label="Invoice No"
              type="text"
              placeholder="Search..."
              value={filters.invoiceNo}
              onChange={(e) => setFilters(prev => ({ ...prev, invoiceNo: e.target.value }))}
            />
            {showAdvancedFilters && (
              <>
            {branches.length > 0 && (
              <Select
                label="Branch"
                options={[
                  ...(isAdminOrOwner(user) ? [{ value: '', label: 'All branches' }] : []),
                  ...branches.map(b => ({ value: String(b.id), label: b.name }))
                ]}
                value={filters.branchId}
                onChange={(e) => setFilters(prev => ({ ...prev, branchId: e.target.value, routeId: '' }))}
                disabled={!isAdminOrOwner(user) && branches.length === 1}
                className={(!isAdminOrOwner(user) && branches.length === 1) ? 'bg-neutral-100 text-neutral-500 cursor-not-allowed' : ''}
              />
            )}
            {(branches.length > 0 || filters.branchId) && (
              <Select
                label="Route"
                options={[
                  ...(isAdminOrOwner(user) ? [{ value: '', label: filters.branchId ? 'All routes' : 'Select branch first' }] : []),
                  ...(filters.branchId ? routesForBranch : []).map(r => ({ value: String(r.id), label: r.name }))
                ]}
                value={filters.routeId}
                onChange={(e) => setFilters(prev => ({ ...prev, routeId: e.target.value }))}
                disabled={!filters.branchId || (!isAdminOrOwner(user) && routesForBranch.length <= 1)}
                className={(!filters.branchId || (!isAdminOrOwner(user) && routesForBranch.length <= 1)) ? 'bg-neutral-100 text-neutral-500 cursor-not-allowed' : ''}
              />
            )}
            {staffUsers.length > 0 && (
              <Select
                label="Staff"
                options={[
                  ...(isAdminOrOwner(user) ? [{ value: '', label: 'All staff' }] : []),
                  ...staffUsers.map(u => ({ value: String(u.id), label: u.name || u.email || 'Staff' }))
                ]}
                value={filters.staffId}
                onChange={(e) => setFilters(prev => ({ ...prev, staffId: e.target.value }))}
                disabled={!isAdminOrOwner(user)}
                className={!isAdminOrOwner(user) ? 'bg-neutral-100 text-neutral-500 cursor-not-allowed' : ''}
              />
            )}
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-neutral-700 mb-1" title="Filter by unpaid invoice amount">Outstanding Balance (Min–Max)</label>
              <div className="flex gap-1">
                <Input
                  type="number"
                  placeholder="Min"
                  value={filters.realPendingMin}
                  onChange={(e) => setFilters(prev => ({ ...prev, realPendingMin: e.target.value }))}
                />
                <Input
                  type="number"
                  placeholder="Max"
                  value={filters.realPendingMax}
                  onChange={(e) => setFilters(prev => ({ ...prev, realPendingMax: e.target.value }))}
                />
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-neutral-700 mb-1" title="Filter by payment/received amount">Amount Received (Min–Max)</label>
              <div className="flex gap-1">
                <Input
                  type="number"
                  placeholder="Min"
                  value={filters.realGotPaymentMin}
                  onChange={(e) => setFilters(prev => ({ ...prev, realGotPaymentMin: e.target.value }))}
                />
                <Input
                  type="number"
                  placeholder="Max"
                  value={filters.realGotPaymentMax}
                  onChange={(e) => setFilters(prev => ({ ...prev, realGotPaymentMax: e.target.value }))}
                />
              </div>
            </div>
            </>
            )}
          </div>
        </div>
      )}

      {/* KPI strip: same filtered figures as the table footer. Phones scroll it sideways to keep the table high on screen. */}
      <section className="flex-shrink-0 bg-white border-b border-neutral-200" aria-label="Ledger totals">
        <div className="flex gap-2 overflow-x-auto px-2 py-1.5 md:grid md:grid-cols-4 md:overflow-visible md:px-4 xl:grid-cols-8">
          {buildSalesLedgerKpis(filteredSummary, {
            rowCount: filteredLedger.length,
            returnCount: returnEntries.length
          }).map((card) => (
            <div
              key={card.key}
              className={`shrink-0 min-w-[7.5rem] md:min-w-0 rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 ${SALES_KPI_ACCENT[card.accent]}`}
            >
              <p className="truncate text-xs font-semibold text-neutral-500">{card.label}</p>
              <p className="truncate text-sm font-bold tabular-nums text-neutral-900">
                {card.format === 'balance' ? formatBalance(card.value) : card.format === 'count' ? card.value.toLocaleString() : formatCurrency(card.value)}
              </p>
              {card.helper ? <p className="hidden truncate text-xs text-neutral-500 md:block">{card.helper}</p> : null}
            </div>
          ))}
        </div>
      </section>

      <LoadStatusNotice phase={ledgerRequest.phase} onCancel={ledgerRequest.cancel} onRetry={() => fetchSalesLedgerRef.current?.()} className="mb-2" />
      {/* Table - Scrollable (fills remaining viewport height) */}
      {loading ? (
        <div className="flex-1 min-h-0 p-3">
          <TableSkeleton rows={12} />
        </div>
      ) : (
        <div className="flex flex-col lg:flex-1 lg:min-h-0 lg:overflow-hidden bg-white w-full rounded-lg border border-neutral-200">
          {/* Desktop Table — sticky header; Actions column sticky right. UX-04: below 1024 px (tablet portrait) the card list is used so money columns never sit off-screen. */}
          <div className="hidden lg:flex lg:flex-col lg:flex-1 lg:min-h-0 w-full">
            <div className="flex-1 min-h-0 overflow-auto w-full">
            <table className="w-full min-w-0 xl:min-w-[1100px] divide-y divide-neutral-200 text-xs lg:text-sm">
              <thead className="bg-neutral-100 sticky top-0 z-20 border-b-2 border-neutral-300">
                <tr>
                  <th className="px-2 2xl:px-3 py-2 text-left text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Date
                  </th>
                  <th className="hidden xl:table-cell px-2 2xl:px-3 py-2 text-left text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Type
                  </th>
                  <th className="px-2 2xl:px-3 py-2 text-left text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Invoice No
                  </th>
                  <th className="px-2 2xl:px-3 py-2 text-left text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Customer
                  </th>
                  <th className="hidden xl:table-cell px-2 2xl:px-3 py-2 text-left text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300"><span className="xl:hidden" title="Payment Mode">Mode</span>
                    <span className="hidden xl:inline">Payment Mode</span>
                  </th>
                  <th className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Bill Amount
                  </th>
                  <th className="hidden xl:table-cell px-2 2xl:px-3 py-2 text-right text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    VAT
                  </th>
                  <th className="hidden xl:table-cell px-2 2xl:px-3 py-2 text-right text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Paid Amount
                  </th>
                  <th className="hidden xl:table-cell px-2 2xl:px-3 py-2 text-right text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Returns
                  </th>
                  <th className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Pending
                  </th>
                  <th className="hidden xl:table-cell px-2 2xl:px-3 py-2 text-right text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Days overdue
                  </th>
                  <th className="px-2 2xl:px-3 py-2 text-center text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap border-r border-neutral-300">
                    Status
                  </th>
                  <th className={`px-2 2xl:px-3 py-2 text-center text-xs lg:text-xs font-bold text-neutral-700 whitespace-nowrap min-w-[4.5rem] xl:min-w-[7rem] ${stickyActionTh}`}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-neutral-200">
                {filteredLedger.length === 0 ? (
                  <tr>
                    <td colSpan="14" className="px-4 py-8 text-center text-neutral-500">
                      {ledgerLoadFailed ? ledgerLoadFailedNotice : (
                        <>
                          <FileText className="w-12 h-12 mx-auto mb-2 text-slate-500" />
                          <p>No transactions found matching the filters</p>
                        </>
                      )}
                    </td>
                  </tr>
                ) : (
                  (() => {
                    const rows = []
                    let prevCustomer = null
                    let currentCustomerEntries = []

                    displayedLedger.forEach((entry, idx) => {
                      const customerName = entry.customerName || 'Cash Customer'
                      const isNewCustomer = prevCustomer !== null && prevCustomer !== customerName
                      
                      // If we're starting a new customer, add subtotal for previous customer
                      if (isNewCustomer && currentCustomerEntries.length > 0 && showGroupedSubtotals && (customerGroups.length > 1 || isCustomerFiltered)) {
                        const prevCustomerGroup = customerGroups.find(g => g.customerName === prevCustomer)
                        if (prevCustomerGroup) {
                          // Use full customer totals from customerGroups, not just displayed entries
                          rows.push(
                            <tr key={`subtotal-${prevCustomer}-${idx}`} className="bg-slate-50 border-t-2 border-slate-200">
                              <td colSpan="5" className="px-2 2xl:px-3 py-2 text-left text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                                <span className="sticky left-2">Subtotal for {prevCustomer}:</span>
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-primary-700 border-r border-neutral-300">
                                {formatCurrency(prevCustomerGroup.subtotal.totalSales)}
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                                {formatCurrency(prevCustomerGroup.subtotal.totalVat ?? 0)}
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-success-fg border-r border-neutral-300">
                                {formatCurrency(prevCustomerGroup.subtotal.totalPayments)}
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-neutral-700 border-r border-neutral-300">
                                {formatCurrency(prevCustomerGroup.subtotal.totalReturns)}
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-error-fg border-r border-neutral-300">
                                {formatCurrency(prevCustomerGroup.subtotal.totalPending)}
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-neutral-500 border-r border-neutral-300">
                                —
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-center text-xs lg:text-sm font-bold text-neutral-700 border-r border-neutral-300">
                                {prevCustomerGroup.subtotal.totalInvoices} invoices
                              </td>
                              <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                                {formatBalance(prevCustomerGroup.subtotal.balance)}
                              </td>
                              <td className={stickyActionCell('bg-slate-50')} />
                            </tr>
                          )
                        }
                        currentCustomerEntries = []
                      }
                      
                      prevCustomer = customerName
                      currentCustomerEntries.push(entry)

                      // Single date column - show date only (no time, no plan date)
                      const dateStr = new Date(entry.date).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric'
                      })

                      const rowBgColor = entry.type === 'Payment'
                        ? 'bg-success-bg hover:bg-green-100'
                        : entry.type === 'Return'
                          ? 'bg-warning-bg hover:bg-warning-border'
                          : 'hover:bg-neutral-50'

                      const normalizeStatusForDisplay = (status) => {
                        if (entry.type === 'Return') return 'Returned'
                        if (!status || status === '-') return 'Unpaid'
                        const statusUpper = (status || '').toUpperCase()
                        if (entry.type === 'Payment' && statusUpper === 'PENDING') return 'Pending'
                        if (statusUpper === 'PAID' || statusUpper === 'CLEARED' || statusUpper === 'COMPLETED') return 'Paid'
                        if (statusUpper === 'PARTIAL') return 'Partial'
                        if (statusUpper === 'UNPAID' || statusUpper === 'PENDING' || statusUpper === 'DUE') return 'Unpaid'
                        return status
                      }

                      const displayStatus = normalizeStatusForDisplay(entry.status)

                      const statusColor = `${statusTone(displayStatus, 'invoice', { border: true })} border`

                      // For Sale rows show remaining balance for this invoice (0 when Paid); for Payment/Return show running balance
                      rows.push(
                        <tr key={ledgerRowKey(entry, idx)} className={rowBgColor}>
                        <td className="px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-neutral-900 border-r border-neutral-200">
                          <span className="xl:hidden" title={dateStr}>{dateStr.slice(0, 5)}</span>
                          <span className="hidden xl:inline">{dateStr}</span>
                        </td>
                        <td className="hidden xl:table-cell px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm font-medium text-neutral-900 border-r border-neutral-200">
                          <span className={`px-1.5 py-0.5 rounded text-xs font-semibold ${entry.type === 'Payment'
 ? 'bg-green-100 text-green-800'
 : entry.type === 'Return'
                              ? 'bg-warning-bg text-warning-fg'
                              : 'bg-primary-100 text-primary-800'
                            }`}>
                            {entry.type}
                          </span>
                        </td>
                        <td className="px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm font-semibold text-neutral-900 border-r border-neutral-200">
                          {entry.invoiceNo}
                        </td>
                        <td className="px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-neutral-900 border-r border-neutral-200">
                          {entry.customerName}
                        </td>
                        <td className="hidden xl:table-cell px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-neutral-600 border-r border-neutral-200">
                          {entry.paymentMode || '-'}
                        </td>
                        {/* Bill Amount - Sales: GrandTotal; Return: -; Payment: credit amount */}
                        <td className="px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-right font-bold text-primary-600 border-r border-neutral-200">
                          {entry.type === 'Sale'
                            ? formatCurrency(entry.grandTotal || 0)
                            : entry.type === 'Return'
                              ? '-'
                              : entry.type === 'Payment'
                                ? formatCurrency(entry.realGotPayment || 0)
                                : '-'}
                        </td>
                        {/* VAT - Sale/Return: vatTotal; Payment: - */}
                        <td className="hidden xl:table-cell px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-right font-medium text-slate-700 border-r border-neutral-200">
                          {entry.type === 'Payment' ? '-' : (entry.vatTotal > 0 ? formatCurrency(entry.vatTotal) : '-')}
                        </td>
                        {/* Paid Amount excludes returned goods, which have their own column. */}
                        <td className="hidden xl:table-cell px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-right font-semibold text-success border-r border-neutral-200">
                          {entry.type === 'Sale'
                            ? (entry.paidAmount > 0 ? formatCurrency(entry.paidAmount) : '-')
                            : entry.type === 'Return'
                              ? '-'
                              : entry.type === 'Payment'
                                ? formatCurrency(entry.realGotPayment || 0)
                                : '-'}
                        </td>
                        <td className="hidden xl:table-cell px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-right font-semibold text-neutral-700 border-r border-neutral-200">
                          {entry.type === 'Return' ? formatCurrency(entry.grandTotal || 0) : '-'}
                        </td>
                        {/* Pending - Show only for Sales (unpaid amount) */}
                        <td className="px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-right font-semibold text-error border-r border-neutral-200">
                          {entry.type === 'Sale' && entry.realPending > 0
                            ? formatCurrency(entry.realPending)
                            : '-'}
                        </td>
                        <td className="hidden xl:table-cell px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-xs lg:text-sm text-right font-medium text-neutral-800 border-r border-neutral-200">
                          {(() => {
                            const d = getSaleDaysOutstanding(entry)
                            return d == null ? '—' : `${d}d`
                          })()}
                        </td>
                        <td className="px-2 2xl:px-3 py-1.5 lg:py-2 whitespace-nowrap text-center border-r border-neutral-200">
                          {displayStatus && displayStatus !== '-' ? (
                            <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold border ${statusColor}`}>
                              {displayStatus}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">-</span>
                          )}
                        </td>
                        <td className={
                          stickyActionCell(
                            entry.type === 'Payment'
                              ? 'bg-success-bg hover:bg-green-100'
                              : entry.type === 'Return'
                                ? 'bg-warning-bg hover:bg-warning-border'
                                : 'bg-white hover:bg-neutral-50'
                          )
                        }>
                          {entry.type === 'Sale' && entry.saleId ? (
                            <div className="inline-flex items-center justify-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => navigate(`/pos?editId=${entry.saleId}`, { state: { returnTo: location.pathname + location.search } })}
                                className="inline-flex items-center justify-center p-1.5 rounded-md text-primary-600 hover:bg-primary-50 hover:text-primary-800"
                                title="Edit invoice in POS"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleShareInvoiceWhatsApp(entry)}
                                disabled={sharingSaleId === entry.saleId}
                                className="inline-flex items-center justify-center p-1.5 rounded-md text-success hover:bg-success-bg hover:text-success-fg disabled:opacity-50 disabled:cursor-not-allowed"
                                title="Share via WhatsApp"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </button>
                              {(Number(entry.realPending) || 0) > LEDGER_PENDING_EPS && entry.customerId ? (
                                <button
                                  type="button"
                                  onClick={() => goRecordPaymentForSale(entry)}
                                  className="inline-flex items-center justify-center p-1.5 rounded-md text-warning-fg hover:bg-warning-bg"
                                  title="Record payment"
                                >
                                  <Banknote className="w-4 h-4" />
                                </button>
                              ) : null}
                            </div>
                          ) : entry.type === 'Payment' && entry.paymentId ? (
                            <div className="inline-flex items-center justify-center gap-0.5">
                              {(() => {
                                const receiptUi = ledgerPaymentReceiptUi(entry)
                                return (
                              <button
                                type="button"
                                onClick={() => openPaymentReceipt(entry.paymentId)}
                                disabled={!receiptUi.eligible}
                                className="inline-flex items-center justify-center p-1.5 rounded-md text-primary-600 hover:bg-primary-50 disabled:opacity-40 disabled:cursor-not-allowed"
                                title={receiptUi.title}
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                                )
                              })()}
                              {canEditPayments && (
                                <button
                                  type="button"
                                  onClick={() => handleEditLedgerPayment(entry)}
                                  className="inline-flex items-center justify-center p-1.5 rounded-md text-slate-700 hover:bg-slate-100"
                                  title="Edit payment"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                              )}
                              {canEditPayments && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLedgerPayment(entry)}
                                  className="inline-flex items-center justify-center p-1.5 rounded-md text-error hover:bg-error-bg"
                                  title="Delete payment"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">-</span>
                          )}
                        </td>
                      </tr>
                      )
                    })

                    // Add subtotal for last customer if multiple customers or customer filtered
                    if (currentCustomerEntries.length > 0 && showGroupedSubtotals && (customerGroups.length > 1 || isCustomerFiltered)) {
                      const lastCustomerGroup = customerGroups.find(g => g.customerName === prevCustomer)
                      if (lastCustomerGroup) {
                        // Use full customer totals from customerGroups, not just displayed entries
                        rows.push(
                          <tr key={`subtotal-${prevCustomer}-final`} className="bg-slate-50 border-t-2 border-slate-200">
                            <td colSpan="5" className="px-2 2xl:px-3 py-2 text-left text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                              <span className="sticky left-2">Subtotal for {prevCustomer}:</span>
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-primary-700 border-r border-neutral-300">
                              {formatCurrency(lastCustomerGroup.subtotal.totalSales)}
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                              {formatCurrency(lastCustomerGroup.subtotal.totalVat ?? 0)}
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-success-fg border-r border-neutral-300">
                              {formatCurrency(lastCustomerGroup.subtotal.totalPayments)}
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-neutral-700 border-r border-neutral-300">
                              {formatCurrency(lastCustomerGroup.subtotal.totalReturns)}
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-error-fg border-r border-neutral-300">
                              {formatCurrency(lastCustomerGroup.subtotal.totalPending)}
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-neutral-500 border-r border-neutral-300">
                              —
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-center text-xs lg:text-sm font-bold text-neutral-700 border-r border-neutral-300">
                              {lastCustomerGroup.subtotal.totalInvoices} invoices
                            </td>
                            <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                              {formatBalance(lastCustomerGroup.subtotal.balance)}
                            </td>
                            <td className={stickyActionCell('bg-slate-50')} />
                          </tr>
                        )
                      }
                    }

                    return rows
                  })()
                )}
                {hasMore && (
                  <tr>
                    <td colSpan="14" className="px-4 py-3 text-center bg-neutral-50">
                      <button
                        onClick={handleLoadMore}
                        className="px-4 py-2 bg-primary-600 text-white text-sm font-medium rounded-md hover:bg-primary-700 transition-colors"
                      >
                        Load More ({displayLedgerSorted.length - displayLimit} remaining)
                      </button>
                      <p className="text-xs text-neutral-500 mt-2">
                        Showing {displayLimit} of {displayLedgerSorted.length} entries
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot className="hidden xl:table-footer-group bg-neutral-200 sticky bottom-0 z-40 border-t-2 border-neutral-400">
                <tr className="bg-primary-50">
                  <td
                    colSpan="5"
                    className="px-2 2xl:px-3 py-2 text-left text-xs lg:text-sm font-bold text-neutral-900 border-r border-neutral-300"
                  >
                    <span className="sticky left-2">TOTALS (filtered)</span>
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-primary-700 border-r border-neutral-300">
                    {formatCurrency(filteredSummary.totalSales)}
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-slate-700 border-r border-neutral-300">
                    {formatCurrency(filteredSummary.totalVat ?? 0)}
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-success-fg border-r border-neutral-300">
                    {formatCurrency(filteredSummary.totalPayments)}
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-neutral-700 border-r border-neutral-300">
                    {formatCurrency(filteredSummary.totalReturns)}
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-error-fg border-r border-neutral-300">
                    {formatCurrency(filteredSummary.totalRealPending)}
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-right text-xs lg:text-sm font-bold text-neutral-500 border-r border-neutral-300">
                    —
                  </td>
                  <td className="px-2 2xl:px-3 py-2 text-center text-xs lg:text-sm font-bold text-neutral-900 border-r border-neutral-300">
                    -
                  </td>
                  <td className={stickyActionCell('bg-primary-50')} />
                </tr>
              </tfoot>
            </table>
            </div>
          </div>

          {/* Card View — phones and tablet portrait (no inner horizontal scroll) */}
          <div className="lg:hidden px-2 py-2 space-y-2">
            {displayedLedger.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-neutral-500">
                {ledgerLoadFailed ? ledgerLoadFailedNotice : (
                  <>
                    <FileText className="w-12 h-12 mb-2 text-slate-500" />
                    <p className="text-sm">No transactions found</p>
                  </>
                )}
              </div>
            ) : (
              <>
                {displayedLedger.map((entry, idx) => {
                  const customerName = entry.customerName || 'Cash Customer'
                  const isNewCustomer = idx === 0 || displayedLedger[idx - 1].customerName !== customerName
                  const isLastEntry = idx === displayedLedger.length - 1
                  const isLastOfCustomer = isLastEntry || displayedLedger[idx + 1].customerName !== customerName
                  const customerGroup = customerGroups.find(g => g.customerName === customerName)
                const dateStr = new Date(entry.date).toLocaleDateString('en-GB', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric'
                })
                const normalizeStatusForDisplay = (status) => {
                  if (entry.type === 'Return') return 'Returned'
                  if (!status || status === '-') return 'Unpaid'
                  const statusUpper = (status || '').toUpperCase()
                  if (entry.type === 'Payment' && statusUpper === 'PENDING') return 'Pending'
                  if (statusUpper === 'PAID' || statusUpper === 'CLEARED' || statusUpper === 'COMPLETED') return 'Paid'
                  if (statusUpper === 'PARTIAL') return 'Partial'
                  if (statusUpper === 'UNPAID' || statusUpper === 'PENDING' || statusUpper === 'DUE') return 'Unpaid'
                  return status
                }
                const displayStatus = normalizeStatusForDisplay(entry.status)
                const statusColor = statusTone(displayStatus, 'invoice')

                return (
                  <React.Fragment key={ledgerRowKey(entry, idx)}>
                    {isNewCustomer && idx > 0 && showGroupedSubtotals && (customerGroups.length > 1 || isCustomerFiltered) && (() => {
                      const prevCustomerName = displayedLedger[idx - 1].customerName || 'Cash Customer'
                      const prevCustomerGroup = customerGroups.find(g => g.customerName === prevCustomerName)
                      return prevCustomerGroup ? (
                        <div className="bg-slate-50 border-2 border-slate-200 rounded-lg p-3 mb-2">
                          <div className="text-xs font-bold text-slate-700 mb-1">
                            Subtotal for {prevCustomerName}:
                          </div>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div>
                                <div className="text-neutral-600">Sales:</div>
                                <div className="font-bold text-primary-700">{formatCurrency(prevCustomerGroup.subtotal.totalSales)}</div>
                              </div>
                              <div>
                                <div className="text-neutral-600">VAT:</div>
                                <div className="font-bold text-slate-700">{formatCurrency(prevCustomerGroup.subtotal.totalVat ?? 0)}</div>
                              </div>
                              <div>
                                <div className="text-neutral-600">Paid:</div>
                                <div className="font-bold text-success-fg">{formatCurrency(prevCustomerGroup.subtotal.totalPayments)}</div>
                              </div>
                              <div>
                                <div className="text-neutral-600">Pending:</div>
                                <div className="font-bold text-error-fg">{formatCurrency(prevCustomerGroup.subtotal.totalPending)}</div>
                              </div>
                              <div>
                                <div className="text-neutral-600">Balance:</div>
                                <div className={`font-bold ${prevCustomerGroup.subtotal.balance < 0 ? 'text-success' : prevCustomerGroup.subtotal.balance > 0 ? 'text-error' : 'text-neutral-700'}`}>
                                  {formatBalance(prevCustomerGroup.subtotal.balance)}
                                </div>
                              </div>
                            </div>
                        </div>
                      ) : null
                    })()}
                    <div
                      className={`rounded-lg border p-2.5 ${entry.type === 'Payment'
 ? 'bg-white border-neutral-200'
 : entry.type === 'Return'
                          ? 'bg-white border-warning-border'
                          : 'bg-white border-neutral-200'
                        }`}
                    >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${entry.type === 'Payment'
 ? 'bg-success text-white'
 : entry.type === 'Return'
                              ? 'bg-warning-fg text-white'
                              : 'bg-primary-600 text-white'
                            }`}>
                            {entry.type}
                          </span>
                          <span className="text-xs font-bold text-neutral-900">{entry.invoiceNo}</span>
                          {displayStatus && displayStatus !== '-' && (
                            <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${statusColor}`}>
                              {displayStatus}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-neutral-600">{entry.customerName}</div>
                        <div className="text-xs text-neutral-500">{dateStr}</div>
                      </div>
                      {entry.type === 'Sale' && entry.saleId ? (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/pos?editId=${entry.saleId}`, { state: { returnTo: location.pathname + location.search } })}
                            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-md text-primary-600 hover:bg-primary-50"
                            title="Edit invoice"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShareInvoiceWhatsApp(entry)}
                            disabled={sharingSaleId === entry.saleId}
                            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-md text-success hover:bg-success-bg disabled:opacity-50"
                            title="WhatsApp"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </button>
                        </div>
                      ) : entry.type === 'Payment' && entry.paymentId ? (
                        <div className="flex shrink-0 items-center gap-0.5">
                          {(() => {
                            const receiptUi = ledgerPaymentReceiptUi(entry)
                            return (
                          <button
                            type="button"
                            onClick={() => openPaymentReceipt(entry.paymentId)}
                            disabled={!receiptUi.eligible}
                            className="inline-flex items-center justify-center p-2 min-h-[44px] min-w-[44px] rounded-md text-primary-600 hover:bg-primary-50 disabled:opacity-40 disabled:cursor-not-allowed"
                            title={receiptUi.title}
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                            )
                          })()}
                          {canEditPayments && (
                            <button
                              type="button"
                              onClick={() => handleEditLedgerPayment(entry)}
                              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-md text-slate-700 hover:bg-slate-100"
                              title="Edit payment"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          )}
                          {canEditPayments && (
                            <button
                              type="button"
                              onClick={() => handleDeleteLedgerPayment(entry)}
                              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-md text-error hover:bg-error-bg"
                              title="Delete payment"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-end justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-neutral-500">{entry.type === 'Return' ? 'Returns' : 'Bill'}</div>
                        <div className="text-base font-bold tabular-nums text-neutral-900">
                          {entry.type === 'Sale'
                            ? formatCurrency(entry.grandTotal || 0)
                            : entry.type === 'Return'
                              ? formatCurrency(entry.grandTotal || 0)
                              : formatCurrency(entry.realGotPayment || 0)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs font-medium text-neutral-500">Balance</div>
                        <div className={`text-base font-extrabold tabular-nums ${(entry.type === 'Sale' ? (entry.realPending ?? 0) : (entry.customerBalance ?? 0)) < 0 ? 'text-success' :
 (entry.type === 'Sale' ? (entry.realPending ?? 0) : (entry.customerBalance ?? 0)) > 0 ? 'text-error' :
 'text-neutral-900'
                          }`}>
                          {formatBalance(entry.type === 'Sale' ? (entry.realPending ?? 0) : (entry.customerBalance ?? 0))}
                        </div>
                      </div>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500">
                      {(entry.vatTotal > 0 && entry.type !== 'Payment') && (
                        <span>VAT <b className="font-semibold tabular-nums text-neutral-700">{formatCurrency(entry.vatTotal)}</b></span>
                      )}
                      <span>
                        Paid <b className="font-semibold tabular-nums text-success-fg">
                          {entry.type === 'Sale'
                            ? (entry.paidAmount > 0 ? formatCurrency(entry.paidAmount) : '-')
                            : entry.type === 'Return' ? '-' : formatCurrency(entry.realGotPayment || 0)}
                        </b>
                      </span>
                      {entry.type === 'Sale' && entry.realPending > 0 && (
                        <span>Pending <b className="font-semibold tabular-nums text-error">{formatCurrency(entry.realPending)}</b></span>
                      )}
                      {entry.type === 'Sale' && (Number(entry.realPending) || 0) > LEDGER_PENDING_EPS && (
                        <span>
                          {(() => {
                            const d = getSaleDaysOutstanding(entry)
                            return d == null ? '—' : `${d}d overdue`
                          })()}
                        </span>
                      )}
                    </div>

                    {entry.type === 'Sale' && (Number(entry.realPending) || 0) > LEDGER_PENDING_EPS && entry.customerId ? (
                      <button
                        type="button"
                        onClick={() => goRecordPaymentForSale(entry)}
                        className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-warning-border bg-warning-bg text-sm font-bold text-warning-fg transition-all hover:bg-warning-bg/70 active:scale-[0.99]"
                      >
                        <Banknote className="h-4 w-4 shrink-0" aria-hidden />
                        Record payment
                      </button>
                    ) : null}

                    {entry.paymentMode && entry.paymentMode !== '-' && (
                      <div className="mt-1.5 pt-1.5 border-t border-neutral-200">
                        <span className="text-xs text-neutral-500">Mode: </span>
                        <span className="text-xs font-medium text-neutral-700">{entry.paymentMode}</span>
                      </div>
                    )}
                    </div>
                    {isLastOfCustomer && showGroupedSubtotals && (customerGroups.length > 1 || isCustomerFiltered) && (() => {
                      const customerGroup = customerGroups.find(g => g.customerName === customerName)
                      return customerGroup ? (
                        <div className="bg-slate-50 border-2 border-slate-200 rounded-lg p-3 mt-2">
                          <div className="text-xs font-bold text-slate-700 mb-1">
                            Subtotal for {customerName}:
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <div className="text-neutral-600">Sales:</div>
                              <div className="font-bold text-primary-700">{formatCurrency(customerGroup.subtotal.totalSales)}</div>
                            </div>
                            <div>
                              <div className="text-neutral-600">Paid:</div>
                              <div className="font-bold text-success-fg">{formatCurrency(customerGroup.subtotal.totalPayments)}</div>
                            </div>
                            <div>
                              <div className="text-neutral-600">Pending:</div>
                              <div className="font-bold text-error-fg">{formatCurrency(customerGroup.subtotal.totalPending)}</div>
                            </div>
                            <div>
                              <div className="text-neutral-600">Balance:</div>
                              <div className={`font-bold ${customerGroup.subtotal.balance < 0 ? 'text-success' : customerGroup.subtotal.balance > 0 ? 'text-error' : 'text-neutral-700'}`}>
                                {formatBalance(customerGroup.subtotal.balance)}
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : null
                    })()}
                  </React.Fragment>
                )
              })}
              {hasMore && (
                <div className="bg-white rounded-lg border border-neutral-200 p-4 text-center">
                  <button
                    onClick={handleLoadMore}
                    className="px-4 py-2 bg-primary-600 text-white text-sm font-medium rounded-md hover:bg-primary-700 transition-colors"
                  >
                    Load More ({displayLedgerSorted.length - displayLimit} remaining)
                  </button>
                  <p className="text-xs text-neutral-500 mt-2">
                    Showing {displayLimit} of {displayLedgerSorted.length} entries
                  </p>
                </div>
              )}
              </>
            )}
          </div>
        </div>
      )}

      <PaymentModal
        isOpen={paymentModal.open}
        invoiceId={paymentModal.saleId}
        customerId={paymentModal.customerId}
        onClose={() => setPaymentModal({ open: false, saleId: null, customerId: null })}
        onReceiptPreview={(paymentId) => {
          setReceiptPreviewPaymentIds([paymentId])
          setShowReceiptPreviewModal(true)
        }}
        onPaymentSuccess={() => {
          setPaymentModal({ open: false, saleId: null, customerId: null })
          fetchSalesLedgerRef.current?.()
          try {
            window.dispatchEvent(new CustomEvent('paymentCreated'))
          } catch (_) { /* ignore */ }
        }}
      />

      <EditPaymentModal
        isOpen={!!editingPayment}
        payment={editingPayment}
        onClose={() => setEditingPayment(null)}
        onSaved={() => {
          setEditingPayment(null)
          fetchSalesLedgerRef.current?.()
        }}
      />

      <ReceiptPreviewModal
        paymentIds={receiptPreviewPaymentIds}
        isOpen={showReceiptPreviewModal}
        onClose={() => {
          setShowReceiptPreviewModal(false)
          setReceiptPreviewPaymentIds([])
        }}
        onSuccess={() => fetchSalesLedgerRef.current?.()}
      />

      <ConfirmDangerModal
        isOpen={!!paymentToDelete}
        title="DELETE PAYMENT"
        message={paymentToDelete
          ? `Amount: ${formatCurrency(paymentToDelete.amount)}\nMode: ${paymentToDelete.method || paymentToDelete.mode || 'N/A'}\nInvoice: ${paymentToDelete.invoiceNo || '—'}\n\nThis will reverse the payment effects on the invoice and customer balance.\n\nAre you sure you want to delete this payment?`
          : ''}
        confirmLabel="Delete Payment"
        requireTypedText="DELETE"
        onConfirm={confirmDeleteLedgerPayment}
        onClose={() => setPaymentToDelete(null)}
      />
    </div>
  )
}

export default SalesLedgerPage

