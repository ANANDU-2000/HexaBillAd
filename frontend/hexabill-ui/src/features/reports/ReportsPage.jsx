import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useSearchParams, useNavigate, useLocation } from 'react-router-dom'
import { buildCustomerLedgerCollectHref, buildCustomerLedgerHref } from '../../utils/customerLedgerUrl'
import { useDebounce } from '../../hooks/useDebounce'
import { useRequestControl } from '../../hooks/useRequestControl'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import ReportSwitcher from '../../components/ui/ReportSwitcher'
import FilterSelect from '../../components/ui/FilterSelect'
import { moneyText } from '../../components/ui/Money'

// Chart height follows how much there is to show, so two entries never sit in a 400 px panel.
const moneyFig = (v) => moneyText(formatCurrency(v))

const chartHeight = (n) => (n <= 3 ? 180 : n <= 8 ? 240 : 300)

const shortRangeLabel = (iso, withYear = false) => { if (!iso) return ''; const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }) }
const rangeLabel = (from, to) => { const y = (from || '').slice(0, 4) !== (to || '').slice(0, 4); return `${shortRangeLabel(from, y)} – ${shortRangeLabel(to, y)}` }
import StatStrip from '../../components/ui/StatStrip'
import {
  Download,
  Filter,
  Calendar,
  TrendingUp,
  TrendingDown,
  BarChart3,
  PieChart,
  FileText,
  Eye,
  RefreshCw,
  DollarSign,
  ShieldCheck,
  Building2,
  Clock,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Users,
  MapPin,
  Phone,
  RotateCcw,
  ArrowLeft,
  AlertTriangle,
  Truck
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useLegacyArchive } from '../../hooks/useLegacyArchive'
import { isAdminOrOwner } from '../../utils/roles'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { formatCurrency, formatBalance } from '../../utils/currency'
import CountUp from '../../components/ui/CountUp'
import toast from 'react-hot-toast'
import { showToast } from '../../utils/toast'
import { LoadingCard } from '../../components/Loading'
import { Input } from '../../components/Form'
import { legacyAPI, reportsAPI, productsAPI, customersAPI, profitAPI, paymentsAPI, adminAPI, returnsAPI } from '../../services/index'
import { loadAllCustomerPages } from '../../utils/loadAllPages'
import { localDateString } from '../../utils/dateFormat'
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts'
import EmptyState from '../../components/ui/EmptyState'
import LoadingSkeleton from '../../components/ui/LoadingSkeleton'
import { moneyTone } from '../../utils/moneyTone'


// Display helpers: short day labels on chart axes, readable date ranges, compact axis numbers.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDay = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''))
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : String(iso ?? '')
}
const compactNumber = (v) => {
  const n = Number(v) || 0
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

const REPORTS_DATE_RANGE_KEY = 'hexabill_reports_date_range'

/** Gulf / enterprise default: AI Insights tab off unless explicitly enabled in env. */
const REPORTS_AI_INSIGHTS_ENABLED = import.meta.env.VITE_REPORTS_AI_INSIGHTS === 'true'

function getDefaultDateRange() {
  // Use 2 years to capture full history (e.g. migrated 2025 data) - prevents "No data found"
  return {
    from: localDateString(new Date(Date.now() - 730 * 24 * 60 * 60 * 1000)),
    to: localDateString(new Date())
  }
}

function isValidDateString(str) {
  if (typeof str !== 'string' || str.length !== 10) return false
  const d = new Date(str)
  return !isNaN(d.getTime()) && localDateString(d) === str
}

function loadDateRangeFromStorage() {
  try {
    const raw = localStorage.getItem(REPORTS_DATE_RANGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.from === 'string' && typeof parsed.to === 'string') {
      if (isValidDateString(parsed.from) && isValidDateString(parsed.to)) return parsed
    }
  } catch (_) { /* ignore */ }
  return null
}

const ReportsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const ledgerReturnTo = location.pathname + location.search
  const openOutstandingBillLedger = useCallback((bill) => {
    if (!bill?.customerId) {
      toast.error('Customer ID not available for this bill')
      return
    }
    navigate(
      buildCustomerLedgerCollectHref({
        customerId: bill.customerId,
        saleId: bill.id ?? bill.saleId,
        balanceAmount: bill.balanceAmount
      }),
      { state: { returnTo: ledgerReturnTo } }
    )
  }, [navigate, ledgerReturnTo])
  const { branches, routes } = useBranchesRoutes()
  const [loading, setLoading] = useState(true)
  const rawInitialTab = searchParams.get('tab') || 'summary'
  const initialTab = rawInitialTab === 'ai' && !REPORTS_AI_INSIGHTS_ENABLED ? 'summary' : rawInitialTab
  const [activeTab, setActiveTab] = useState(initialTab)
  // Shared date range across all report tabs; persisted so last range is restored (PRODUCTION_MASTER_TODO #40)
  const [dateRange, setDateRange] = useState(() => loadDateRangeFromStorage() || getDefaultDateRange())
  // FIX: Add "as of date" for aging report (defaults to today, can be set to past date)
  const [agingAsOfDate, setAgingAsOfDate] = useState(localDateString(new Date()))
  // FIX: Add days overdue filter for Outstanding Bills
  const [outstandingDaysFilter, setOutstandingDaysFilter] = useState('') // '', '30', '60', '90'
  const [filters, setFilters] = useState({
    branch: '',
    route: '',
    product: '',
    customer: '',
    category: '',
    status: '', // Pending, Paid, Partial for sales report
    search: '', // BUG #2.5 FIX: Add search filter for invoice number, customer name
    damageCategory: '', // For Returns report
    staffId: '' // For Returns report (CreatedBy)
  })
  const [appliedFilters, setAppliedFilters] = useState({
    branch: '',
    route: '',
    product: '',
    customer: '',
    category: '',
    status: '',
    search: '',
    damageCategory: '',
    staffId: ''
  })
  const [filtersExpanded, setFiltersExpanded] = useState(false)
  
  // BUG #2.5 FIX: Debounce text filter inputs (400ms delay) to prevent instant API calls
  const debouncedSearch = useDebounce(filters.search, 400)

  // Declared before the effect below that reads it (it was declared after it, which crashed the page).
  // UX-01: the Historical / Side-by-side views exist only for a tenant whose own data has an imported archive.
  const { archive: legacyArchive } = useLegacyArchive()
  const isFrozenHub1 = legacyArchive.hasArchive
  const archiveName = legacyArchive.issuerName || 'Imported history'
    const [reportSource, setReportSource] = useState('operating') // 'operating' | 'legacy' | 'comparative'
  const [legacyMetrics, setLegacyMetrics] = useState(null)
  const [legacyArList, setLegacyArList] = useState([])

  useEffect(() => {
    if (!isFrozenHub1) {
      if (reportSource !== 'operating') setReportSource('operating')
      return
    }
    if (reportSource === 'legacy' || reportSource === 'comparative') {
      if (!legacyMetrics) {
        legacyAPI.getReconciliation().then(res => {
          if (res?.success && res.data) setLegacyMetrics(res.data)
        }).catch(err => console.warn('Legacy metrics error:', err))
      }
      if (legacyArList.length === 0) {
        legacyAPI.getOpeningReceivables().then(res => {
          if (res?.success && res.data) setLegacyArList(res.data)
        }).catch(err => console.warn('Legacy AR error:', err))
      }
    }
  }, [reportSource, legacyMetrics, legacyArList.length, isFrozenHub1])

  const [reportData, setReportData] = useState({
    summary: null,
    sales: [],
    salesList: [], // Detailed sales list for table display
    products: [],
    customers: [],
    expenses: [],
    branchComparison: [],
    agingReport: null,
    apAgingReport: null,
    profitLoss: null,
    outstandingBills: [],
    collectionsList: [], // Customers with balance > 0 and phone for collection calls (#53)
    chequeReport: [], // FIX: Add cheque report data
    staffReport: [],
    aiSuggestions: null,
    returnsReport: { items: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 },
    damageCategories: [],
    damageReport: [],
    creditNotesReport: [],
    netSalesReport: null // { totalSales, totalReturns, netSales } from summary
  })
  const [returnsFeatureFlags, setReturnsFeatureFlags] = useState({ returnsEnabled: true, returnsRequireApproval: false })
  const [loadingSales, setLoadingSales] = useState(false)
  const [expandedBranchId, setExpandedBranchId] = useState(null) // Branch Report: which branch row is expanded for route sub-rows
  const [productsList, setProductsList] = useState([])
  const [customersList, setCustomersList] = useState([])
  const branchesList = branches || []
  // When "All Branches" is selected, show all routes so user can filter by route without picking a branch
  const routesList = filters.branch
    ? (routes || []).filter(r => r.branchId === parseInt(filters.branch, 10))
    : (routes || [])

  // Persist shared date range so last used range is restored on next visit (#40)
  useEffect(() => {
    try {
      localStorage.setItem(REPORTS_DATE_RANGE_KEY, JSON.stringify(dateRange))
    } catch (_) { /* ignore */ }
  }, [dateRange])

  // BUG 10: Date range change — clear cache and trigger fresh fetch
  useEffect(() => {
    tabDataCacheRef.current = {}
    if (fetchReportDataRef.current) fetchReportDataRef.current(true)
  }, [dateRange.from, dateRange.to])

  // Request throttling and cancellation - AGGRESSIVE THROTTLING
  const fetchAbortControllerRef = useRef(null)
  const lastFetchTimeRef = useRef(0)
  const isFetchingRef = useRef(false)
  const FETCH_THROTTLE_MS = 2000 // Minimum 2 seconds between requests (reasonable throttling)
  const fetchTimeoutRef = useRef(null)
  const isTabChangingRef = useRef(false)
  const pendingTabChangeRef = useRef(null)
  const fetchReportDataRef = useRef(null) // Ref to store the latest fetchReportData
  const requestQueueRef = useRef([]) // Queue for pending requests
  const lastRequestParamsRef = useRef(null) // Track last request params to prevent duplicates
  const hasInitialLoadRef = useRef(false) // Track if initial load has happened
  const initialLoadTimeoutRef = useRef(null) // Timeout for initial load
  const tabDataCacheRef = useRef({}) // Lazy load: cache loaded tab data keyed by tab+params to avoid refetch on tab switch

  const { user } = useAuth()

  const tabs = [
    { id: 'summary', name: 'Summary', shortLabel: 'Summary', icon: BarChart3, group: 'Sales' },
    { id: 'sales', name: 'Sales Report', shortLabel: 'Sales', icon: TrendingUp, group: 'Sales' },
    { id: 'products', name: 'Product Analysis', shortLabel: 'Product', icon: PieChart, group: 'Sales' },
    { id: 'net-sales', name: 'Net Sales Report', shortLabel: 'Net sales', icon: TrendingUp, group: 'Sales' },
    { id: 'returns', name: 'Sales Returns', shortLabel: 'Returns', icon: RotateCcw, group: 'Sales' },
    { id: 'customers', name: 'Customer Report', shortLabel: 'Customers', icon: FileText, group: 'Receivables' },
    { id: 'overdue', name: 'Overdue accounts', shortLabel: 'Overdue', icon: AlertTriangle, group: 'Receivables' },
    { id: 'aging', name: 'Customer Aging', shortLabel: 'Aging', icon: Clock, group: 'Receivables' },
    { id: 'outstanding', name: 'Outstanding Bills', shortLabel: 'Outstanding', icon: DollarSign, group: 'Receivables' },
    { id: 'collections', name: 'Collections (with phone)', shortLabel: 'Collections', icon: Phone, group: 'Receivables' },
    { id: 'credit-notes', name: 'Credit Note Report', shortLabel: 'Credit notes', icon: FileText, group: 'Receivables' },
    { id: 'expenses', name: 'Expenses', shortLabel: 'Expenses', icon: TrendingDown, group: 'Payables' },
    { id: 'ap-aging', name: 'AP Aging', shortLabel: 'AP aging', icon: Truck, adminOnly: true, group: 'Payables' },
    { id: 'branch', name: 'Branch Report', shortLabel: 'Branch', icon: Building2, group: 'Operations' },
    { id: 'route', name: 'Route Report', shortLabel: 'Route', icon: MapPin, group: 'Operations' },
    { id: 'branch-profit', name: 'Branch Profit', shortLabel: 'Branch P&L', icon: Building2, adminOnly: true, group: 'Operations' },
    { id: 'damage', name: 'Damage Report', shortLabel: 'Damage', icon: AlertTriangle, group: 'Operations' },
    { id: 'staff', name: 'Staff Performance', shortLabel: 'Staff', icon: Users, adminOnly: true, group: 'Operations' },
    { id: 'cheque', name: 'Cheque Report', shortLabel: 'Cheque', icon: ShieldCheck, adminOnly: true, group: 'Operations' },
    { id: 'profit-loss', name: 'Profit & Loss', shortLabel: 'P&L', icon: TrendingUp, adminOnly: true, group: 'Company' },
    { id: 'ai', name: 'Insights', shortLabel: 'Insights', icon: Eye, adminOnly: true, group: 'Company' }
  ].filter(tab => !tab.adminOnly || isAdminOrOwner(user))
    .filter((tab) => tab.id !== 'ai' || REPORTS_AI_INSIGHTS_ENABLED)
  const tabGroups = ['Sales', 'Receivables', 'Payables', 'Operations', 'Company']
    .map((label) => ({ label, tabs: tabs.filter((tab) => tab.group === label) }))
    .filter((group) => group.tabs.length > 0)

  const moreFilterCount = ['product', 'customer', 'status', 'damageCategory', 'staffId'].filter((k) => filters[k]).length
  // Filters apply as soon as they change (no Apply button).
  const setFilter = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }))
    setAppliedFilters((prev) => ({ ...prev, ...patch }))
  }
  const periodPresets = [
    { id: 'today', label: 'Today', range: () => { const t = localDateString(new Date()); return { from: t, to: t } } },
    { id: 'yesterday', label: 'Yesterday', range: () => { const d = new Date(); d.setDate(d.getDate() - 1); const t = localDateString(d); return { from: t, to: t } } },
    { id: 'last7', label: 'Last 7 days', range: () => { const f = new Date(); f.setDate(f.getDate() - 6); return { from: localDateString(f), to: localDateString(new Date()) } } },
    { id: 'week', label: 'This week (7 days)', range: () => { const f = new Date(); f.setDate(f.getDate() - 6); return { from: localDateString(f), to: localDateString(new Date()) } } },
    { id: 'last30', label: 'Last 30 days', range: () => { const f = new Date(); f.setDate(f.getDate() - 29); return { from: localDateString(f), to: localDateString(new Date()) } } },
    { id: 'month', label: 'This month', range: () => { const f = new Date(); f.setDate(1); return { from: localDateString(f), to: localDateString(new Date()) } } },
    { id: 'lastMonth', label: 'Last month', range: () => { const f = new Date(); const s = new Date(f.getFullYear(), f.getMonth() - 1, 1); const e = new Date(f.getFullYear(), f.getMonth(), 0); return { from: localDateString(s), to: localDateString(e) } } },
    { id: 'allTime', label: 'All Dates (Full History)', range: () => ({ from: '2024-01-01', to: localDateString(new Date()) }) },
    { id: 'year', label: 'This year', range: () => { const f = new Date(); f.setMonth(0, 1); return { from: localDateString(f), to: localDateString(new Date()) } } },
  ]

  // Update URL when tab changes (with debouncing to prevent request flood)
  const handleTabChange = (tabId) => {
    // Prevent rapid tab switching
    if (isTabChangingRef.current) {
      pendingTabChangeRef.current = tabId
      return
    }

    if (activeTab === tabId) {
      return // Already on this tab, no need to change
    }

    isTabChangingRef.current = true

    // Cancel any pending requests and timeouts
    if (fetchAbortControllerRef.current) {
      fetchAbortControllerRef.current.abort()
      fetchAbortControllerRef.current = null
    }
    if (fetchTimeoutRef.current) {
      clearTimeout(fetchTimeoutRef.current)
      fetchTimeoutRef.current = null
    }

    // Reset fetching flag to allow new requests after tab change
    isFetchingRef.current = false

    setActiveTab(tabId)
    setSearchParams({ tab: tabId })

    // Always fetch data when switching tabs to ensure fresh data is shown
    // Use a short delay to prevent rapid switching issues
    setTimeout(() => {
      isTabChangingRef.current = false

      // Fetch data for new tab
      if (fetchReportDataRef.current && !isFetchingRef.current) {
        fetchReportDataRef.current(true)
      }
    }, 300) // Short delay to ensure tab change is complete

    // Handle pending tab change if any
    if (pendingTabChangeRef.current) {
      const nextTab = pendingTabChangeRef.current
      pendingTabChangeRef.current = null
      setTimeout(() => handleTabChange(nextTab), 500) // Process after current change completes
    }
  }

  // Define fetchReportData FIRST before any useEffect that uses it
  // Whole multi-call tab load may legitimately exceed 15 s; each GET still times out at 15 s on its own.
  const reportRequest = useRequestControl({ timeoutMs: 60000 })
  const fetchReportData = useCallback(async (force = false) => {
    // AGGRESSIVE: Prevent ALL requests if one is in flight (unless forced)
    if (!force && isFetchingRef.current) {
      console.log('Request already in progress, skipping...')
      return
    }

    // Prevent fetching during tab changes
    if (isTabChangingRef.current && !force) {
      console.log('Tab change in progress, skipping fetch...')
      return
    }

    // Create request signature to prevent duplicates (use appliedFilters, not draft filters)
    const requestSignature = JSON.stringify({
      dateRange,
      activeTab,
      filters: appliedFilters
    })

    // LAZY LOAD: Skip fetch if we already have this tab's data cached (same params)
    const tabCacheKey = `${activeTab}_${requestSignature}`
    if (!force && tabDataCacheRef.current[tabCacheKey]) {
      isFetchingRef.current = false
      return
    }

    // AGGRESSIVE: Prevent duplicate requests (same params)
    if (!force && lastRequestParamsRef.current === requestSignature) {
      console.log('Duplicate request prevented (same params)')
      return
    }

    // Throttle requests to prevent 429 errors
    const now = Date.now()
    const timeSinceLastFetch = now - lastFetchTimeRef.current

    if (!force && timeSinceLastFetch < FETCH_THROTTLE_MS) {
      console.log(`Throttling request (${timeSinceLastFetch}ms < ${FETCH_THROTTLE_MS}ms)`)
      // Clear existing timeout
      if (fetchTimeoutRef.current) {
        clearTimeout(fetchTimeoutRef.current)
      }
      // Schedule request after throttle period
      fetchTimeoutRef.current = setTimeout(() => {
        if (fetchReportDataRef.current && !isFetchingRef.current) {
          fetchReportDataRef.current(true)
        }
      }, FETCH_THROTTLE_MS - timeSinceLastFetch)
      return
    }

    // Cancel previous request if still pending
    if (fetchAbortControllerRef.current) {
      fetchAbortControllerRef.current.abort()
    }

    // Create new abort controller for this request
    fetchAbortControllerRef.current = new AbortController()
    const signal = fetchAbortControllerRef.current.signal

    // P-01: the 3 s / 15 s notice and Cancel. A newer fetch (or Cancel / timeout) aborts this ticket.
    const ticket = reportRequest.start()
    ticket.signal.addEventListener('abort', () => {
      if (!ticket.isCurrent()) return
      lastRequestParamsRef.current = null // allow Retry with the same filters
      setLoading(false)
      isFetchingRef.current = false
    })

    // Mark as fetching and store request signature
    isFetchingRef.current = true
    lastFetchTimeRef.current = now
    lastRequestParamsRef.current = requestSignature

    try {
      setLoading(true)

      // P3: For Returns/Damage tabs, ensure "to" includes today so recent returns are visible
      const todayStr = localDateString(new Date())
      let effectiveDateRange = dateRange
      if ((activeTab === 'returns' || activeTab === 'damage') && dateRange.to < todayStr) {
        setDateRange(prev => ({ ...prev, to: todayStr }))
        effectiveDateRange = { ...dateRange, to: todayStr }
      }

      // Fetch summary report (with abort signal support if API supports it)
      const summaryParams = {
        fromDate: dateRange.from,
        toDate: dateRange.to,
        branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined,
        routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined
      }

      // Note: Most API calls don't support AbortSignal directly, but we track cancellation
      const summaryResponse = await reportsAPI.getSummaryReport(summaryParams, { signal: ticket.signal })

      // Check if request was cancelled or superseded
      if (fetchAbortControllerRef.current?.signal?.aborted || !ticket.isCurrent()) {
        return
      }
      if (summaryResponse?.success && summaryResponse?.data) {
        const summary = summaryResponse.data
        // Handle both camelCase and PascalCase property names
        const salesToday = summary.salesToday || summary.SalesToday || 0
        const purchasesToday = summary.purchasesToday || summary.PurchasesToday || 0
        const expensesToday = summary.expensesToday || summary.ExpensesToday || 0
        // FIX: Use profit from summary (which uses ProfitService calculation) instead of manual calculation
        // The backend GetSummaryReportAsync already calculates profit correctly using COGS
        const profitToday = summary.profitToday || summary.ProfitToday || 0

        setReportData(prev => ({
          ...prev,
          summary: {
            totalSales: salesToday,
            totalPurchases: purchasesToday,
            totalExpenses: expensesToday,
            netProfit: profitToday, // FIX: Use backend-calculated profit (matches P&L tab logic)
            salesGrowth: 0, // Calculate from previous period if needed
            profitMargin: (profitToday && salesToday && salesToday > 0)
              ? (profitToday / salesToday) * 100
              : 0
          }
        }))
      }

      // Fetch data based on active tab
      if (activeTab === 'summary') {
        try {
          const expensesResponse = await reportsAPI.getExpensesByCategory({
            fromDate: dateRange.from,
            toDate: `${dateRange.to}T23:59:59`,
            branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined
          }, { signal: ticket.signal })
          if (expensesResponse?.success && expensesResponse?.data) {
            const expenses = (expensesResponse.data || []).map((e, index) => ({
              categoryId: e.categoryId ?? e.CategoryId ?? e.id ?? index,
              categoryName: e.categoryName ?? e.CategoryName ?? e.name ?? e.Name ?? 'Uncategorized',
              totalAmount: Number(e.totalAmount ?? e.TotalAmount ?? e.amount ?? e.Amount ?? 0)
            })).filter((row) => row.totalAmount > 0)
              .sort((a, b) => b.totalAmount - a.totalAmount)
            setReportData(prev => ({ ...prev, expenses }))
          }
        } catch {
          setReportData(prev => ({ ...prev, expenses: [] }))
        }

        // FIX: Also fetch sales for the Summary tab's Sales Trend chart
        try {
          const summarySalesResp = await reportsAPI.getSalesReport({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined,
            routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined,
            pageSize: 100
          }, { signal: ticket.signal })
          if (summarySalesResp?.success && summarySalesResp?.data?.items) {
            const salesItems = summarySalesResp.data.items || []
            const salesByDate = salesItems.reduce((acc, sale) => {
              const date = localDateString(new Date(sale.invoiceDate))
              if (!acc[date]) {
                acc[date] = { date, amount: 0, count: 0, pending: 0, paid: 0 }
              }
              acc[date].amount += sale.grandTotal || 0
              acc[date].count += 1
              return acc
            }, {})
            const salesList = Object.values(salesByDate).sort((a, b) => new Date(a.date) - new Date(b.date))
            setReportData(prev => ({ ...prev, sales: salesList }))
          }
        } catch (err) {
          console.warn('Could not load sales for summary chart', err)
        }
      } else if (activeTab === 'sales') {
        setLoadingSales(true)
        try {
          // SL-01: read every page of the range (100 invoices per request) up to a safety cap, so the charts and the
          // Sales Details table cover the whole range. Past the cap the table says how many are shown.
          const SALES_PAGE_SIZE = 100
          const SALES_MAX_PAGES = 50
          const salesParams = {
            fromDate: dateRange.from,
            toDate: dateRange.to,
            customerId: appliedFilters.customer ? parseInt(appliedFilters.customer) : undefined,
            status: appliedFilters.status || undefined,
            branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined,
            routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined,
            search: appliedFilters.search || undefined, // BUG #2.5 FIX: Add search parameter
            pageSize: SALES_PAGE_SIZE
          }
          const salesResponse = await reportsAPI.getSalesReport({ ...salesParams, page: 1 }, { signal: ticket.signal })
          let allSalesItems = salesResponse?.data?.items || []
          const salesTotalPages = salesResponse?.data?.totalPages || 1
          const salesTotalCount = salesResponse?.data?.totalCount ?? allSalesItems.length
          for (let pageNo = 2; pageNo <= Math.min(salesTotalPages, SALES_MAX_PAGES); pageNo += 1) {
            const nextPage = await reportsAPI.getSalesReport({ ...salesParams, page: pageNo }, { signal: ticket.signal })
            allSalesItems = allSalesItems.concat(nextPage?.data?.items || [])
          }
          if (salesResponse?.success && salesResponse?.data) {
            let salesData = allSalesItems

            // Calculate balance and status for each sale
            salesData = salesData.map(sale => {
              const paidAmount = sale.paidAmount || 0
              const grandTotal = sale.grandTotal || 0
              const returnedAmount = Number(sale.returnedAmount) || 0
              const balance = Math.max(0, grandTotal - paidAmount - returnedAmount)

              // Determine status based on balance
              let status = 'Pending'
              if (balance <= 0.01) {
                status = 'Paid'
              } else if (paidAmount > 0) {
                status = 'Partial'
              }

              // Calculate due date (30 days from invoice date)
              const dueDate = new Date(sale.invoiceDate)
              dueDate.setDate(dueDate.getDate() + 30)
              const today = new Date()
              const isOverdue = balance > 0.01 && dueDate < today

              return {
                ...sale,
                balance,
                status,
                isOverdue,
                dueDate
              }
            })

            // CRITICAL: Group by date for chart - track ALL customers' sales
            // Also track pending vs paid for accurate reporting
            const salesByDate = salesData.reduce((acc, sale) => {
              const date = localDateString(new Date(sale.invoiceDate))
              if (!acc[date]) {
                acc[date] = { date, amount: 0, count: 0, pending: 0, paid: 0 }
              }
              acc[date].amount += sale.grandTotal || 0
              acc[date].count += 1

              // Track pending vs paid amounts
              if (sale.balance > 0.01) {
                acc[date].pending += sale.balance
              } else {
                acc[date].paid += sale.grandTotal || 0
              }

              return acc
            }, {})

            setReportData(prev => ({
              ...prev,
              sales: Object.values(salesByDate).sort((a, b) =>
                new Date(a.date) - new Date(b.date)
              ),
              salesList: salesData, // Store detailed sales list for table display
              salesPartial: salesTotalCount > salesData.length ? { shown: salesData.length, total: salesTotalCount } : null
            }))
          }
        } finally {
          setLoadingSales(false)
        }
      } else if (activeTab === 'products') {
        try {
          setLoading(true)
          console.log('Loading Product Analysis report:', { from: dateRange.from, to: dateRange.to })

          const productsResponse = await reportsAPI.getProductSalesReport({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            productId: appliedFilters.product ? parseInt(appliedFilters.product) : undefined,
            category: appliedFilters.category || undefined,
            top: 20
          }, { signal: ticket.signal })

          console.log('Product Analysis response:', productsResponse)

          if (productsResponse?.success && productsResponse?.data) {
            const rawData = Array.isArray(productsResponse.data) ? productsResponse.data : []
            const products = rawData.map(p => ({
              name: p.productName || p.ProductName || p.sku || p.Sku || 'Unknown Product',
              sales: parseFloat(p.totalAmount || p.TotalAmount || 0),
              margin: parseFloat(p.profitMargin || p.ProfitMargin || 0),
              qty: parseFloat(p.totalQty || p.TotalQty || 0),
              sku: p.sku || p.Sku || 'N/A'
            }))
            setReportData(prev => ({ ...prev, products }))
          } else {
            setReportData(prev => ({ ...prev, products: [] }))
          }
        } catch (error) {
          console.error('Error loading product sales:', error)
          const msg = error?.response?.data?.message || 'Failed to load product sales report'
          if (!error?._handledByInterceptor) toast.error(msg)
          setReportData(prev => ({ ...prev, products: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'customers' || activeTab === 'overdue') {
        try {
          setLoading(true)
          const daysParam = activeTab === 'overdue' ? 30 : 1
          const customersResponse = await reportsAPI.getOutstandingCustomers({ days: daysParam, page: 1, pageSize: 100 }, { signal: ticket.signal })

          if (customersResponse?.success && customersResponse?.data) {
            // PagedResponse: data has { items, totalCount, page } - use items array
            const items = customersResponse.data?.items ?? customersResponse.data
            const customers = (Array.isArray(items) ? items : []).map(c => ({
              id: c.id || c.Id || 0,
              name: c.name || c.Name || 'Unknown Customer',
              phone: c.phone || c.Phone || '',
              total: parseFloat(c.balance || c.Balance || 0),
              creditLimit: parseFloat(c.creditLimit || c.CreditLimit || 0),
              invoices: c.invoiceCount || c.InvoiceCount || 0,
              lastOrder: c.lastOrderDate || c.LastOrderDate || ''
            }))

            // CRITICAL: Filter out customers with zero or negative balance
            const customersWithBalance = customers.filter(c => c.total > 0.01)

            console.log('Customer Report data loaded:', {
              totalCustomers: customers.length,
              customersWithBalance: customersWithBalance.length,
              totalOutstanding: customersWithBalance.reduce((sum, c) => sum + c.total, 0)
            })

            setReportData(prev => ({ ...prev, customers: customersWithBalance }))
          } else {
            console.error('Customer Report response not successful:', customersResponse)
            toast.error(customersResponse?.message || 'Failed to load customer data')
            setReportData(prev => ({ ...prev, customers: [] }))
          }
        } catch (error) {
          console.error('Error loading customers:', error)
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load customer report')
          setReportData(prev => ({ ...prev, customers: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'expenses') {
        try {
          setLoading(true)
          console.log('Loading Expenses report:', { from: dateRange.from, to: dateRange.to })

          const expensesResponse = await reportsAPI.getExpensesByCategory({
            fromDate: dateRange.from,
            toDate: `${dateRange.to}T23:59:59`,
            branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined
          }, { signal: ticket.signal })

          console.log('Expenses response:', expensesResponse)

          if (expensesResponse?.success && expensesResponse?.data) {
            const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#F97316', '#84CC16']
            const expenses = (expensesResponse.data || []).map((e, index) => ({
              categoryId: e.categoryId ?? e.CategoryId ?? e.id ?? index,
              categoryName: e.categoryName ?? e.CategoryName ?? e.name ?? e.Name ?? 'Uncategorized',
              totalAmount: Number(e.totalAmount ?? e.TotalAmount ?? e.amount ?? e.Amount ?? 0),
              expenseCount: Number(e.expenseCount ?? e.ExpenseCount ?? e.count ?? e.Count ?? 0),
              categoryColor: e.categoryColor ?? e.CategoryColor ?? e.color ?? e.Color ?? COLORS[index % COLORS.length]
            })).filter(e => e.totalAmount > 0)

            console.log('Expenses data loaded:', {
              categoryCount: expenses.length,
              totalExpenses: expenses.reduce((sum, e) => sum + e.totalAmount, 0)
            })

            setReportData(prev => ({ ...prev, expenses }))
          } else {
            console.error('Expenses response not successful:', expensesResponse)
            toast.error(expensesResponse?.message || 'Failed to load expense data')
            setReportData(prev => ({ ...prev, expenses: [] }))
          }
        } catch (error) {
          console.error('Error loading expenses:', error)
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load expense report')
          setReportData(prev => ({ ...prev, expenses: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'branch' || activeTab === 'route') {
        try {
          setLoading(true)
          const branchParams = {
            fromDate: dateRange.from,
            toDate: dateRange.to
          }
          if (appliedFilters.branch) branchParams.branchId = parseInt(appliedFilters.branch, 10)
          const branchRes = await reportsAPI.getBranchComparison(branchParams, { signal: ticket.signal })
          if (branchRes?.success && branchRes?.data) {
            const branchData = Array.isArray(branchRes.data)
              ? branchRes.data
              : (branchRes.data?.branches || branchRes.data?.items || [])
            setReportData(prev => ({ ...prev, branchComparison: branchData }))
          } else {
            setReportData(prev => ({ ...prev, branchComparison: [] }))
          }
        } catch (err) {
          const msg = err?.response?.status === 404
            ? 'This report is currently unavailable. Please try again later or contact support.'
            : (err?.response?.data?.message || 'Failed to load branch report')
          if (!err?._handledByInterceptor) toast.error(msg)
          setReportData(prev => ({ ...prev, branchComparison: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'aging') {
        try {
          setLoading(true)
          // FIX: Use agingAsOfDate instead of dateRange.to for historical aging analysis
          const agingRes = await reportsAPI.getAgingReport({
            asOfDate: agingAsOfDate || localDateString(new Date())
          }, { signal: ticket.signal })
          if (agingRes?.success && agingRes?.data) {
            setReportData(prev => ({ ...prev, agingReport: agingRes.data }))
          } else {
            setReportData(prev => ({ ...prev, agingReport: null }))
          }
        } catch (err) {
          if (!err?._handledByInterceptor) toast.error(err?.response?.data?.message || 'Failed to load aging report')
          setReportData(prev => ({ ...prev, agingReport: null }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'ap-aging') {
        try {
          setLoading(true)
          const apRes = await reportsAPI.getApAgingReport({
            asOfDate: agingAsOfDate || localDateString(new Date())
          }, { signal: ticket.signal })
          if (apRes?.success && apRes?.data) {
            setReportData(prev => ({ ...prev, apAgingReport: apRes.data }))
          } else {
            setReportData(prev => ({ ...prev, apAgingReport: null }))
          }
        } catch (err) {
          if (!err?._handledByInterceptor) toast.error(err?.response?.data?.message || 'Failed to load AP aging report')
          setReportData(prev => ({ ...prev, apAgingReport: null }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'cheque') {
        // FIX: Add Cheque Report tab data loading
        try {
          setLoading(true)
          const chequeRes = await reportsAPI.getChequeReport({
            fromDate: dateRange.from,
            toDate: dateRange.to
          }, { signal: ticket.signal })
          if (chequeRes?.success && chequeRes?.data) {
            setReportData(prev => ({ ...prev, chequeReport: chequeRes.data || [] }))
          } else {
            setReportData(prev => ({ ...prev, chequeReport: [] }))
          }
        } catch (err) {
          if (!err?._handledByInterceptor) toast.error(err?.response?.data?.message || 'Failed to load cheque report')
          setReportData(prev => ({ ...prev, chequeReport: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'profit-loss') {
        try {
          setLoading(true)
          console.log('Loading Profit & Loss report:', { from: dateRange.from, to: dateRange.to })

          const profitResponse = await profitAPI.getProfitReport(dateRange.from, dateRange.to, { signal: ticket.signal })

          console.log('Profit & Loss response:', profitResponse)

          if (profitResponse?.success && profitResponse?.data) {
            const profitData = profitResponse.data

            // CRITICAL: Format daily profit data for chart (convert date strings to Date objects)
            const formattedDailyProfit = (profitData.dailyProfit || []).map(day => ({
              date: day.date ? localDateString(new Date(day.date)) : day.date,
              sales: parseFloat(day.sales || 0),
              expenses: parseFloat(day.expenses || 0),
              profit: parseFloat(day.profit || 0)
            }))

            console.log('Profit & Loss data loaded:', {
              totalSales: profitData.totalSales,
              grossProfit: profitData.grossProfit,
              netProfit: profitData.netProfit,
              dailyProfitCount: formattedDailyProfit.length
            })

            setReportData(prev => ({
              ...prev,
              profitLoss: {
                totalSales: parseFloat(profitData.totalSales || 0),
                totalSalesWithVat: parseFloat(profitData.totalSalesWithVat || 0),
                totalPurchases: parseFloat(profitData.totalPurchases || 0),
                costOfGoodsSold: parseFloat(profitData.costOfGoodsSold || 0),
                estimatedCostLineCount: Number(profitData.estimatedCostLineCount || 0),
                totalExpenses: parseFloat(profitData.totalExpenses || 0),
                grossProfit: parseFloat(profitData.grossProfit || 0),
                grossProfitMargin: parseFloat(profitData.grossProfitMargin || 0),
                netProfit: parseFloat(profitData.netProfit || 0),
                netProfitMargin: parseFloat(profitData.netProfitMargin || 0),
                dailyProfit: formattedDailyProfit
              }
            }))
          } else {
            console.error('Profit & Loss response not successful:', profitResponse)
            toast.error(profitResponse?.message || 'Failed to load profit & loss data')
            setReportData(prev => ({ ...prev, profitLoss: null }))
          }
        } catch (error) {
          console.error('Error loading profit & loss:', error)
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load profit & loss report')
          setReportData(prev => ({ ...prev, profitLoss: null }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'branch-profit') {
        try {
          setLoading(true)
          const res = await profitAPI.getBranchProfit(dateRange.from, dateRange.to, { signal: ticket.signal })
          const raw = res?.data ?? res ?? []
          const branchData = Array.isArray(raw)
            ? raw
            : (raw?.branches || raw?.items || raw?.data || [])
          setReportData(prev => ({ ...prev, branchProfit: branchData }))
        } catch (err) {
          if (!err?._handledByInterceptor) toast.error('Failed to load branch profit. Please try again.')
          setReportData(prev => ({ ...prev, branchProfit: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'outstanding') {
        try {
          setLoading(true)
          // CRITICAL: Get ALL pending bills with NO date filter so real outstanding total shows (e.g. 10,864.41 AED)
          // Backend returns all pending/partial invoices when from/to omitted
          const pendingBillsResponse = await reportsAPI.getPendingBills({
            status: 'all'
          }, { signal: ticket.signal })
          console.log('Outstanding bills response:', pendingBillsResponse)
          // API returns { success, data: { items: [...], totalCount, page, pageSize, totalPages } }
          const rawData = pendingBillsResponse?.data
          const bills = Array.isArray(rawData)
            ? rawData
            : (rawData?.items ?? [])
          setReportData(prev => ({
            ...prev,
            outstandingBills: bills || []
          }))
        } catch (error) {
          console.error('Error loading outstanding bills:', error)
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load outstanding bills')
          setReportData(prev => ({
            ...prev,
            outstandingBills: []
          }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'collections') {
        try {
          setLoading(true)
          // days: 0 = everyone who owes money, however recent the invoice. Walk every page so the total is complete.
          const { items, complete } = await loadAllCustomerPages(
            (params) => reportsAPI.getOutstandingCustomers(params, { signal: ticket.signal }),
            { extraParams: { days: 0 } }
          )
          if (!ticket.isCurrent()) return
          if (!complete) toast.error('Some customers could not be loaded. This list and its total are incomplete.')
          setReportData(prev => ({ ...prev, collectionsList: items }))
        } catch (error) {
          if (!ticket.isCurrent()) return
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load collections list')
          // null = unknown. A failed load must never read as "all balances are settled".
          setReportData(prev => ({ ...prev, collectionsList: null }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'staff') {
        try {
          setLoading(true)
          // FIX: Pass route filter if applied
          const staffRes = await reportsAPI.getStaffPerformance({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined
          }, { signal: ticket.signal })
          if (staffRes?.success && staffRes?.data) {
            setReportData(prev => ({ ...prev, staffReport: staffRes.data || [] }))
          } else {
            setReportData(prev => ({ ...prev, staffReport: [] }))
          }
        } catch (error) {
          console.error('Error loading staff performance:', error)
          const msg = error?.response?.status === 404
            ? 'This report is currently unavailable. Please try again later or contact support.'
            : (error?.response?.data?.message || 'Failed to load staff performance')
          if (!error?._handledByInterceptor) toast.error(msg)
          setReportData(prev => ({ ...prev, staffReport: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'returns') {
        try {
          setLoading(true)
          const saleIdFromUrl = searchParams.get('saleId')
          const saleId = saleIdFromUrl ? parseInt(saleIdFromUrl, 10) : undefined
          const [returnsRes, categoriesRes, flagsRes] = await Promise.all([
            returnsAPI.getSaleReturnsPaged({
              fromDate: effectiveDateRange.from,
              toDate: effectiveDateRange.to,
              saleId: Number.isFinite(saleId) ? saleId : undefined,
              branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined,
              routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined,
              damageCategoryId: appliedFilters.damageCategory ? parseInt(appliedFilters.damageCategory, 10) : undefined,
              staffId: appliedFilters.staffId ? parseInt(appliedFilters.staffId, 10) : undefined,
              page: 1,
              pageSize: 50
            }, { signal: ticket.signal }),
            returnsAPI.getDamageCategories({ signal: ticket.signal }).catch(() => ({ success: true, data: [] })),
            returnsAPI.getFeatureFlags({ signal: ticket.signal }).catch(() => ({ success: true, data: {} }))
          ])
          const retData = returnsRes?.success && returnsRes?.data ? returnsRes.data : { items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 0 }
          const cats = (categoriesRes?.success && categoriesRes?.data) ? categoriesRes.data : []
          setReportData(prev => ({
            ...prev,
            returnsReport: {
              items: retData.items || retData.Items || [],
              totalCount: retData.totalCount ?? retData.TotalCount ?? 0,
              page: retData.page ?? 1,
              pageSize: retData.pageSize ?? retData.PageSize ?? 50,
              totalPages: retData.totalPages ?? retData.TotalPages ?? 0
            },
            damageCategories: Array.isArray(cats) ? cats : []
          }))
          if (flagsRes?.success && flagsRes?.data) {
            const d = flagsRes.data
            setReturnsFeatureFlags({
              returnsEnabled: d.returnsEnabled !== false,
              returnsRequireApproval: !!d.returnsRequireApproval
            })
          }
        } catch (error) {
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load returns report')
          setReportData(prev => ({
            ...prev,
            returnsReport: { items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 0 },
            damageCategories: []
          }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'damage') {
        try {
          setLoading(true)
          const res = await returnsAPI.getDamageReport({
            fromDate: effectiveDateRange.from,
            toDate: effectiveDateRange.to,
            branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined,
            routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined
          }, { signal: ticket.signal })
          const list = (res?.success && res?.data) ? res.data : []
          setReportData(prev => ({ ...prev, damageReport: Array.isArray(list) ? list : [] }))
        } catch (error) {
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load damage report')
          setReportData(prev => ({ ...prev, damageReport: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'credit-notes') {
        try {
          setLoading(true)
          const res = await returnsAPI.getCreditNotes({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            customerId: appliedFilters.customer ? parseInt(appliedFilters.customer, 10) : undefined
          }, { signal: ticket.signal })
          const list = (res?.success && res?.data) ? res.data : []
          setReportData(prev => ({ ...prev, creditNotesReport: Array.isArray(list) ? list : [] }))
        } catch (error) {
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load credit notes')
          setReportData(prev => ({ ...prev, creditNotesReport: [] }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'net-sales') {
        try {
          setLoading(true)
          const res = await reportsAPI.getSummaryReport({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            branchId: appliedFilters.branch ? parseInt(appliedFilters.branch, 10) : undefined,
            routeId: appliedFilters.route ? parseInt(appliedFilters.route, 10) : undefined
          }, { signal: ticket.signal })
          const d = (res?.success && res?.data) ? res.data : null
          const totalSales = d ? (parseFloat(d.totalSales ?? d.TotalSales ?? d.salesToday ?? d.SalesToday) || 0) : 0
          const totalReturns = d ? (parseFloat(d.totalReturns ?? d.TotalReturns ?? d.returnsToday ?? d.ReturnsToday) || 0) : 0
          const refundsPaid = d ? (parseFloat(d.refundsPaid ?? d.RefundsPaid ?? 0) || 0) : 0
          setReportData(prev => ({
            ...prev,
            netSalesReport: d ? { totalSales, totalReturns, netSales: totalSales - totalReturns, refundsPaid } : null
          }))
        } catch (error) {
          if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load net sales report')
          setReportData(prev => ({ ...prev, netSalesReport: null }))
        } finally {
          setLoading(false)
        }
      } else if (activeTab === 'ai') {
        try {
          const aiResponse = await reportsAPI.getAISuggestions({ periodDays: 30 }, { signal: ticket.signal })
          if (aiResponse?.success && aiResponse?.data) {
            const suggestions = []
            const aiData = aiResponse.data

            // Generate suggestions from AI data
            if (aiData.restockCandidates && aiData.restockCandidates.length > 0) {
              aiData.restockCandidates.slice(0, 3).forEach(product => {
                suggestions.push({
                  type: 'restock',
                  title: 'Low Stock Alert',
                  description: `${product.nameEn || product.sku} running low (${product.stockQty} units left)`,
                  action: 'Create Purchase Order',
                  priority: 'high'
                })
              })
            }

            if (aiData.promotionCandidates && aiData.promotionCandidates.length > 0) {
              aiData.promotionCandidates.slice(0, 2).forEach(product => {
                const margin = product.sellPrice && product.costPrice
                  ? ((product.sellPrice - product.costPrice) / product.sellPrice * 100).toFixed(1)
                  : '0'
                suggestions.push({
                  type: 'promotion',
                  title: 'Promotion Opportunity',
                  description: `${product.nameEn || product.sku} has high margin (${margin}%)`,
                  action: 'Create Promotion',
                  priority: 'medium'
                })
              })
            }

            if (aiData.pendingCustomers && aiData.pendingCustomers.length > 0) {
              aiData.pendingCustomers.slice(0, 2).forEach(customer => {
                suggestions.push({
                  type: 'customer',
                  title: 'Outstanding Payment',
                  description: `${customer.name} has outstanding balance of ${formatCurrency(customer.balance)}`,
                  action: 'Send Reminder',
                  priority: 'medium'
                })
              })
            }

            const stats = Array.isArray(aiData.topSellerStats) ? aiData.topSellerStats : []
            const topSellers = (aiData.topSellers || []).map((product, index) => ({
              id: product.id,
              name: product.nameEn || product.sku,
              unit: product.unitType,
              revenue: Number(stats[index]?.revenue ?? 0),
              quantity: Number(stats[index]?.quantity ?? 0),
            }))
            setReportData(prev => ({
              ...prev,
              aiSuggestions: suggestions,
              insightMeta: { topSellers, basis: aiData.rankingBasis || 'revenue', method: aiData.method || 'rule-based', periodDays: aiData.periodDays || 30, asOf: aiData.asOf || null },
            }))
          }
        } catch (error) {
          console.error('Error loading AI suggestions:', error)
        }
      }
      // Lazy load: mark this tab as loaded so we skip refetch when switching back
      tabDataCacheRef.current[tabCacheKey] = true
    } catch (error) {
      const requestKind = ticket.classify(error)
      if (requestKind !== 'error') return // superseded, timed out or cancelled: the notice explains it
      // Check if request was aborted (cancelled)
      const currentSignal = fetchAbortControllerRef.current?.signal
      if (error.name === 'AbortError' || (currentSignal && currentSignal.aborted)) {
        console.log('Request cancelled')
        return
      }

      // Don't show error for 429 (rate limit) - already handled by interceptor
      if (error?.response?.status === 429) {
        console.log('Rate limit exceeded, request throttled')
        // Reset fetching flag after delay
        setTimeout(() => {
          isFetchingRef.current = false
        }, 5000) // Wait 5 seconds before allowing next request
        return
      }

      // Skip logging when backend is down (connection blocked) to avoid console flood
      if (!error?.isConnectionBlocked && !error._logged) {
        console.error('Error loading report data:', error)
        error._logged = true
      }

      // Error toast is already handled by API interceptor with throttling
      // Don't show duplicate error messages
    } finally {
      if (ticket.isCurrent()) {
        setLoading(false)
        isFetchingRef.current = false
      }
      ticket.finish()
    }
  }, [dateRange, activeTab, appliedFilters, dateRange?.from, dateRange?.to, reportRequest.start])

  // Store latest fetchReportData in ref to avoid dependency issues
  useEffect(() => {
    fetchReportDataRef.current = fetchReportData
  }, [fetchReportData])

  // Sync activeTab with URL (on mount and when searchParams change, e.g. /reports?tab=outstanding)
  useEffect(() => {
    const tabFromUrl = searchParams.get('tab')
    const pathName = window.location.pathname

    if (pathName.includes('/outstanding')) {
      setActiveTab('outstanding')
      if (tabFromUrl !== 'outstanding') setSearchParams({ tab: 'outstanding' })
    } else if (tabFromUrl && tabs.find(t => t.id === tabFromUrl)) {
      setActiveTab(tabFromUrl)
    }
  }, [searchParams])

  // Listen for global data update events for instant refresh (with debouncing)
  useEffect(() => {
    let debounceTimer = null

    const handleDataUpdate = () => {
      // Skip if tab is changing or already fetching
      if (isTabChangingRef.current || isFetchingRef.current) {
        return
      }

      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }
      debounceTimer = setTimeout(() => {
        if (!isFetchingRef.current && !isTabChangingRef.current && fetchReportDataRef.current) {
          fetchReportDataRef.current(true)
        }
      }, 2000)
    }

    window.addEventListener('dataUpdated', handleDataUpdate)
    window.addEventListener('paymentCreated', handleDataUpdate)
    window.addEventListener('customerCreated', handleDataUpdate)

    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }
      window.removeEventListener('dataUpdated', handleDataUpdate)
      window.removeEventListener('paymentCreated', handleDataUpdate)
      window.removeEventListener('customerCreated', handleDataUpdate)
    }
  }, []) // Only set up listeners once, use ref for fetchReportData

  // Load products, customers for filters (branches/routes from shared context)
  useEffect(() => {
    const loadFilterData = async () => {
      try {
        const [productsRes, customersRes] = await Promise.all([
          productsAPI.getProducts({ page: 1, pageSize: 100 }),
          customersAPI.getCustomers({ page: 1, pageSize: 100 })
        ])
        if (productsRes?.success && productsRes?.data) {
          setProductsList(productsRes.data.items || [])
        }
        if (customersRes?.success && customersRes?.data) {
          setCustomersList(customersRes.data.items || [])
        }
      } catch (error) {
        console.error('Error loading filter data:', error)
      }
    }
    loadFilterData()
  }, [])

  const handleApplyFilters = () => {
    setAppliedFilters({ ...filters })
    tabDataCacheRef.current = {} // Clear cache to force refresh
    // Trigger immediate refresh by calling fetchReportData if available
    if (fetchReportDataRef.current && !isFetchingRef.current) {
      fetchReportDataRef.current(false) // false = not initial load
    }
  }

  // routesList derived from context (filtered by filters.branch) - no fetch

  // Initial load ONLY ONCE on mount (separate from dependency-based refreshes)
  useEffect(() => {
    // Only do initial load once
    if (hasInitialLoadRef.current) {
      return
    }

    // Wait 1 second before initial load to prevent mount-time flooding
    initialLoadTimeoutRef.current = setTimeout(() => {
      if (!hasInitialLoadRef.current && fetchReportDataRef.current && !isFetchingRef.current) {
        hasInitialLoadRef.current = true
        fetchReportDataRef.current(true)
      }
    }, 1000) // 1 second delay before initial load (reasonable)

    return () => {
      if (initialLoadTimeoutRef.current) {
        clearTimeout(initialLoadTimeoutRef.current)
        initialLoadTimeoutRef.current = null
      }
    }
  }, []) // Only run once on mount

  // BUG #2.5 FIX: Apply debounced search filter when it changes
  useEffect(() => {
    if (debouncedSearch !== appliedFilters.search) {
      setAppliedFilters(prev => ({ ...prev, search: debouncedSearch }))
      tabDataCacheRef.current = {} // Clear cache when search changes
    }
  }, [debouncedSearch, appliedFilters.search])

  // Handle dependency-based refreshes (dateRange, activeTab, filters change)
  useEffect(() => {
    // Skip if initial load hasn't happened yet
    if (!hasInitialLoadRef.current) {
      return
    }

    // Skip if already fetching or tab changing
    if (isFetchingRef.current || isTabChangingRef.current) {
      return
    }

    // Cleanup any pending timeouts
    if (fetchTimeoutRef.current) {
      clearTimeout(fetchTimeoutRef.current)
      fetchTimeoutRef.current = null
    }

    // Debounce requests to prevent too many API calls, but not too aggressively
    fetchTimeoutRef.current = setTimeout(() => {
      // Double-check conditions before fetching
      if (
        !isFetchingRef.current &&
        !isTabChangingRef.current &&
        fetchReportDataRef.current &&
        hasInitialLoadRef.current
      ) {
        fetchReportDataRef.current(true)
      }
    }, 1000) // 1 second debounce (reduced from 10 seconds for better UX)

    return () => {
      if (fetchTimeoutRef.current) {
        clearTimeout(fetchTimeoutRef.current)
        fetchTimeoutRef.current = null
      }
    }
  }, [dateRange, activeTab, appliedFilters]) // Only refresh when these change

  // Auto-refresh interval (separate useEffect) - DISABLED to prevent 429 errors
  useEffect(() => {
    // DISABLED: Auto-refresh causes too many requests
    // Users can manually refresh if needed
    return () => { }
  }, []) // Empty deps - never runs

  const handleExport = async (format) => {
    try {
      toast.loading(`Exporting ${format.toUpperCase()} report...`)
      const blob = await reportsAPI.exportReportPdf({ fromDate: dateRange.from, toDate: dateRange.to, format })

      // Create download link
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `report_${dateRange.from}_${dateRange.to}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)

      toast.dismiss()
      toast.success(`${format.toUpperCase()} report exported successfully!`)
    } catch (error) {
      console.error('Failed to export report:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to export report')
    }
  }

  const COLORS = ['#10B981', '#3B82F6', '#F59E0B', '#EF4444', '#8B5CF6']

  // Per-tab loading: show layout always; skeleton only in tab content area (Phase 2)
  const TabContentSkeleton = () => (
    <div className="space-y-4 rounded-lg border border-[#E5E7EB] bg-white p-6" role="status" aria-label="Loading report">
      <div className="skeleton h-6 w-1/3" aria-hidden="true" />
      <div className="skeleton h-4 w-full" aria-hidden="true" />
      <div className="skeleton h-4 w-5/6" aria-hidden="true" />
      <div className="skeleton h-32 w-full" aria-hidden="true" />
      <div className="skeleton h-4 w-2/3" aria-hidden="true" />
    </div>
  )

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 md:items-end" data-page-header>
        <div className="min-w-0">
          <h1 data-keep-size className="sr-only md:not-sr-only md:text-[28px] md:font-bold md:leading-[34px] md:tracking-[-0.022em] md:text-text-primary">Reports</h1>
          {/* Which report this is; the period shows in the picker below, so it is not repeated here. */}
          {(() => { const g = tabGroups.find((x) => x.tabs.some((t) => t.id === activeTab)); const t = g?.tabs.find((x) => x.id === activeTab); return t ? <p className="hidden text-[15px] text-neutral-500 md:mt-0.5 md:block">{g.label} · {t.name}</p> : null })()}
        </div>
        {reportSource === 'operating' && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => fetchReportData()} title="Refresh" aria-label="Refresh" className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)]">
              <RefreshCw className="h-4 w-4" aria-hidden />
            </button>
            <button type="button" aria-label="Export PDF" onClick={() => handleExport('pdf')} className="btn btn-secondary">
              <Download className="h-4 w-4" aria-hidden />Export PDF
            </button>
          </div>
        )}
      </div>

      {/* Row 1: report switcher + refresh/export */}
      {/* Reporting Source Selector */}
      {isFrozenHub1 && (
      <div className="flex items-center justify-between flex-wrap gap-2 bg-white border border-neutral-200 rounded-lg p-2.5 shrink-0 shadow-sm">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-bold text-neutral-500 mr-1 hidden sm:inline">Data Source:</span>
          <button
            type="button"
            onClick={() => setReportSource('operating')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
 reportSource === 'operating'
 ? 'bg-primary-600 text-white shadow-sm'
 : 'text-neutral-700 bg-neutral-100 hover:bg-neutral-200'
 }`}
          >
            Current (Active)
          </button>
          <button
            type="button"
            onClick={() => setReportSource('legacy')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition flex items-center gap-1.5 ${
 reportSource === 'legacy'
 ? 'bg-warning-fg text-white shadow-sm'
 : 'text-warning-fg bg-warning-bg hover:bg-warning-border'
 }`}
          >
            <span>{archiveName} (Historical)</span>
            <span className={`text-xs font-bold px-1.5 py-0.2 rounded-full ${reportSource === 'legacy' ? 'bg-warning-fg text-white' : 'bg-warning-bg text-warning-fg'}`}>Archive</span>
          </button>
          <button
            type="button"
            onClick={() => setReportSource('comparative')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition flex items-center gap-1.5 ${
 reportSource === 'comparative'
 ? 'bg-primary-600 text-white shadow-sm'
 : 'text-slate-700 bg-slate-50 hover:bg-slate-100'
 }`}
          >
            <span>Comparative Overview</span>
            <span className={`text-xs font-bold px-1.5 py-0.2 rounded-full ${reportSource === 'comparative' ? 'bg-primary-600 text-white' : 'bg-slate-50 text-slate-700'}`}>Side-by-Side</span>
          </button>
        </div>
      </div>
      )}

      {reportSource === 'legacy' && (
        <div className="space-y-4 p-1">
          <div className="rounded-xl border border-warning-border bg-warning-bg/80 p-4 text-xs text-warning-fg flex items-start gap-3 shadow-sm">
            <TrendingUp className="h-5 w-5 text-warning-fg shrink-0 mt-0.5" />
            <div>
              <h3 className="font-bold text-sm text-warning-fg ">{archiveName} — Historical Figures</h3>
              <p className="mt-1 text-warning-fg leading-relaxed">
                Totals from your imported archive{legacyArchive.issuerTaxId ? ` (TRN ${legacyArchive.issuerTaxId})` : ''}. Kept for reference,
                audits and customer opening balances.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-neutral-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-neutral-500 ">Historical Total Sales</div>
              <div className="mt-1 text-xl font-bold text-neutral-900">{formatCurrency(legacyMetrics?.activeGrandTotal ?? 0)}</div>
              <div className="mt-0.5 text-xs text-neutral-500">{(legacyMetrics?.activeInvoices ?? 0).toLocaleString()} active bills</div>
            </div>
            <div className="bg-white rounded-xl border border-neutral-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-neutral-500 ">Historical Collections</div>
              <div className="mt-1 text-xl font-bold text-emerald-600"><span className={moneyTone('paid', legacyMetrics?.activePaidTotal ?? 0)}>{formatCurrency(legacyMetrics?.activePaidTotal ?? 0)}</span></div>
              <div className="mt-0.5 text-xs text-neutral-500">{(legacyMetrics?.clearedPayments ?? 0).toLocaleString()} cleared receipts</div>
            </div>
            <div className="bg-white rounded-xl border border-neutral-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-neutral-500 ">Cutover Receivables (Pending)</div>
              <div className="mt-1 text-xl font-bold text-neutral-900"><span className={moneyTone('due', legacyMetrics?.positiveOutstandingSum ?? 0)}>{formatCurrency(legacyMetrics?.positiveOutstandingSum ?? 0)}</span></div>
              <div className="mt-0.5 text-xs text-neutral-500">{legacyMetrics?.positiveOutstandingCount ?? 0} pending bills</div>
            </div>
            <div className="bg-white rounded-xl border border-neutral-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-neutral-500 ">Approved Transferred AR</div>
              <div className="mt-1 text-xl font-bold text-blue-600">{formatCurrency(legacyMetrics?.customerOpeningReceivablesTotal ?? 0)}</div>
              <div className="mt-0.5 text-xs text-neutral-500">{legacyArList.length} customers</div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-neutral-200 overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 ">Top Historical Customer Receivables</h3>
                <p className="text-xs text-neutral-500">{legacyArList.length} customer accounts with approved opening balances transferred at cutover</p>
              </div>
              <Link to="/billing-history?status=unpaid" className="text-xs font-semibold text-primary-700 hover:underline">
                View all pending bills &rarr;
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-neutral-200 text-xs">
                <thead className="bg-neutral-50 text-neutral-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Customer Name</th>
                    <th className="px-4 py-2.5 text-center">Reconciled Bills</th>
                    <th className="px-4 py-2.5 text-left">Cutoff Date</th>
                    <th className="px-4 py-2.5 text-right">Approved Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 bg-white">
                  {legacyArList.slice(0, 10).map((r) => (
                    <tr key={r.id} className="hover:bg-neutral-50">
                      <td className="px-4 py-2.5 font-medium text-neutral-900">{r.customerName}</td>
                      <td className="px-4 py-2.5 text-center text-neutral-600">{r.reconciledInvoicesCount} invoices</td>
                      <td className="px-4 py-2.5 text-neutral-500">{new Date(r.cutoffDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                      <td className="px-4 py-2.5 text-right font-bold text-neutral-900"><span className={moneyTone('due', r.openingBalance)}>{formatCurrency(r.openingBalance)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {reportSource === 'comparative' && (
        <div className="space-y-4 p-1">
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-xs text-slate-700 flex items-start gap-3 shadow-sm">
            <TrendingUp className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-bold text-sm text-slate-700 ">Comparative Performance Overview</h3>
              <p className="mt-1 text-slate-700 leading-relaxed">
                Current activity next to the imported archive. Figures not yet available for current activity show a dash.
              </p>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-neutral-200 overflow-hidden shadow-sm">
            <table className="min-w-full divide-y divide-neutral-200 text-xs">
              <thead className="bg-neutral-50 text-neutral-600 font-semibold">
                <tr>
                  <th className="px-4 py-3 text-left ">Metric</th>
                  <th className="px-4 py-3 text-right text-neutral-900">Current</th>
                  <th className="px-4 py-3 text-right text-warning-fg">Historical</th>
                  <th className="px-4 py-3 text-right text-neutral-900 font-bold">Combined Lifetime ERP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 bg-white">
                {/* Every figure comes from the API: no fixed numbers (previous rows were hard-coded). */}
                <tr className="hover:bg-neutral-50">
                  <td className="px-4 py-3 font-semibold text-neutral-900">Total Invoices Issued</td>
                  <td className="px-4 py-3 text-right font-medium text-neutral-900">—</td>
                  <td className="px-4 py-3 text-right font-medium text-warning-fg">{legacyArchive.invoiceCount.toLocaleString('en-US')} bills</td>
                  <td className="px-4 py-3 text-right font-bold text-neutral-900">—</td>
                </tr>
                <tr className="hover:bg-neutral-50">
                  <td className="px-4 py-3 font-semibold text-neutral-900">Sales Revenue</td>
                  <td className="px-4 py-3 text-right font-medium text-neutral-900">{reportData.summary?.totalSales != null ? formatCurrency(reportData.summary.totalSales) : '—'}</td>
                  <td className="px-4 py-3 text-right font-medium text-warning-fg">{legacyMetrics ? formatCurrency(legacyMetrics.activeGrandTotal ?? 0) : '—'}</td>
                  <td className="px-4 py-3 text-right font-bold text-neutral-900">{legacyMetrics && reportData.summary?.totalSales != null ? formatCurrency(Number(reportData.summary.totalSales) + Number(legacyMetrics.activeGrandTotal ?? 0)) : '—'}</td>
                </tr>
                <tr className="hover:bg-neutral-50">
                  <td className="px-4 py-3 font-semibold text-neutral-900">Collections Received</td>
                  <td className="px-4 py-3 text-right font-medium text-neutral-900">—</td>
                  <td className="px-4 py-3 text-right font-medium text-warning-fg">{legacyMetrics ? formatCurrency(legacyMetrics.activePaidTotal ?? 0) : '—'}</td>
                  <td className="px-4 py-3 text-right font-bold text-neutral-900">—</td>
                </tr>
                <tr className="hover:bg-neutral-50">
                  <td className="px-4 py-3 font-semibold text-neutral-900">Receivables Outstanding</td>
                  <td className="px-4 py-3 text-right font-bold text-neutral-900">—</td>
                  <td className="px-4 py-3 text-right font-bold text-warning-fg">{legacyMetrics ? formatCurrency(legacyMetrics.positiveOutstandingSum ?? 0) : '—'}</td>
                  <td className="px-4 py-3 text-right font-bold text-neutral-900">—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportSource === 'operating' && (
        <>
      {/* Report navigation: areas as underline tabs, then the reports of that area with the period and filters on the same row. No card around it. */}
      <section className="shrink-0" aria-label="Choose report and period">
          <ReportSwitcher
        groups={tabGroups}
        activeId={activeTab}
        onChange={handleTabChange}
        right={<div className="flex items-center gap-2">
        {(() => {
          const opts = [['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['month', 'This month'], ['lastMonth', 'Last month'], ['year', 'This year']]
          const cur = opts.find(([id]) => { const r = periodPresets.find((x) => x.id === id)?.range(); return r && r.from === dateRange.from && r.to === dateRange.to })?.[0] ?? 'custom'
          return (
            <FilterSelect
              label="Period"
              value={cur}
              idleValue={cur}
              onChange={(id) => { if (id === 'custom') { setFiltersExpanded(true); return } const r = periodPresets.find((x) => x.id === id)?.range(); if (r) setDateRange(r) }}
              options={[...opts.map(([value, label]) => ({ value, label })), { value: 'custom', label: cur === 'custom' ? rangeLabel(dateRange.from, dateRange.to) : 'Custom dates…' }]}
            />
          )
        })()}
        <div className="relative shrink-0">
          <button type="button" aria-expanded={filtersExpanded}
            onClick={() => setFiltersExpanded((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[rgba(118,118,128,0.12)] px-3.5 text-[14px] font-medium text-text-primary hover:bg-[rgba(118,118,128,0.18)]">
            <Filter className="h-4 w-4" aria-hidden />
            <span>Filters</span>
            {(moreFilterCount + (filters.branch ? 1 : 0) + (filters.route ? 1 : 0)) > 0 && (
              <span className="rounded-full bg-primary-600 px-1.5 text-xs font-semibold text-white">{moreFilterCount + (filters.branch ? 1 : 0) + (filters.route ? 1 : 0)}</span>
            )}
          </button>
          {filtersExpanded && (
            <>
              <button type="button" aria-label="Close filters" tabIndex={-1} onClick={() => setFiltersExpanded(false)} className="hb-fade-in fixed inset-0 z-40 bg-black/30 sm:bg-transparent" />
              <div className="hb-dialog-in fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] space-y-3 overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-4 sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-1 sm:w-80 sm:rounded-xl">
                <p className="text-sm font-semibold text-slate-900">Filters</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-medium text-slate-600">From
                    <input type="date" aria-label="From Date" value={dateRange.from}
                      onChange={(e) => setDateRange((prev) => ({ ...prev, from: e.target.value }))}
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm" />
                  </label>
                  <label className="block text-xs font-medium text-slate-600">To
                    <input type="date" aria-label="To Date" value={dateRange.to}
                      onChange={(e) => setDateRange((prev) => ({ ...prev, to: e.target.value }))}
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm" />
                  </label>
                </div>
                <label className="block text-xs font-medium text-slate-600">Branch
                  <select aria-label="Branch" value={filters.branch}
                    onChange={(e) => setFilter({ branch: e.target.value, route: '' })}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">
                    <option value="">All branches</option>
                    {branchesList.map((b) => <option key={b.id} value={String(b.id)}>{b.name || 'Branch'}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">Route
                  <select aria-label="Route" value={filters.route}
                    onChange={(e) => setFilter({ route: e.target.value })}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">
                    <option value="">All routes</option>
                    {routesList.map((r) => <option key={r.id} value={String(r.id)}>{r.name || 'Route'}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">Product
                  <select value={filters.product} onChange={(e) => setFilter({ product: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">
                    <option value="">All products</option>
                    {productsList.map((x) => <option key={x.id} value={x.id?.toString()}>{x.nameEn || x.sku || 'Unknown'}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">Customer
                  <select value={filters.customer} onChange={(e) => setFilter({ customer: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">
                    <option value="">All customers</option>
                    {customersList.map((x) => <option key={x.id} value={x.id?.toString()}>{x.name || 'Unknown'}</option>)}
                  </select>
                </label>
                {activeTab === 'sales' && (
                  <label className="block text-xs font-medium text-slate-600">Status
                    <select value={filters.status} onChange={(e) => setFilter({ status: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">
                      <option value="">All status</option>
                      <option value="Paid">Paid</option>
                      <option value="Pending">Pending</option>
                      <option value="Partial">Partial</option>
                    </select>
                  </label>
                )}
                {activeTab === 'returns' && (
                  <>
                    <label className="block text-xs font-medium text-slate-600">Damage category
                      <select value={filters.damageCategory} onChange={(e) => setFilter({ damageCategory: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">
                        <option value="">All categories</option>
                        {(reportData.damageCategories || []).map((dc) => <option key={dc.id} value={String(dc.id)}>{dc.name || 'Unknown'}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-600">Staff user ID
                      <input aria-label="Optional" type="number" min="1" placeholder="Optional" value={filters.staffId} onChange={(e) => setFilter({ staffId: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm" />
                    </label>
                  </>
                )}
                <div className="flex items-center justify-between pt-1">
                  <button type="button" onClick={() => setFilter({ branch: '', route: '', product: '', customer: '', status: '', damageCategory: '', staffId: '' })} className="min-h-10 px-1 text-sm font-medium text-slate-600 hover:text-slate-900">Clear all</button>
                  <button type="button" onClick={() => setFiltersExpanded(false)} className="h-10 rounded-lg bg-primary-600 px-5 text-sm font-medium text-white hover:bg-primary-700">Done</button>
                </div>
              </div>
            </>
          )}
        </div>
        </div>} />
      </section>

      {/* Report body fills the remaining height and scrolls on its own */}
      <LoadStatusNotice phase={reportRequest.phase} onCancel={reportRequest.cancel} onRetry={() => fetchReportDataRef.current?.(true)} className="mb-2" />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-auto p-0.5">
          {loading ? (
            <TabContentSkeleton />
          ) : (
          <>
          {/* Summary Tab */}
          {activeTab === 'summary' && reportData.summary && (
            <div className="space-y-4">
              <StatStrip
                items={[
                  { label: 'Total sales', value: <CountUp value={reportData.summary.totalSales || 0} format={moneyFig} /> },
                  { label: 'Total purchases', value: <CountUp value={reportData.summary.totalPurchases || 0} format={moneyFig} /> },
                  { label: 'Total expenses', value: <CountUp value={reportData.summary.totalExpenses || 0} format={moneyFig} /> },
                  { label: 'Net profit', value: <span className={(reportData.summary.netProfit || 0) < 0 ? 'text-error-fg' : 'text-text-primary'}><CountUp value={reportData.summary.netProfit || 0} format={moneyFig} /></span> },
                ]}
              />

              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                  <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Sales trend</h3>
                  {reportData.sales.length > 0 ? (
                    <ResponsiveContainer width="100%" height={chartHeight(reportData.sales.length)}>
                      <AreaChart data={reportData.sales}>
                        <defs>
                          <linearGradient id="hbSalesTrendFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#0066CC" stopOpacity={0.14} />
                            <stop offset="100%" stopColor="#0066CC" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#ECECF0" vertical={false} />
                        <XAxis dataKey="date" axisLine={false} tickLine={false} tickFormatter={shortDay} minTickGap={24} tick={{ fontSize: 12, fill: '#6e6e73' }} />
                        <YAxis axisLine={false} tickLine={false} tickFormatter={compactNumber} width={44} tick={{ fontSize: 12, fill: '#6e6e73' }} />
                        <Tooltip formatter={(value) => formatCurrency(value)} />
                        <Area type="monotone" dataKey="amount" stroke="#0066CC" strokeWidth={2} fill="url(#hbSalesTrendFill)" dot={false} activeDot={{ r: 4, fill: '#0066CC', stroke: '#fff', strokeWidth: 2 }} />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex items-center justify-center h-64 text-neutral-500">
                      No sales in this date range
                    </div>
                  )}
                </div>

                <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                  <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Expense breakdown</h3>
                  {reportData.expenses?.length > 0 ? (
                    <ul className="space-y-4">
                      {(() => {
                        const rows = reportData.expenses.slice(0, 8)
                        const total = reportData.expenses.reduce((a, r) => a + (Number(r.totalAmount) || 0), 0) || 1
                        return rows.map((row) => {
                          const pct = Math.max(0, Math.round(((Number(row.totalAmount) || 0) / total) * 100))
                          return (
                            <li key={row.categoryId} className="text-sm">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="truncate font-medium text-neutral-800">{row.categoryName}</span>
                                <span className="shrink-0 tabular-nums">
                                  <span className="font-semibold text-neutral-900">{moneyText(formatCurrency(row.totalAmount))}</span>
                                  <span className="ml-2 text-xs text-neutral-500">{pct}%</span>
                                </span>
                              </div>
                              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-neutral-100" aria-hidden="true">
                                <div className="h-full rounded-full bg-[#5E5CE6]" style={{ width: `${pct}%` }} />
                              </div>
                            </li>
                          )
                        })
                      })()}
                    </ul>
                  ) : (
                    <div className="flex items-center justify-center h-32 text-neutral-500">
                      {(reportData.summary?.totalExpenses || 0) > 0 ? 'Category totals are not available' : 'No expenses in this date range'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Sales Tab */}
          {activeTab === 'sales' && (
            <div className="space-y-6">
              {loadingSales ? (
                <LoadingCard message="Loading sales data..." />
              ) : (
                <>
                  <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                    <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Sales Performance</h3>
                    {reportData.sales.length > 0 ? (
                      <ResponsiveContainer width="100%" height={chartHeight(reportData.sales.length)}>
                        <BarChart data={reportData.sales}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#ECECF0" />
                          <XAxis dataKey="date" axisLine={false} tickLine={false} tickFormatter={shortDay} minTickGap={24} tick={{ fontSize: 12, fill: '#6e6e73' }} />
                          <YAxis axisLine={false} tickLine={false} tickFormatter={compactNumber} width={44} tick={{ fontSize: 12, fill: '#6e6e73' }} />
                          <Tooltip formatter={(value) => formatCurrency(value)} />
                          <Bar dataKey="amount" fill="#34C759" radius={[6, 6, 2, 2]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="flex items-center justify-center h-64 text-neutral-500">
                        No sales data available for the selected period
                      </div>
                    )}
                  </div>

                  {/* Sales Table with Status Colors */}
                  {reportData.salesList && reportData.salesList.length > 0 && (
                    <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-neutral-200">
                        <h3 className="text-lg font-semibold text-neutral-900">Sales Details</h3>
                        {reportData.salesPartial && (
                          <p className="mt-1 text-sm text-warning-fg" role="status">
                            Showing the first {reportData.salesPartial.shown} of {reportData.salesPartial.total} invoices. Narrow the date range to see the rest.
                          </p>
                        )}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full divide-y divide-neutral-200">
                          <thead className="bg-neutral-50">
                            <tr>
                              <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Invoice No</th>
                              <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Date</th>
                              <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Customer</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Total</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Paid</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Balance</th>
                              <th className="px-4 py-3 text-center text-xs font-medium text-neutral-500 ">Status</th>
                            </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-neutral-200">
                            {reportData.salesList.map((sale, idx) => {
                              // Color coding: Paid = green, Pending = orange, Overdue = red
                              const statusColor = sale.status === 'Paid'
                                ? 'bg-green-100 text-green-800'
                                : sale.isOverdue
                                  ? 'bg-red-100 text-red-800'
                                  : sale.status === 'Partial'
                                    ? 'bg-yellow-100 text-yellow-800'
                                    : 'bg-slate-50 text-slate-700'

                              return (
                                <tr key={idx} className="hover:bg-neutral-50">
                                  <td className="px-4 py-3 whitespace-nowrap text-sm font-medium text-neutral-900">
                                    {sale.invoiceNo}
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-500">
                                    {new Date(sale.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-900">
                                    {sale.customerName || 'Cash Customer'}
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-neutral-900">
                                    {formatCurrency(sale.grandTotal || 0)}
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-neutral-600">
                                    <span className={moneyTone('paid', sale.paidAmount || 0)}>{formatCurrency(sale.paidAmount || 0)}</span>
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap text-sm text-right font-medium">
                                    <span className={sale.balance > 0.01 ? 'text-text-primary' : 'text-success-fg'}>
                                      <span className={moneyTone('due', sale.balance || 0)}>{formatCurrency(sale.balance || 0)}</span>
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap text-center">
                                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusColor}`}>
                                      {sale.status}
                                      {sale.isOverdue && ' (Overdue)'}
                                    </span>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Products Tab */}
          {activeTab === 'products' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                  <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Top Products by Sales</h3>
                  {reportData.products && reportData.products.length > 0 ? (
                    <div className="space-y-4">
                      {reportData.products.map((product, index) => (
                        <div key={index} className="flex items-center justify-between p-4 bg-neutral-50 rounded-lg hover:bg-neutral-100 transition-colors">
                          <div className="flex items-center flex-1">
                            <div className="w-10 h-10 bg-primary-100 rounded-full flex items-center justify-center mr-3">
                              <span className="text-primary-600 font-semibold">#{index + 1}</span>
                            </div>
                            <div>
                              <p className="font-medium text-neutral-900">{product.name}</p>
                              {product.qty > 0 && (
                                <p className="text-sm text-neutral-600">
                                  Quantity Sold: {product.qty.toLocaleString()}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="font-semibold text-neutral-900">{formatCurrency(product.sales)}</p>
                            <p className="text-sm text-neutral-600">Total Sales</p>
                          </div>
                        </div>
                      ))}
                      <div className="mt-4 pt-4 border-t border-neutral-200">
                        <div className="flex items-center justify-between">
                          <p className="font-semibold text-neutral-900">Total Sales</p>
                          <p className="font-bold text-lg text-success-fg">
                            {formatCurrency(
                              reportData.products.reduce((sum, p) => sum + (p.sales || 0), 0)
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <EmptyState compact icon={PieChart} title="No product sales data available" description="Try selecting a different date range" />
                  )}
                </div>

                <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                  <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Product Sales Distribution</h3>
                  {reportData.products && reportData.products.length > 0 ? (
                    <ResponsiveContainer width="100%" height={chartHeight(Math.min(10, reportData.products.length))}>
                      <BarChart data={reportData.products.slice(0, 10)}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#ECECF0" />
                        <XAxis
                          dataKey="name"
                          angle={-45}
                          textAnchor="end"
                          height={100}
                          interval={0}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis axisLine={false} tickLine={false} tickFormatter={compactNumber} width={44} tick={{ fontSize: 12, fill: '#6e6e73' }} />
                        <Tooltip formatter={(value) => formatCurrency(value)} />
                        <Bar dataKey="sales" fill="#34C759" radius={[6, 6, 2, 2]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex items-center justify-center h-64 text-neutral-500">
                      No product sales data available for chart
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Customers / Overdue tabs */}
          {(activeTab === 'customers' || activeTab === 'overdue') && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">
                  {activeTab === 'overdue'
                    ? 'Overdue accounts (invoice date 30+ days ago, unpaid)'
                    : 'Outstanding customers (unpaid invoice at least 1 day old)'}
                </h3>
                {reportData.customers && reportData.customers.length > 0 ? (
                  <div className="space-y-4">
                    {reportData.customers.map((customer, index) => (
                      <div key={customer.id || index} className="flex items-center justify-between p-4 bg-neutral-50 rounded-lg hover:bg-neutral-100 transition-colors">
                        <div className="flex-1">
                          <p className="font-medium text-neutral-900">{customer.name}</p>
                          {customer.phone && (
                            <p className="text-sm text-neutral-600">
                              Phone: {customer.phone}
                            </p>
                          )}
                          {customer.creditLimit > 0 && (
                            <p className="text-sm text-neutral-500">
                              Credit Limit: {formatCurrency(customer.creditLimit)}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className={`font-semibold text-lg ${customer.total > (customer.creditLimit * 0.8)
 ? 'text-error-fg'
 : customer.total > (customer.creditLimit * 0.5)
 ? 'text-yellow-600'
 : 'text-neutral-900'
                            }`}>
                            {formatCurrency(customer.total)}
                          </p>
                          <p className="text-sm text-neutral-600">Outstanding Balance</p>
                          {customer.creditLimit > 0 && (
                            <p className="text-xs text-neutral-500 mt-1">
                              {((customer.total / customer.creditLimit) * 100).toFixed(1)}% of limit
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                    <div className="mt-4 pt-4 border-t border-neutral-200">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-neutral-900">Total Outstanding</p>
                        <p className="font-bold text-lg text-error-fg">
                          {formatCurrency(
                            reportData.customers.reduce((sum, c) => sum + (c.total || 0), 0)
                          )}
                        </p>
                      </div>
                      <p className="text-sm text-neutral-600 mt-1">
                        {reportData.customers.length} {reportData.customers.length === 1 ? 'customer' : 'customers'} with outstanding balance
                      </p>
                    </div>
                  </div>
                ) : (
                  <EmptyState
                    compact
                    icon={FileText}
                    title="No matching customers found"
                    description={activeTab === 'overdue'
                      ? 'No unpaid invoices older than 30 days for these customers.'
                      : 'Try a different days filter or confirm customers have open balances.'}
                  />
                )}
              </div>
            </div>
          )}

          {/* Expenses Tab */}
          {activeTab === 'expenses' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                  <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Expense Breakdown by Category</h3>
                  {reportData.expenses && reportData.expenses.length > 0 ? (
                    <div className="space-y-4">
                      {reportData.expenses.map((expense, index) => (
                        <div key={index} className="flex items-center justify-between p-4 bg-neutral-50 rounded-lg">
                          <div className="flex items-center">
                            <div
                              className="w-4 h-4 rounded-full mr-3"
                              style={{ backgroundColor: expense.categoryColor }}
                            />
                            <div>
                              <p className="font-medium text-neutral-900">{expense.categoryName}</p>
                              <p className="text-sm text-neutral-600">
                                {expense.expenseCount} {expense.expenseCount === 1 ? 'expense' : 'expenses'}
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="font-semibold text-neutral-900"><span className={moneyTone('out', expense.totalAmount)}>{formatCurrency(expense.totalAmount)}</span></p>
                            <p className="text-sm text-neutral-600">
                              {reportData.summary && reportData.summary.totalExpenses > 0
                                ? ((expense.totalAmount / reportData.summary.totalExpenses) * 100).toFixed(1)
                                : 0}%
                            </p>
                          </div>
                        </div>
                      ))}
                      <div className="mt-4 pt-4 border-t border-neutral-200">
                        <div className="flex items-center justify-between">
                          <p className="font-semibold text-neutral-900">Total Expenses</p>
                          <p className="font-bold text-lg text-neutral-900">
                            <span className={moneyTone('out', 
                              reportData.expenses.reduce((sum, e) => sum + (e.totalAmount || 0), 0)
                            )}>{formatCurrency(
                              reportData.expenses.reduce((sum, e) => sum + (e.totalAmount || 0), 0)
                            )}</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <EmptyState
                      compact
                      title={`No data found for ${dateRange.from} to ${dateRange.to}`}
                      description="Try expanding the date range or check that expenses exist in this period."
                      primaryAction={{ label: 'Retry', onClick: () => fetchReportData(true) }}
                    />
                  )}
                </div>

                <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                  <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Expense Distribution</h3>
                  {reportData.expenses && reportData.expenses.length > 0 ? (
                    <ResponsiveContainer width="100%" height={reportData.expenses.length <= 3 ? 220 : 300}>
                      <RechartsPieChart>
                        <Pie
                          data={reportData.expenses.map(e => ({
                            name: e.categoryName,
                            value: e.totalAmount
                          }))}
                          cx="50%"
                          cy="50%"
                          labelLine={false}
                          label={(props) => {
                                                        const frac = typeof props?.percent === 'number' ? props.percent : Number(props?.percent) || 0
                            return `${(frac * 100).toFixed(0)}%`
                          }}
                          outerRadius="70%"
                          fill="#8884d8"
                          dataKey="value"
                        >
                          {reportData.expenses.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.categoryColor || COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(value) => formatCurrency(value)} />
                        <Legend />
                      </RechartsPieChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState
                      compact
                      title={`No data found for ${dateRange.from} to ${dateRange.to}`}
                      description="Try expanding the date range or check that expenses exist in this period."
                      primaryAction={{ label: 'Retry', onClick: () => fetchReportData(true) }}
                    />
                  )}
                </div>
              </div>

              {reportData.summary && reportData.summary.totalExpenses > 0 && (
                <div className="from-red-50 rounded-lg p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-error-fg">Total Expenses for Selected Period</p>
                      <p className="text-3xl font-bold text-red-900 mt-2">
                        <span className={moneyTone('out', reportData.summary.totalExpenses || 0)}>{formatCurrency(reportData.summary.totalExpenses || 0)}</span>
                      </p>
                    </div>
                    <TrendingDown className="h-12 w-12 text-error-fg" />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Branch Report Tab */}
          {activeTab === 'branch' && (
            <div className="space-y-6">
              <p className="text-sm text-neutral-600">Branch comparison with profitability metrics</p>
              {reportData.branchComparison?.length > 0 ? (
                <>
                  {reportData.branchComparison[0] && (() => {
                    const topBranch = reportData.branchComparison[0]
                    // FIX: Use profitability (margin %) instead of just sales volume for "Top Performer"
                    const branchesWithMargin = reportData.branchComparison.map(b => ({
                      ...b,
                      marginPercent: b.totalSales > 0 ? ((b.profit || 0) / b.totalSales * 100) : 0
                    }))
                    const topByMargin = branchesWithMargin.reduce((top, b) => 
                      b.marginPercent > top.marginPercent ? b : top, branchesWithMargin[0]
                    )
                    const isTopByMargin = topBranch.branchId === topByMargin.branchId
                    return (
                      <div className={`rounded-lg p-6 border-2 ${isTopByMargin ? 'from-green-50 border-success-border' : 'to-yellow-50 border-warning-border'}`}>
                        <p className="text-sm font-medium text-warning-fg">🏆 Top Branch {isTopByMargin ? '(by Profitability)' : '(by Sales Volume)'}</p>
                        <p className="text-xl font-bold text-warning-fg mt-1">{topBranch.branchName}</p>
                        <p className="text-2xl font-bold text-warning-fg mt-2">{formatCurrency(topBranch.totalSales || 0)}</p>
                        {topBranch.totalSales > 0 && (
                          <p className="text-sm text-neutral-600 mt-1">
                            Profit Margin: <span className={`font-semibold ${
 ((topBranch.profit || 0) / topBranch.totalSales * 100) >= 20 ? 'text-success-fg' :
 ((topBranch.profit || 0) / topBranch.totalSales * 100) >= 10 ? 'text-yellow-600' :
 'text-error-fg'
 }`}>
                              {((topBranch.profit || 0) / topBranch.totalSales * 100).toFixed(1)}%
                            </span>
                          </p>
                        )}
                        {topBranch.growthPercent != null && (
                          <span className={`inline-flex items-center mt-2 text-sm font-medium ${(topBranch.growthPercent || 0) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                            {(topBranch.growthPercent || 0) >= 0 ? '↑' : '↓'} {Math.abs(topBranch.growthPercent || 0).toFixed(1)}% vs previous period
                          </span>
                        )}
                      </div>
                    )
                  })()}
                  <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-neutral-200">
                        <thead className="bg-neutral-50">
                          <tr>
                            <th className="px-2 py-3 text-left text-xs font-medium text-neutral-500 w-8" />
                            <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Rank</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Branch</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Sales</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">COGS</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Expenses</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Profit</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Margin %</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Growth</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200">
                          {reportData.branchComparison.map((row, idx) => {
                            const routes = row.routes || []
                            const hasRoutes = routes.length > 0
                            const isExpanded = expandedBranchId === row.branchId
                            return (
                              <React.Fragment key={row.branchId}>
                                <tr className="hover:bg-primary-50">
                                  <td className="px-2 py-3">
                                    {hasRoutes ? (
                                      <button type="button" onClick={() => setExpandedBranchId(isExpanded ? null : row.branchId)} className="p-0.5 cursor-pointer">
                                        {isExpanded ? <ChevronDown className="h-4 w-4 text-neutral-500" /> : <ChevronRight className="h-4 w-4 text-neutral-500" />}
                                      </button>
                                    ) : <span className="w-4 inline-block" />}
                                  </td>
                                  <td className="px-4 py-3 text-sm font-medium text-neutral-900">#{idx + 1}</td>
                                  <td
                                    className="px-4 py-3 text-sm font-medium text-primary-600 cursor-pointer hover:underline"
                                    onClick={() => navigate(`/branches/${row.branchId}?from=${dateRange.from}&to=${dateRange.to}`)}
                                  >
                                    {row.branchName}
                                  </td>
                                  <td className="px-4 py-3 text-sm text-right text-neutral-900">{formatCurrency(row.totalSales || 0)}</td>
                                  <td className="px-4 py-3 text-sm text-right text-warning-fg">{formatCurrency(row.costOfGoodsSold || 0)}</td>
                                  <td className="px-4 py-3 text-sm text-right text-error-fg"><span className={moneyTone('out', row.totalExpenses || 0)}>{formatCurrency(row.totalExpenses || 0)}</span></td>
                                  <td className={`px-4 py-3 text-sm text-right font-medium ${(row.profit || 0) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                                    <span className={moneyTone('profit', row.profit || 0)}>{formatCurrency(row.profit || 0)}</span>
                                  </td>
                                  <td className="px-4 py-3 text-right text-sm">
                                    {/* FIX: Add profitability/margin metric instead of just sales volume */}
                                    {row.totalSales > 0 ? (
                                      <span className={`font-medium ${
 ((row.profit || 0) / row.totalSales * 100) >= 20 ? 'text-success-fg' :
 ((row.profit || 0) / row.totalSales * 100) >= 10 ? 'text-yellow-600' :
 'text-error-fg'
 }`}>
                                        {((row.profit || 0) / row.totalSales * 100).toFixed(1)}%
                                      </span>
                                    ) : (
                                      <span className="text-slate-500">—</span>
                                    )}
                                  </td>
                                  <td className="px-4 py-3 text-right">
                                    {row.growthPercent != null ? (
                                      <span className={row.growthPercent >= 0 ? 'text-success-fg' : 'text-error-fg'}>
                                        {row.growthPercent >= 0 ? '↑' : '↓'} {Math.abs(row.growthPercent).toFixed(1)}%
                                      </span>
                                    ) : (
                                      <span className="text-slate-500">—</span>
                                    )}
                                  </td>
                                </tr>
                                {isExpanded && hasRoutes && routes.map((rt) => (
                                  <tr
                                    key={rt.routeId}
                                    onClick={() => navigate(`/routes/${rt.routeId}?from=${dateRange.from}&to=${dateRange.to}`)}
                                    className="bg-neutral-50 hover:bg-primary-50/50 cursor-pointer"
                                  >
                                    <td className="px-2 py-2" />
                                    <td className="px-4 py-2 text-sm text-neutral-500" />
                                    <td className="px-4 py-2 text-sm text-neutral-700 pl-8">↳ {rt.routeName || rt.name}</td>
                                    <td className="px-4 py-2 text-sm text-right text-neutral-700">{formatCurrency(rt.totalSales || 0)}</td>
                                    <td className="px-4 py-2 text-sm text-right text-warning-fg">{formatCurrency(rt.costOfGoodsSold || 0)}</td>
                                    <td className="px-4 py-2 text-sm text-right text-error-fg"><span className={moneyTone('out', rt.totalExpenses || 0)}>{formatCurrency(rt.totalExpenses || 0)}</span></td>
                                    <td className={`px-4 py-2 text-sm text-right font-medium ${(rt.profit || 0) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                                      <span className={moneyTone('profit', rt.profit || 0)}>{formatCurrency(rt.profit || 0)}</span>
                                    </td>
                                    <td className="px-4 py-2" />
                                  </tr>
                                ))}
                              </React.Fragment>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                    <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Branch Comparison Chart</h3>
                    <ResponsiveContainer width="100%" height={chartHeight(reportData.branchComparison.length)}>
                      <BarChart data={reportData.branchComparison.map(b => ({ name: b.branchName, sales: Number(b.totalSales || 0), expenses: Number(b.totalExpenses || 0), profit: Number(b.profit || 0) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" />
                        <YAxis tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                        <Tooltip formatter={(v) => formatCurrency(v)} />
                        <Legend />
                        <Bar dataKey="sales" name="Sales" fill="#34C759" />
                        <Bar dataKey="expenses" name="Expenses" fill="#FF2D55" />
                        <Bar dataKey="profit" name="Profit" fill="#5856D6" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </>
              ) : (
                <div className="bg-white border border-neutral-200 rounded-lg p-12 text-center text-neutral-500">
                  {loading ? <LoadingSkeleton variant="line" count={4} label="Loading branch report" /> : (
                      <EmptyState
                        compact
                        title={`No data found for ${dateRange.from} to ${dateRange.to}`}
                        description="Try expanding the date range or check that transactions exist in this period."
                        primaryAction={{ label: 'Retry', onClick: () => fetchReportData(true) }}
                      />
                    )}
                </div>
              )}
            </div>
          )}

          {/* Route Report Tab — flat list of all routes with Sales, COGS, Expenses, Profit */}
          {activeTab === 'route' && (
            <div className="space-y-6">
              {(() => {
                const routeRows = (reportData.branchComparison || []).flatMap(b =>
                  (b.routes || [])
                    .filter(r => r.routeId || r.id)
                    .map(r => ({
                      ...r,
                      branchName: b.branchName,
                      branchId: b.branchId,
                      routeName: r.routeName || r.name || `Route ${r.routeId ?? r.id}`
                    }))
                )
                return routeRows.length > 0 ? (
                  <>
                    <p className="text-sm text-neutral-500">All routes across branches. COGS uses product cost from purchases.</p>
                    <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-neutral-200">
                          <thead className="bg-neutral-50">
                            <tr>
                              <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Branch</th>
                              <th className="px-4 py-3 text-left text-xs font-medium text-neutral-500 ">Route</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Sales</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">COGS</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Expenses</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-neutral-500 ">Profit</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-200">
                            {routeRows.map((rt) => (
                              <tr
                                key={`${rt.branchId}-${rt.routeId}`}
                                onClick={() => navigate(`/routes/${rt.routeId}?from=${dateRange.from}&to=${dateRange.to}`)}
                                className="hover:bg-primary-50 cursor-pointer"
                              >
                                <td className="px-4 py-3 text-sm text-neutral-700">{rt.branchName}</td>
                                <td className="px-4 py-3 text-sm font-medium text-primary-600">{rt.routeName || rt.name}</td>
                                <td className="px-4 py-3 text-sm text-right text-neutral-900">{formatCurrency(rt.totalSales || 0)}</td>
                                <td className="px-4 py-3 text-sm text-right text-warning-fg">{formatCurrency(rt.costOfGoodsSold ?? 0)}</td>
                                <td className="px-4 py-3 text-sm text-right text-error-fg"><span className={moneyTone('out', rt.totalExpenses || 0)}>{formatCurrency(rt.totalExpenses || 0)}</span></td>
                                <td className={`px-4 py-3 text-sm text-right font-medium ${(rt.profit ?? 0) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                                  <span className={moneyTone('profit', rt.profit ?? 0)}>{formatCurrency(rt.profit ?? 0)}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="bg-white border border-neutral-200 rounded-lg p-12 text-center text-neutral-500">
                    {loading ? <LoadingSkeleton variant="line" count={4} label="Loading route report" /> : (
                      <EmptyState
                        compact
                        title={`No data found for ${dateRange.from} to ${dateRange.to}`}
                        description="Try expanding the date range or check that transactions exist in this period."
                        primaryAction={{ label: 'Retry', onClick: () => fetchReportData(true) }}
                      />
                    )}
                  </div>
                )
              })()}
            </div>
          )}

          {/* Customer Aging Tab */}
          {activeTab === 'aging' && (
            <div className="space-y-6">
              {/* FIX: Add "as of date" selector for historical aging analysis */}
              <div className="bg-white border border-neutral-200 rounded-lg p-4">
                <div className="flex items-center gap-4 flex-wrap justify-between">
                  <div className="flex items-center gap-4 flex-wrap">
                    <label className="text-sm font-medium text-neutral-700">As of Date:</label>
                    <Input
                      type="date"
                      value={agingAsOfDate}
                      onChange={(e) => {
                        setAgingAsOfDate(e.target.value)
                        tabDataCacheRef.current = {} // Clear cache to force reload
                      }}
                      className="max-w-xs"
                    />
                    <button
                      onClick={() => {
                        const today = localDateString(new Date())
                        setAgingAsOfDate(today)
                        tabDataCacheRef.current = {}
                      }}
                      className="px-3 py-1 text-xs bg-primary-50 text-primary-700 rounded hover:bg-primary-100"
                    >
                      Reset to Today
                    </button>
                  </div>
                  {/* FIX: Add export button for Customer Aging */}
                  <button
                    onClick={async () => {
                      try {
                        toast.loading('Exporting aging report...')
                        // TODO: Add export endpoint for aging report
                        toast.dismiss()
                        showToast.info('Aging report export coming soon')
                      } catch (error) {
                        console.error('Failed to export:', error)
                        toast.dismiss()
                        if (!error?._handledByInterceptor) toast.error('Failed to export aging report')
                      }
                    }}
                    className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 flex items-center gap-2 transition-colors"
                    disabled={!reportData.agingReport || !reportData.agingReport.invoices || reportData.agingReport.invoices.length === 0}
                  >
                    <Download className="h-4 w-4" />
                    <span>Export Excel</span>
                  </button>
                </div>
                <p className="text-xs text-neutral-500 mt-2">
                  Set a past date to see historical aging (e.g., "What was our aging on Dec 31?")
                </p>
              </div>
              {reportData.agingReport ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-success-fg">0-30 Days</p>
                      <p className="text-lg font-bold text-green-900">{formatCurrency(reportData.agingReport.bucket0_30?.total || 0)}</p>
                      <p className="text-xs text-success-fg">{reportData.agingReport.bucket0_30?.count || 0} invoices</p>
                    </div>
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-yellow-700">31-60 Days</p>
                      <p className="text-lg font-bold text-yellow-900">{formatCurrency(reportData.agingReport.bucket31_60?.total || 0)}</p>
                      <p className="text-xs text-yellow-600">{reportData.agingReport.bucket31_60?.count || 0} invoices</p>
                    </div>
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-slate-700">61-90 Days</p>
                      <p className="text-lg font-bold text-slate-700">{formatCurrency(reportData.agingReport.bucket61_90?.total || 0)}</p>
                      <p className="text-xs text-slate-700">{reportData.agingReport.bucket61_90?.count || 0} invoices</p>
                    </div>
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-error-fg">90+ Days</p>
                      <p className="text-lg font-bold text-red-900">{formatCurrency(reportData.agingReport.bucket90Plus?.total || 0)}</p>
                      <p className="text-xs text-error-fg">{reportData.agingReport.bucket90Plus?.count || 0} invoices</p>
                    </div>
                    <div className="bg-neutral-100 rounded-lg p-4 border border-neutral-200">
                      <p className="text-xs font-medium text-neutral-600">Total Outstanding</p>
                      <p className="text-lg font-bold text-neutral-900"><span className={moneyTone('due', reportData.agingReport.totalOutstanding || 0)}>{formatCurrency(reportData.agingReport.totalOutstanding || 0)}</span></p>
                    </div>
                  </div>
                  <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                    <h3 className="px-4 py-3 bg-neutral-50 font-medium">Invoice Details</h3>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-neutral-200">
                        <thead className="bg-neutral-50">
                          <tr>
                            <th className="px-4 py-2 text-left text-xs font-medium text-neutral-500 ">Invoice</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-neutral-500 ">Customer</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-neutral-500 ">Date</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-neutral-500 ">Balance</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-neutral-500 ">Days Overdue</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200">
                          {(reportData.agingReport.invoices || []).map((inv) => (
                            <tr key={inv.id}>
                              <td className="px-4 py-2 text-sm font-medium">{inv.invoiceNo || inv.invoice_no}</td>
                              <td className="px-4 py-2 text-sm">{inv.customerName || inv.customer_name || '—'}</td>
                              <td className="px-4 py-2 text-sm">{inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                              <td className="px-4 py-2 text-sm text-right font-medium"><span className={moneyTone('due', inv.balanceAmount ?? inv.balance_amount ?? 0)}>{formatCurrency(inv.balanceAmount ?? inv.balance_amount ?? 0)}</span></td>
                              <td className={`px-4 py-2 text-sm text-right ${(inv.daysOverdue ?? inv.days_overdue ?? 0) > 90 ? 'text-error-fg font-medium' : ''}`}>
                                {inv.daysOverdue ?? inv.days_overdue ?? 0}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {(!reportData.agingReport.invoices || reportData.agingReport.invoices.length === 0) && (
                      <EmptyState compact title="No outstanding invoices" />
                    )}
                  </div>
                </>
              ) : (
                <div className="bg-white border border-neutral-200 rounded-lg p-12 text-center text-neutral-500">
                  {loading ? <LoadingSkeleton variant="line" count={4} label="Loading aging report" /> : <EmptyState compact title="No aging data available." />}
                </div>
              )}
            </div>
          )}

          {/* AP Aging Tab */}
          {activeTab === 'ap-aging' && (
            <div className="space-y-6">
              <div className="bg-white border border-neutral-200 rounded-lg p-4">
                <div className="flex items-center gap-4 flex-wrap justify-between">
                  <div className="flex items-center gap-4 flex-wrap">
                    <label className="text-sm font-medium text-neutral-700">As of Date:</label>
                    <Input
                      type="date"
                      value={agingAsOfDate}
                      onChange={(e) => {
                        setAgingAsOfDate(e.target.value)
                        tabDataCacheRef.current = {}
                      }}
                      className="max-w-xs"
                    />
                    <button
                      onClick={() => {
                        setAgingAsOfDate(localDateString(new Date()))
                        tabDataCacheRef.current = {}
                      }}
                      className="px-3 py-1 text-xs bg-primary-50 text-primary-700 rounded hover:bg-primary-100"
                    >
                      Reset to Today
                    </button>
                  </div>
                </div>
                <p className="text-xs text-neutral-500 mt-2">
                  What we owe to suppliers by age (based on last purchase date).
                </p>
              </div>
              {reportData.apAgingReport ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-success-fg">0-30 Days</p>
                      <p className="text-lg font-bold text-green-900">{formatCurrency(reportData.apAgingReport.bucket0_30?.total || 0)}</p>
                      <p className="text-xs text-success-fg">{reportData.apAgingReport.bucket0_30?.count || 0} suppliers</p>
                    </div>
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-yellow-700">31-60 Days</p>
                      <p className="text-lg font-bold text-yellow-900">{formatCurrency(reportData.apAgingReport.bucket31_60?.total || 0)}</p>
                      <p className="text-xs text-yellow-600">{reportData.apAgingReport.bucket31_60?.count || 0} suppliers</p>
                    </div>
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-slate-700">61-90 Days</p>
                      <p className="text-lg font-bold text-slate-700">{formatCurrency(reportData.apAgingReport.bucket61_90?.total || 0)}</p>
                      <p className="text-xs text-slate-700">{reportData.apAgingReport.bucket61_90?.count || 0} suppliers</p>
                    </div>
                    <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                      <p className="text-xs font-medium text-error-fg">90+ Days</p>
                      <p className="text-lg font-bold text-red-900">{formatCurrency(reportData.apAgingReport.bucket90Plus?.total || 0)}</p>
                      <p className="text-xs text-error-fg">{reportData.apAgingReport.bucket90Plus?.count || 0} suppliers</p>
                    </div>
                    <div className="bg-neutral-100 rounded-lg p-4 border border-neutral-200">
                      <p className="text-xs font-medium text-neutral-600">Total Outstanding</p>
                      <p className="text-lg font-bold text-neutral-900"><span className={moneyTone('payable', reportData.apAgingReport.totalOutstanding || 0)}>{formatCurrency(reportData.apAgingReport.totalOutstanding || 0)}</span></p>
                    </div>
                  </div>
                  <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                    <h3 className="px-4 py-3 bg-neutral-50 font-medium">Supplier Details</h3>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-neutral-200">
                        <thead className="bg-neutral-50">
                          <tr>
                            <th className="px-4 py-2 text-left text-xs font-medium text-neutral-500 ">Supplier</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-neutral-500 ">Balance</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-neutral-500 ">Days</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-neutral-500 ">Bucket</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200">
                          {(reportData.apAgingReport.items || []).map((item, idx) => (
                            <tr key={item.supplierName + idx}>
                              <td className="px-4 py-2 text-sm font-medium">{item.supplierName}</td>
                              <td className="px-4 py-2 text-sm text-right font-medium"><span className={moneyTone('payable', item.balance || 0)}>{formatCurrency(item.balance || 0)}</span></td>
                              <td className={`px-4 py-2 text-sm text-right ${(item.daysOverdue ?? 0) > 90 ? 'text-error-fg font-medium' : ''}`}>{item.daysOverdue ?? 0}</td>
                              <td className="px-4 py-2 text-sm">{item.agingBucket || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {(!reportData.apAgingReport.items || reportData.apAgingReport.items.length === 0) && (
                      <EmptyState compact title="No payables outstanding" />
                    )}
                  </div>
                </>
              ) : (
                <div className="bg-white border border-neutral-200 rounded-lg p-12 text-center text-neutral-500">
                  {loading ? <LoadingSkeleton variant="line" count={4} label="Loading AP aging report" /> : <EmptyState compact title="No AP aging data available." />}
                </div>
              )}
            </div>
          )}

          {/* Profit & Loss Tab */}
          {activeTab === 'profit-loss' && (
            <div className="space-y-6">
              {reportData.profitLoss ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <h3 className="text-lg font-semibold text-neutral-900">Profit & Loss</h3>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          toast.loading('Generating P&L PDF...')
                          const blob = await profitAPI.exportProfitLossPdf(dateRange.from, dateRange.to)
                          const url = window.URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = url
                          a.download = `profit_loss_${dateRange.from}_${dateRange.to}.pdf`
                          document.body.appendChild(a)
                          a.click()
                          a.remove()
                          window.URL.revokeObjectURL(url)
                          toast.dismiss()
                          toast.success('P&L PDF downloaded successfully!')
                        } catch (error) {
                          console.error('Failed to export P&L PDF:', error)
                          toast.dismiss()
                          if (!error?._handledByInterceptor) toast.error('Failed to export P&L PDF')
                        }
                      }}
                      className="px-4 py-2 bg-success text-white rounded-lg hover:bg-green-700 flex items-center gap-2 transition-colors"
                    >
                      <Download className="h-4 w-4" />
                      <span>Export PDF</span>
                    </button>
                  </div>
                  {reportData.profitLoss.estimatedCostLineCount > 0 && (
                    <div role="status" className="rounded-sm border border-neutral-200 bg-white p-3 text-sm text-neutral-800">
                      Cost estimates are included for {reportData.profitLoss.estimatedCostLineCount} invoice lines without saved historical costs. Those estimates use current product costs and may change when products are updated.
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                    <div className="bg-success-bg rounded-lg p-6 border border-success-border">
                      <p className="text-sm font-medium text-success-fg">Total Sales</p>
                      <p className="text-2xl font-bold text-green-900 mt-2">
                        {formatCurrency(reportData.profitLoss.totalSales || 0)}
                      </p>
                    </div>
                    <div className="bg-primary-50 rounded-lg p-6 border border-primary-200">
                      <p className="text-sm font-medium text-primary-600">Total Purchases</p>
                      <p className="text-2xl font-bold text-primary-900 mt-2">
                        {formatCurrency(reportData.profitLoss.totalPurchases || 0)}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-6 border border-slate-200">
                      <p className="text-sm font-medium text-slate-700">Gross Profit</p>
                      <p className="text-2xl font-bold text-slate-700 mt-2">
                        <span className={moneyTone('profit', reportData.profitLoss.grossProfit || 0)}>{formatCurrency(reportData.profitLoss.grossProfit || 0)}</span>
                      </p>
                      <p className="text-xs text-slate-700 mt-1">
                        Margin: {reportData.profitLoss.grossProfitMargin?.toFixed(1) || (reportData.profitLoss.totalSales > 0
                          ? ((reportData.profitLoss.grossProfit / reportData.profitLoss.totalSales) * 100).toFixed(1)
                          : '0.0')}%
                      </p>
                    </div>
                    <div className="bg-error-bg rounded-lg p-6 border border-error-border">
                      <p className="text-sm font-medium text-error-fg">Total Expenses</p>
                      <p className="text-2xl font-bold text-red-900 mt-2">
                        <span className={moneyTone('out', reportData.profitLoss.totalExpenses || 0)}>{formatCurrency(reportData.profitLoss.totalExpenses || 0)}</span>
                      </p>
                    </div>
                  </div>

                  <div className="bg-white rounded-lg p-6 border-2 border-success-border">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-neutral-600">Net Profit / Loss</p>
                        <p className={`text-4xl font-bold mt-2 ${(reportData.profitLoss.netProfit || 0) >= 0 ? 'text-success-fg' : 'text-error-fg'
 }`}>
                          <span className={moneyTone('profit', reportData.profitLoss.netProfit || 0)}>{formatCurrency(reportData.profitLoss.netProfit || 0)}</span>
                        </p>
                        <p className="text-sm text-neutral-600 mt-2">
                          Net Profit Margin: {reportData.profitLoss.netProfitMargin?.toFixed(2) || (reportData.profitLoss.totalSales > 0
                            ? ((reportData.profitLoss.netProfit / reportData.profitLoss.totalSales) * 100).toFixed(2)
                            : '0.00')}%
                        </p>
                      </div>
                      {(reportData.profitLoss.netProfit || 0) >= 0
                        ? <TrendingUp className="h-16 w-16 text-success-fg" />
                        : <TrendingDown className="h-16 w-16 text-error-fg" />}
                    </div>
                  </div>

                  {reportData.profitLoss.dailyProfit && reportData.profitLoss.dailyProfit.length > 0 ? (
                    <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                      <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Daily Profit Trend</h3>
                      <ResponsiveContainer width="100%" height={chartHeight(reportData.profitLoss.dailyProfit.length)}>
                        <LineChart data={reportData.profitLoss.dailyProfit}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#ECECF0" />
                          <XAxis
                            dataKey="date"
                            tickFormatter={(value) => {
                              try {
                                return new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
                              } catch {
                                return value
                              }
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis axisLine={false} tickLine={false} tickFormatter={compactNumber} width={44} tick={{ fontSize: 12, fill: '#6e6e73' }} />
                          <Tooltip
                            formatter={(value) => formatCurrency(value)}
                            labelFormatter={(value) => {
                              try {
                                return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
                              } catch {
                                return value
                              }
                            }}
                          />
                          <Legend />
                          <Line type="linear" dataKey="profit" stroke="#5856D6" strokeWidth={2} name="Profit" />
                          <Line type="linear" dataKey="sales" stroke="#34C759" strokeWidth={2} name="Sales" />
                          <Line type="linear" dataKey="expenses" stroke="#FF2D55" strokeWidth={2} name="Expenses" />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                      <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Daily Profit Trend</h3>
                      <EmptyState compact title="No daily profit data available for the selected period" />
                    </div>
                  )}

                  <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                    <h3 className="mb-3 text-[17px] font-semibold text-neutral-900">Profit & Loss Summary</h3>
                    <div className="space-y-3">
                      <div className="flex justify-between items-center py-2 border-b">
                        <span className="text-neutral-700">Total Sales Revenue</span>
                        <span className="font-semibold text-neutral-900">{formatCurrency(reportData.profitLoss.totalSales || 0)}</span>
                      </div>
                      <div className="flex justify-between items-center py-2 border-b">
                        <span className="text-neutral-700">Less: Cost of Goods Sold (COGS)</span>
                        <span className="font-semibold text-error-fg">-{formatCurrency(reportData.profitLoss.costOfGoodsSold || 0)}</span>
                      </div>
                      <div className="flex justify-between items-center py-2 border-b-2 border-neutral-300">
                        <span className="font-semibold text-neutral-900">Gross Profit</span>
                        <span className="font-bold text-success-fg"><span className={moneyTone('profit', reportData.profitLoss.grossProfit || 0)}>{formatCurrency(reportData.profitLoss.grossProfit || 0)}</span></span>
                      </div>
                      <div className="flex justify-between items-center py-2 border-b">
                        <span className="text-neutral-700">Less: Operating Expenses</span>
                        <span className="font-semibold text-error-fg">-<span className={moneyTone('out', reportData.profitLoss.totalExpenses || 0)}>{formatCurrency(reportData.profitLoss.totalExpenses || 0)}</span></span>
                      </div>
                      <div className="flex justify-between items-center py-3 border-t-2 border-neutral-400 bg-neutral-50 rounded px-3">
                        <span className="font-bold text-lg text-neutral-900">Net Profit / Loss</span>
                        <span className={`font-bold text-2xl ${(reportData.profitLoss.netProfit || 0) >= 0 ? 'text-success-fg' : 'text-error-fg'
 }`}>
                          <span className={moneyTone('profit', reportData.profitLoss.netProfit || 0)}>{formatCurrency(reportData.profitLoss.netProfit || 0)}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <EmptyState compact icon={TrendingUp} title="No profit & loss data available" description="Try selecting a different date range" />
              )}
            </div>
          )}

          {/* Branch Profit Tab (#57) */}
          {activeTab === 'branch-profit' && (
            <div className="space-y-6">
              <p className="text-sm text-neutral-600">Profit by branch for the selected date range. Net = Sales − COGS − Expenses.</p>
              {reportData.branchProfit && reportData.branchProfit.length > 0 ? (
                <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[800px] divide-y divide-neutral-200 text-sm">
                      <thead className="bg-neutral-100">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Branch</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Invoices</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Sales</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">COGS</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Gross Profit</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Expenses</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Net Profit</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Net Margin %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {reportData.branchProfit.map((row) => (
                          <tr key={row.branchId} className="hover:bg-neutral-50">
                            <td className="px-4 py-3 font-medium text-neutral-900">{row.branchName}</td>
                            <td className="px-4 py-3 text-right text-neutral-600">{row.invoiceCount ?? 0}</td>
                            <td className="px-4 py-3 text-right font-medium text-success-fg">{formatCurrency(row.sales ?? 0)}</td>
                            <td className="px-4 py-3 text-right text-error-fg">{formatCurrency(row.costOfGoodsSold ?? 0)}</td>
                            <td className="px-4 py-3 text-right font-medium text-primary-700"><span className={moneyTone('profit', row.grossProfit ?? 0)}>{formatCurrency(row.grossProfit ?? 0)}</span></td>
                            <td className="px-4 py-3 text-right text-error-fg"><span className={moneyTone('out', row.expenses ?? 0)}>{formatCurrency(row.expenses ?? 0)}</span></td>
                            <td className={`px-4 py-3 text-right font-bold ${(row.netProfit ?? 0) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                              <span className={moneyTone('profit', row.netProfit ?? 0)}>{formatCurrency(row.netProfit ?? 0)}</span>
                            </td>
                            <td className="px-4 py-3 text-right text-neutral-600">
                              {(row.netProfitMarginPercent ?? 0).toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile branch-profit summary cards (md:hidden) */}
                  <div className="md:hidden divide-y divide-neutral-100">
                    {reportData.branchProfit.map((row) => {
                      const netProfit = row.netProfit ?? 0
                      return (
                        <div key={row.branchId} className="px-4 py-3.5">
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="font-semibold text-neutral-900 truncate">{row.branchName}</span>
                            <span className="shrink-0 text-xs text-neutral-500">{row.invoiceCount ?? 0} invoices</span>
                          </div>
                          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                            <div className="flex justify-between"><span className="text-neutral-500">Sales</span><span className="font-medium text-success-fg tabular-nums">{formatCurrency(row.sales ?? 0)}</span></div>
                            <div className="flex justify-between"><span className="text-neutral-500">COGS</span><span className="text-error-fg tabular-nums">{formatCurrency(row.costOfGoodsSold ?? 0)}</span></div>
                            <div className="flex justify-between"><span className="text-neutral-500">Gross profit</span><span className="font-medium text-primary-700 tabular-nums"><span className={moneyTone('profit', row.grossProfit ?? 0)}>{formatCurrency(row.grossProfit ?? 0)}</span></span></div>
                            <div className="flex justify-between"><span className="text-neutral-500">Expenses</span><span className="text-error-fg tabular-nums"><span className={moneyTone('out', row.expenses ?? 0)}>{formatCurrency(row.expenses ?? 0)}</span></span></div>
                            <div className="flex justify-between"><span className="text-neutral-500">Net profit</span><span className={`font-bold tabular-nums ${netProfit >= 0 ? 'text-text-primary' : 'text-error-fg'}`}><span className={moneyTone('profit', netProfit)}>{formatCurrency(netProfit)}</span></span></div>
                            <div className="flex justify-between"><span className="text-neutral-500">Net margin</span><span className="text-neutral-700 tabular-nums">{(row.netProfitMarginPercent ?? 0).toFixed(1)}%</span></div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-64 text-neutral-500 bg-white border border-neutral-200 rounded-lg">
                  <Building2 className="h-12 w-12 mb-2 text-slate-500" />
                  <p>{loading ? 'Loading branch profit...' : (
                      <>
                        No data found for {dateRange.from} to {dateRange.to}
                        <br />
                        <span className="text-sm">Try expanding the date range or ensure branches have sales/expenses.</span>
                      </>
                    )}</p>
                    {!loading && (
                      <button onClick={() => fetchReportData(true)} className="mt-3 px-4 py-2 bg-primary-600 text-white rounded-md text-sm hover:bg-primary-700">
                        Retry
                      </button>
                    )}
                </div>
              )}
            </div>
          )}

          {/* Outstanding Bills Tab */}
          {activeTab === 'outstanding' && (
            <div className="space-y-6">
              <div className="overflow-hidden rounded-2xl bg-white shadow-card">
                <div className="px-4 py-4 sm:px-5 border-b border-black/[0.06] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-[17px] font-semibold text-text-primary">Outstanding bills</h3>
                    <p className="text-sm text-neutral-600 mt-1">
                      {outstandingDaysFilter
                        ? `Invoices with ${outstandingDaysFilter}+ days overdue`
                        : 'Invoices with unpaid or partially paid balances'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="outstanding-days">Days overdue</label>
                  <select
                    id="outstanding-days"
                    value={outstandingDaysFilter}
                    onChange={(e) => {
                      setOutstandingDaysFilter(e.target.value)
                      tabDataCacheRef.current = {}
                      setTimeout(() => fetchReportData(true), 0)
                    }}
                    className="min-h-[40px] rounded-full border-0 bg-[rgba(118,118,128,0.12)] px-4 pr-8 text-[14px] font-medium text-text-primary"
                  >
                    <option value="">All outstanding</option>
                    <option value="30">30+ days overdue</option>
                    <option value="60">60+ days overdue</option>
                    <option value="90">90+ days overdue</option>
                  </select>
                  <button
                    onClick={async () => {
                      try {
                        toast.loading('Generating PDF...')
                        const blob = await reportsAPI.exportPendingBillsPdf({
                          fromDate: dateRange.from,
                          toDate: dateRange.to
                        })

                        const url = window.URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `pending_bills_${dateRange.from}_${dateRange.to}.pdf`
                        document.body.appendChild(a)
                        a.click()
                        a.remove()
                        window.URL.revokeObjectURL(url)
                        toast.dismiss()
                        toast.success('PDF downloaded successfully!')
                      } catch (error) {
                        console.error('Failed to export PDF:', error)
                        toast.dismiss()
                        if (!error?._handledByInterceptor) toast.error('Failed to export PDF')
                      }
                    }}
                    className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 self-start rounded-lg bg-neutral-100 px-4 text-sm font-semibold text-neutral-900 transition-colors hover:bg-neutral-200 disabled:opacity-50 sm:self-auto"
                    disabled={!reportData.outstandingBills || reportData.outstandingBills.length === 0}
                  >
                    <Download className="h-4 w-4" />
                    <span>Export PDF</span>
                  </button>
                  </div>
                </div>

                {reportData.outstandingBills && reportData.outstandingBills.length > 0 ? (
                  <>
                  {/* UX-04: the 900 px table needs 1280 px and wider with the sidebar open; smaller screens use the cards so amounts stay visible. */}
                  <div className="hidden xl:block overflow-x-auto w-full">
                    <table className="min-w-[900px] w-full divide-y divide-neutral-200">
                      <thead className="bg-neutral-50 sticky top-0 z-10">
                        <tr>
                          <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Invoice No</th>
                          <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Customer</th>
                          <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Date</th>
                          <th className="px-4 py-3 text-right text-xs font-medium text-neutral-700 ">Total</th>
                          <th className="px-4 py-3 text-right text-xs font-medium text-neutral-700 ">Paid</th>
                          <th className="px-4 py-3 text-right text-xs font-medium text-neutral-700 ">Balance</th>
                          <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Status</th>
                          <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Days Overdue</th>
                          <th className="px-4 py-3 text-center text-xs font-medium text-neutral-700 ">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-neutral-200">
                        {reportData.outstandingBills.map((bill) => (
                          <tr key={bill.id} className="hover:bg-neutral-50">
                            <td className="max-w-[12rem] truncate px-4 py-3 whitespace-nowrap text-sm font-medium text-neutral-900" title={bill.invoiceNo}>
                              {bill.invoiceNo}
                            </td>
                            <td className="max-w-[16rem] truncate px-4 py-3 whitespace-nowrap text-sm text-neutral-900" title={bill.customerName || ''}>
                              {bill.customerName || 'Cash Customer'}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-600">
                              {new Date(bill.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-neutral-900">
                              {moneyText(formatCurrency(bill.grandTotal))}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-neutral-600">
                              <span className={moneyTone('paid', bill.paidAmount)}>{moneyText(formatCurrency(bill.paidAmount))}</span>
                            </td>
                            <td className={`px-4 py-3 whitespace-nowrap text-sm text-right font-semibold ${(bill.daysOverdue ?? 0) > 0 ? 'text-error-fg' : 'text-text-primary'}`}>
                              <span className={moneyTone('due', bill.balanceAmount)}>{moneyText(formatCurrency(bill.balanceAmount))}</span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${bill.paymentStatus === 'Paid' ? 'bg-green-100 text-green-800' :
 bill.paymentStatus === 'Partial' ? 'bg-yellow-100 text-yellow-800' :
 (bill.daysOverdue ?? 0) > 0 ? 'bg-red-100 text-red-800' : 'bg-neutral-100 text-neutral-700'
 }`}>
                                {bill.paymentStatus === 'Pending' ? 'Unpaid' : bill.paymentStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-600">
                              {(() => {
                                const dueDate = bill.dueDate ? new Date(bill.dueDate) : (bill.planDate ? new Date(bill.planDate) : null)
                                const daysOverdue = bill.daysOverdue ?? (dueDate
                                  ? Math.max(0, Math.floor((Date.now() - dueDate.getTime()) / 86400000))
                                  : 0)
                                return daysOverdue > 0 ? (
                                  <span className={`font-medium ${daysOverdue > 90 ? 'text-error-fg' :
 daysOverdue > 60 ? 'text-slate-700' :
 'text-yellow-600'
 }`}>
                                    {daysOverdue} days
                                  </span>
                                ) : (
                                  <span className="text-slate-500">-</span>
                                )
                              })()}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-center text-sm">
                              <button
                                type="button"
                                onClick={() => openOutstandingBillLedger(bill)}
                                className="text-primary-600 hover:text-primary-800 font-medium hover:underline transition"
                                title={bill.customerName || 'View customer ledger'}
                              >
                                {(Number(bill.balanceAmount) || 0) > 0 ? 'Collect' : (bill.customerName || 'View ledger')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-neutral-50">
                        <tr>
                          <td colSpan="4" className="px-4 py-3 text-right text-sm font-semibold text-neutral-900">
                            Total Outstanding:
                          </td>
                          <td className="px-4 py-3 text-right text-sm font-semibold text-success-fg">
                            <span className={moneyTone('paid', reportData.outstandingBills.reduce((sum, b) => sum + b.paidAmount, 0))}>{moneyText(formatCurrency(reportData.outstandingBills.reduce((sum, b) => sum + b.paidAmount, 0)))}</span>
                          </td>
                          <td className="px-4 py-3 text-right text-sm font-bold text-error-fg">
                            <span className={moneyTone('due', reportData.outstandingBills.reduce((sum, b) => sum + b.balanceAmount, 0))}>{moneyText(formatCurrency(reportData.outstandingBills.reduce((sum, b) => sum + b.balanceAmount, 0)))}</span>
                          </td>
                          <td colSpan="3"></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {/* Phone and tablet outstanding-bills cards (xl:hidden) */}
                  <div className="xl:hidden divide-y divide-neutral-100">
                    {reportData.outstandingBills.map((bill) => {
                      const daysOverdue = bill.daysOverdue ?? 0
                      return (
                        <div key={bill.id} className="px-4 py-3.5">
                          <div className="flex items-start justify-between gap-2 mb-1.5">
                            <div className="min-w-0">
                              <p className="font-semibold text-neutral-900 truncate">{bill.invoiceNo}</p>
                              <p className="text-sm text-neutral-600 truncate">{bill.customerName || 'Cash Customer'}</p>
                            </div>
                            <span className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${bill.paymentStatus === 'Paid' ? 'bg-green-100 text-green-800' : bill.paymentStatus === 'Partial' ? 'bg-yellow-100 text-yellow-800' : 'bg-neutral-100 text-neutral-700'}`}>
                              {bill.paymentStatus === 'Pending' ? 'Unpaid' : bill.paymentStatus}
                            </span>
                          </div>
                          <p className="text-xs text-neutral-500 mb-2">{new Date(bill.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                            {daysOverdue > 0 && (
                              <span className={`ml-2 font-medium ${daysOverdue > 90 ? 'text-error-fg' : daysOverdue > 60 ? 'text-slate-700' : 'text-yellow-600'}`}>
                                {daysOverdue} days overdue
                              </span>
                            )}
                          </p>
                          <div className="grid grid-cols-3 gap-2 text-sm">
                            <div>
                              <p className="text-xs text-neutral-500">Total</p>
                              <p className="text-neutral-900 tabular-nums">{moneyText(formatCurrency(bill.grandTotal))}</p>
                            </div>
                            <div>
                              <p className="text-xs text-neutral-500">Paid</p>
                              <p className="text-success-fg tabular-nums"><span className={moneyTone('paid', bill.paidAmount)}>{moneyText(formatCurrency(bill.paidAmount))}</span></p>
                            </div>
                            <div>
                              <p className="text-xs text-neutral-500">Balance</p>
                              <p className="font-semibold text-error-fg tabular-nums"><span className={moneyTone('due', bill.balanceAmount)}>{moneyText(formatCurrency(bill.balanceAmount))}</span></p>
                            </div>
                          </div>
                          {bill.customerId && (
                            <button
                              type="button"
                              onClick={() => openOutstandingBillLedger(bill)}
                              className="mt-2.5 inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:text-primary-800 min-h-[44px] px-1 -ml-1"
                            >
                              {(Number(bill.balanceAmount) || 0) > 0 ? 'Collect payment' : 'View ledger'}
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  </>
                ) : (
                  <EmptyState compact icon={DollarSign} title="No outstanding bills found" description="All invoices are fully paid" />
                )}
              </div>
            </div>
          )}

          {/* Sales Returns Tab */}
          {activeTab === 'returns' && (
            <div className="space-y-6">
              {!returnsFeatureFlags.returnsEnabled ? (
                <div className="bg-white border border-neutral-200 rounded-sm p-4 text-neutral-800">
                  <p className="font-medium">Sales returns are disabled</p>
                  <p className="text-sm mt-1">Contact your administrator to enable returns.</p>
                </div>
              ) : (
                <>
              <p className="text-sm text-neutral-600">Sales returns for the selected date range. Use filters to narrow by branch, route, damage category, or staff.</p>
              <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-neutral-900">Sales Returns</h3>
                    <p className="text-sm text-neutral-600 mt-1">
                      Total: {reportData.returnsReport?.totalCount ?? 0} return(s) · Total value: {formatCurrency((reportData.returnsReport?.items || []).reduce((s, r) => s + (parseFloat(r.grandTotal) || 0), 0))}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const items = reportData.returnsReport?.items || []
                        if (items.length === 0) {
                          toast.error('No data to export')
                          return
                        }
                        const headers = ['Date', 'Return No', 'Invoice No', 'Customer', 'Product', 'Qty Returned', 'Reason/Damage', 'Amount', 'Staff', 'Branch', 'Route']
                        const rows = items.flatMap(ret => {
                          const lines = ret.items || ret.Items || []
                          if (lines.length === 0) {
                            return [[
                              ret.returnDate ? new Date(ret.returnDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
                              ret.returnNo ?? '—',
                              ret.saleInvoiceNo ?? '—',
                              (ret.customerName ?? '').replace(/"/g, '""'),
                              '—', '—', '—',
                              String(Number(ret.grandTotal ?? 0).toFixed(2)),
                              (ret.createdByName ?? '').replace(/"/g, '""'),
                              (ret.branchName ?? '').replace(/"/g, '""'),
                              (ret.routeName ?? '').replace(/"/g, '""')
                            ]]
                          }
                          return lines.map(line => [
                            ret.returnDate ? new Date(ret.returnDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
                            ret.returnNo ?? '—',
                            ret.saleInvoiceNo ?? '—',
                            (ret.customerName ?? '').replace(/"/g, '""'),
                            ((line.productName ?? line.ProductName) ?? '').replace(/"/g, '""'),
                            String(Number(line.qtyReturned ?? line.QtyReturned ?? 0)),
                            ((line.damageCategoryName ?? line.DamageCategoryName ?? line.reason ?? line.Reason) ?? '').replace(/"/g, '""'),
                            String(Number(line.amount ?? line.Amount ?? 0).toFixed(2)),
                            (ret.createdByName ?? '').replace(/"/g, '""'),
                            (ret.branchName ?? '').replace(/"/g, '""'),
                            (ret.routeName ?? '').replace(/"/g, '""')
                          ])
                        })
                        const csv = [headers.join(','), ...rows.map(r => r.map(cell => `"${cell}"`).join(','))].join('\r\n')
                        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `returns_report_${dateRange.from}_to_${dateRange.to}.csv`
                        a.click()
                        URL.revokeObjectURL(url)
                        toast.success('Returns report exported to CSV')
                      }}
                      className="px-4 py-2 bg-success text-white rounded-lg hover:bg-emerald-700 flex items-center gap-2 text-sm"
                      disabled={!reportData.returnsReport?.items?.length}
                    >
                      <Download className="h-4 w-4" />
                      Export Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-4 py-2 bg-neutral-600 text-white rounded-lg hover:bg-neutral-700 flex items-center gap-2 text-sm"
                    >
                      <FileText className="h-4 w-4" />
                      Print
                    </button>
                  </div>
                </div>
                {loading ? (
                  <LoadingCard />
                ) : reportData.returnsReport?.items?.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-neutral-200 text-sm">
                      <thead className="bg-neutral-100">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Date</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Invoice No</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Customer</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Product</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Qty Returned</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Reason / Damage</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Amount</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Staff</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Branch</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Route</th>
                          {returnsFeatureFlags.returnsRequireApproval && isAdminOrOwner(user) && (
                            <th className="px-4 py-3 text-left font-semibold text-neutral-700">Actions</th>
                          )}
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">PDF</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {reportData.returnsReport.items.flatMap((ret) => {
                          const items = ret.items || ret.Items || []
                          const status = (ret.status || ret.Status || '').toLowerCase()
                          const isPending = status === 'pending'
                          const showActions = returnsFeatureFlags.returnsRequireApproval && isAdminOrOwner(user) && isPending
                          const actionCell = showActions ? (
                            <td className="px-4 py-3" rowSpan={items.length || 1}>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await returnsAPI.approveSaleReturn(ret.id)
                                      toast.success('Return approved')
                                      fetchReportData(true)
                                    } catch (e) {
                                      toast.error(e?.response?.data?.message || 'Failed to approve')
                                    }
                                  }}
                                  className="px-2 py-1 text-xs bg-success text-white rounded hover:bg-green-700"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await returnsAPI.rejectSaleReturn(ret.id)
                                      toast.success('Return rejected')
                                      fetchReportData(true)
                                    } catch (e) {
                                      toast.error(e?.response?.data?.message || 'Failed to reject')
                                    }
                                  }}
                                  className="px-2 py-1 text-xs bg-error text-white rounded hover:bg-red-700"
                                >
                                  Reject
                                </button>
                              </div>
                            </td>
                          ) : returnsFeatureFlags.returnsRequireApproval && isAdminOrOwner(user) ? <td className="px-4 py-3" rowSpan={items.length || 1}>—</td> : null
                          const pdfCell = (
                            <td className="px-4 py-3" rowSpan={items.length || 1}>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const blob = await returnsAPI.getReturnBillPdf(ret.id)
                                    const url = window.URL.createObjectURL(blob)
                                    const a = document.createElement('a')
                                    a.href = url
                                    a.download = `Return_${ret.returnNo || ret.id}_${localDateString(new Date())}.pdf`
                                    document.body.appendChild(a)
                                    a.click()
                                    window.URL.revokeObjectURL(url)
                                    document.body.removeChild(a)
                                    toast.success('Return bill PDF downloaded')
                                  } catch (e) {
                                    if (!e?._handledByInterceptor) toast.error('Failed to generate PDF')
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-primary-600 text-white rounded hover:bg-primary-700"
                                title="Download return bill PDF"
                              >
                                <FileText className="h-3 w-3" />
                                PDF
                              </button>
                            </td>
                          )
                          if (items.length === 0) {
                            return [(
                              <tr key={ret.id} className="hover:bg-neutral-50">
                                <td className="px-4 py-3 whitespace-nowrap text-neutral-600">{ret.returnDate ? new Date(ret.returnDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                                <td className="px-4 py-3 whitespace-nowrap font-medium">{ret.saleInvoiceNo ?? '—'}</td>
                                <td className="px-4 py-3 whitespace-nowrap">{ret.customerName ?? '—'}</td>
                                <td className="px-4 py-3">—</td>
                                <td className="px-4 py-3 text-right">—</td>
                                <td className="px-4 py-3">—</td>
                                <td className="px-4 py-3 text-right font-medium">{formatCurrency(ret.grandTotal ?? 0)}</td>
                                <td className="px-4 py-3">{ret.createdByName ?? '—'}</td>
                                <td className="px-4 py-3">{ret.branchName ?? '—'}</td>
                                <td className="px-4 py-3">{ret.routeName ?? '—'}</td>
                                {actionCell}
                                {pdfCell}
                              </tr>
                            )]
                          }
                          return items.map((line, idx) => (
                            <tr key={`${ret.id}-${line.id || idx}`} className="hover:bg-neutral-50">
                              <td className="px-4 py-3 whitespace-nowrap text-neutral-600">{ret.returnDate ? new Date(ret.returnDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                              <td className="px-4 py-3 whitespace-nowrap font-medium">{ret.saleInvoiceNo ?? '—'}</td>
                              <td className="px-4 py-3 whitespace-nowrap">{ret.customerName ?? '—'}</td>
                              <td className="px-4 py-3">{line.productName ?? line.ProductName ?? '—'}</td>
                              <td className="px-4 py-3 text-right">{Number(line.qtyReturned ?? line.QtyReturned ?? 0)}</td>
                              <td className="px-4 py-3">{line.damageCategoryName ?? line.DamageCategoryName ?? line.reason ?? line.Reason ?? '—'}</td>
                              <td className="px-4 py-3 text-right font-medium">{formatCurrency(line.amount ?? line.Amount ?? 0)}</td>
                              <td className="px-4 py-3">{ret.createdByName ?? '—'}</td>
                              <td className="px-4 py-3">{ret.branchName ?? '—'}</td>
                              <td className="px-4 py-3">{ret.routeName ?? '—'}</td>
                              {idx === 0 ? actionCell : null}
                              {idx === 0 ? pdfCell : null}
                            </tr>
                          ))
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-neutral-500">
                    <RotateCcw className="h-12 w-12 mb-2 text-slate-500" />
                    <p>{loading ? 'Loading returns...' : 'No returns in this period. Adjust the date range or filters.'}</p>
                  </div>
                )}
              </div>
                </>
              )}
            </div>
          )}

          {/* Damage Report – return lines where condition = damaged or write-off */}
          {activeTab === 'damage' && (
            <div className="space-y-6">
              <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-neutral-900">Damage Report</h3>
                    <p className="text-sm text-neutral-600 mt-1">
                      Return lines with condition Damaged or Write-off. Product, qty, amount, branch, route.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const list = reportData.damageReport || []
                        if (list.length === 0) {
                          toast.error('No data to export')
                          return
                        }
                        const headers = ['Return No', 'Date', 'Invoice No', 'Customer', 'Product', 'Qty', 'Condition', 'Amount', 'Branch', 'Route']
                        const rows = list.map(r => [
                          (r.returnNo ?? '').replace(/"/g, '""'),
                          r.returnDate ? new Date(r.returnDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
                          (r.invoiceNo ?? '—').replace(/"/g, '""'),
                          (r.customerName ?? '').replace(/"/g, '""'),
                          (r.productName ?? '').replace(/"/g, '""'),
                          String(Number(r.qty ?? 0)),
                          (r.condition ?? '').replace(/"/g, '""'),
                          String(Number(r.lineTotal ?? 0).toFixed(2)),
                          (r.branchName ?? '').replace(/"/g, '""'),
                          (r.routeName ?? '').replace(/"/g, '""')
                        ])
                        const csv = [headers.join(','), ...rows.map(row => row.map(cell => `"${cell}"`).join(','))].join('\r\n')
                        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `damage_report_${dateRange.from}_to_${dateRange.to}.csv`
                        a.click()
                        URL.revokeObjectURL(url)
                        toast.success('Damage report exported to CSV')
                      }}
                      className="px-4 py-2 bg-warning-fg text-white rounded-lg hover:bg-warning-fg flex items-center gap-2"
                      disabled={!reportData.damageReport?.length}
                    >
                      <Download className="h-4 w-4" />
                      Export CSV
                    </button>
                    <button type="button" onClick={() => window.print()} className="px-4 py-2 bg-neutral-600 text-white rounded-lg hover:bg-neutral-700 flex items-center gap-2">
                      <FileText className="h-4 w-4" />
                      Print
                    </button>
                  </div>
                </div>
                {loading ? (
                  <LoadingCard />
                ) : (reportData.damageReport?.length ?? 0) > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-neutral-200 text-sm">
                      <thead className="bg-neutral-100">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Return No</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Date</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Invoice No</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Customer</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Product</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Qty</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Condition</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Amount</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Branch</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Route</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {(reportData.damageReport || []).map((r, idx) => (
                          <tr key={`${r.returnId}-${idx}`} className="hover:bg-neutral-50">
                            <td className="px-4 py-3 whitespace-nowrap font-medium">{r.returnNo ?? '—'}</td>
                            <td className="px-4 py-3 whitespace-nowrap text-neutral-600">{r.returnDate ? new Date(r.returnDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{r.invoiceNo ?? '—'}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{r.customerName ?? '—'}</td>
                            <td className="px-4 py-3">{r.productName ?? '—'}</td>
                            <td className="px-4 py-3 text-right">{Number(r.qty ?? 0)}</td>
                            <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded text-xs font-medium ${(r.condition || '').toLowerCase() === 'writeoff' ? 'bg-red-100 text-red-800' : 'bg-warning-bg text-warning-fg'}`}>{r.condition ?? '—'}</span></td>
                            <td className="px-4 py-3 text-right font-medium">{formatCurrency(r.lineTotal ?? 0)}</td>
                            <td className="px-4 py-3">{r.branchName ?? '—'}</td>
                            <td className="px-4 py-3">{r.routeName ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-neutral-500">
                    <AlertTriangle className="h-12 w-12 mb-2 text-slate-500" />
                    <p>{loading ? 'Loading...' : 'No damage or write-off return lines in this period.'}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Credit Note Report */}
          {activeTab === 'credit-notes' && (
            <div className="space-y-6">
              <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                <div className="bg-white px-6 py-4 border-b border-neutral-200 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-neutral-900">Credit Note Report</h3>
                    <p className="text-sm text-neutral-600 mt-1">
                      Credit notes linked to returns (cash/paid invoice flow). Status: unused / used / cancelled.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const list = reportData.creditNotesReport || []
                        if (list.length === 0) {
                          toast.error('No data to export')
                          return
                        }
                        const headers = ['Date', 'Customer', 'Linked Return No', 'Amount', 'Currency', 'Status', 'Created By']
                        const rows = list.map(c => [
                          c.createdAt ? new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
                          (c.customerName ?? '').replace(/"/g, '""'),
                          (c.linkedReturnNo ?? '').replace(/"/g, '""'),
                          String(Number(c.amount ?? 0).toFixed(2)),
                          (c.currency ?? 'AED').replace(/"/g, '""'),
                          (c.status ?? '').replace(/"/g, '""'),
                          (c.createdByName ?? '').replace(/"/g, '""')
                        ])
                        const csv = [headers.join(','), ...rows.map(row => row.map(cell => `"${cell}"`).join(','))].join('\r\n')
                        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `credit_notes_${dateRange.from}_to_${dateRange.to}.csv`
                        a.click()
                        URL.revokeObjectURL(url)
                        toast.success('Credit notes exported to CSV')
                      }}
                      className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 flex items-center gap-2"
                      disabled={!reportData.creditNotesReport?.length}
                    >
                      <Download className="h-4 w-4" />
                      Export CSV
                    </button>
                    <button type="button" onClick={() => window.print()} className="px-4 py-2 bg-neutral-600 text-white rounded-lg hover:bg-neutral-700 flex items-center gap-2">
                      <FileText className="h-4 w-4" />
                      Print
                    </button>
                  </div>
                </div>
                {loading ? (
                  <LoadingCard />
                ) : (reportData.creditNotesReport?.length ?? 0) > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-neutral-200 text-sm">
                      <thead className="bg-neutral-100">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Date</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Customer</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Linked Return No</th>
                          <th className="px-4 py-3 text-right font-semibold text-neutral-700">Amount</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Currency</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Status</th>
                          <th className="px-4 py-3 text-left font-semibold text-neutral-700">Created By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {(reportData.creditNotesReport || []).map((c) => (
                          <tr key={c.id} className="hover:bg-neutral-50">
                            <td className="px-4 py-3 whitespace-nowrap text-neutral-600">{c.createdAt ? new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                            <td className="px-4 py-3 whitespace-nowrap font-medium">{c.customerName ?? '—'}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{c.linkedReturnNo ?? '—'}</td>
                            <td className="px-4 py-3 text-right font-medium">{formatCurrency(c.amount ?? 0)}</td>
                            <td className="px-4 py-3">{c.currency ?? 'AED'}</td>
                            <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded text-xs font-medium ${(c.status || '').toLowerCase() === 'used' ? 'bg-green-100 text-green-800' : (c.status || '').toLowerCase() === 'cancelled' ? 'bg-neutral-100 text-neutral-800' : 'bg-slate-50 text-slate-700'}`}>{c.status ?? 'unused'}</span></td>
                            <td className="px-4 py-3">{c.createdByName ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-neutral-500">
                    <FileText className="h-12 w-12 mb-2 text-slate-500" />
                    <p>{loading ? 'Loading...' : 'No credit notes in this period.'}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Net Sales Report – Total Sales − Returns by period */}
          {activeTab === 'net-sales' && (
            <div className="space-y-6">
              <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                <div className="bg-white border border-neutral-200 px-6 py-4 border-b border-neutral-200">
                  <h3 className="text-lg font-semibold text-neutral-900">Net Sales & Refunds Report</h3>
                  <p className="text-sm text-neutral-600 mt-1">
                    Net Sales = Total Sales − Returns. Refunds Paid shows cash refunded to customers for the selected period and filters.
                  </p>
                </div>
                {loading ? (
                  <LoadingCard />
                ) : reportData.netSalesReport ? (
                  <div className="p-6">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                      <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                        <p className="text-sm font-medium text-success-fg">Total Sales</p>
                        <p className="text-2xl font-bold text-green-900 mt-1">{formatCurrency(reportData.netSalesReport.totalSales ?? 0)}</p>
                      </div>
                      <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                        <p className="text-sm font-medium text-warning-fg">Total Returns</p>
                        <p className="text-2xl font-bold text-warning-fg mt-1">{formatCurrency(reportData.netSalesReport.totalReturns ?? 0)}</p>
                      </div>
                      <div className="bg-primary-50 rounded-lg p-4 border border-primary-100">
                        <p className="text-sm font-medium text-primary-700">Net Sales</p>
                        <p className="text-2xl font-bold text-primary-900 mt-1">{formatCurrency(reportData.netSalesReport.netSales ?? 0)}</p>
                      </div>
                      <div className="bg-white rounded-sm p-4 border border-neutral-200 ">
                        <p className="text-sm font-medium text-error-fg">Refunds Paid</p>
                        <p className="text-2xl font-bold text-red-900 mt-1"><span className={moneyTone('out', reportData.netSalesReport.refundsPaid ?? 0)}>{formatCurrency(reportData.netSalesReport.refundsPaid ?? 0)}</span></p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-neutral-500">
                    <TrendingUp className="h-12 w-12 mb-2 text-slate-500" />
                    <p>{loading ? 'Loading...' : 'No data for the selected period.'}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Collections list (customers with balance > 0 and phone) – #53 */}
          {activeTab === 'collections' && (
            <div className="space-y-6">
              <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-neutral-900">Outstanding Collections</h3>
                    <p className="text-sm text-neutral-600 mt-1">
                      Customers with balance &gt; 0 — use for collection calls. Export or print to take on the go.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const list = reportData.collectionsList || []
                        if (list.length === 0) {
                          toast.error('No data to export')
                          return
                        }
                        const headers = ['Name', 'Phone', 'Balance', 'Address']
                        const rows = list.map(c => [
                          (c.name || '').replace(/"/g, '""'),
                          (c.phone || '').replace(/"/g, '""'),
                          String(Number(c.pendingBalance ?? c.balance ?? 0).toFixed(2)),
                          (c.address || '').replace(/"/g, '""')
                        ])
                        const csv = [headers.join(','), ...rows.map(r => r.map(cell => `"${cell}"`).join(','))].join('\r\n')
                        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `collections_${localDateString()}.csv`
                        a.click()
                        URL.revokeObjectURL(url)
                        toast.success('CSV downloaded')
                      }}
                      className="px-4 py-2 bg-warning-fg text-white rounded-lg hover:bg-warning-fg flex items-center gap-2"
                      disabled={!reportData.collectionsList?.length}
                    >
                      <Download className="h-4 w-4" />
                      Export CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-4 py-2 bg-neutral-600 text-white rounded-lg hover:bg-neutral-700 flex items-center gap-2"
                    >
                      <FileText className="h-4 w-4" />
                      Print
                    </button>
                  </div>
                </div>
                {loading ? (
                  <LoadingCard />
                ) : reportData.collectionsList && reportData.collectionsList.length > 0 ? (
                  <div className="overflow-x-auto" id="collections-print">
                    <table className="min-w-full divide-y divide-neutral-200">
                      <thead className="bg-neutral-50">
                        <tr>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Customer</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Phone</th>
                          <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Balance</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 hidden sm:table-cell">Address</th>
                          <th className="px-6 py-3 text-center text-xs font-medium text-neutral-700 ">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-neutral-200">
                        {reportData.collectionsList.map((c) => (
                          <tr key={c.id} className="hover:bg-neutral-50">
                            <td className="px-6 py-4 whitespace-nowrap font-medium text-neutral-900">{c.name || '—'}</td>
                            <td className="px-6 py-4 whitespace-nowrap text-neutral-700">{c.phone || '—'}</td>
                            <td className="px-6 py-4 whitespace-nowrap text-right font-semibold text-error-fg">
                              <span className={moneyTone('due', c.pendingBalance ?? c.balance ?? 0)}>{formatCurrency(c.pendingBalance ?? c.balance ?? 0)}</span>
                            </td>
                            <td className="px-6 py-4 text-neutral-600 hidden sm:table-cell max-w-xs truncate">{c.address || '—'}</td>
                            <td className="px-6 py-4 whitespace-nowrap text-center">
                              {c.id ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(
                                    buildCustomerLedgerHref({ customerId: c.id, tab: 'payments', openPayment: true }),
                                    { state: { returnTo: ledgerReturnTo } }
                                  )}
                                  className="min-h-[44px] px-3 text-sm font-medium text-primary-700 hover:underline"
                                >
                                  Collect
                                </button>
                              ) : (
                                <span className="text-xs text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-neutral-50">
                        <tr>
                          <td className="px-6 py-4 font-semibold text-neutral-900">Total</td>
                          <td></td>
                          <td className="px-6 py-4 text-right font-bold text-error-fg">
                            <span className={moneyTone('due', (reportData.collectionsList || []).reduce((s, c) => s + (Number(c.pendingBalance ?? c.balance) || 0), 0))}>{formatCurrency((reportData.collectionsList || []).reduce((s, c) => s + (Number(c.pendingBalance ?? c.balance) || 0), 0))}</span>
                          </td>
                          <td className="hidden sm:table-cell"></td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ) : reportData.collectionsList === null ? (
                  <div className="flex flex-col items-center justify-center py-12 text-neutral-500">
                    <Phone className="h-12 w-12 mb-2 text-slate-500" />
                    <p>Collections could not be loaded</p>
                    <p className="text-sm mt-1">Refresh to try again.</p>
                  </div>
                ) : (
                  <EmptyState compact icon={Phone} title="No customers with outstanding balance" description="All customer balances are settled" />
                )}
              </div>
            </div>
          )}

          {/* Staff Performance Tab */}
          {/* Cheque Report Tab */}
          {activeTab === 'cheque' && (
            <div className="space-y-6">
              <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
                <div className="bg-white border border-neutral-200 px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
                  <div>
                    <h3 className="text-lg font-semibold text-neutral-900">Cheque Report</h3>
                    <p className="text-sm text-neutral-600 mt-1">All cheque payments and their status</p>
                  </div>
                  <button
                    onClick={async () => {
                      try {
                        toast.loading('Exporting cheque report...')
                        // TODO: Add export endpoint for cheque report
                        toast.dismiss()
                        showToast.info('Cheque report export coming soon')
                      } catch (error) {
                        console.error('Failed to export:', error)
                        toast.dismiss()
                        if (!error?._handledByInterceptor) toast.error('Failed to export cheque report')
                      }
                    }}
                    className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 flex items-center gap-2 transition-colors"
                    disabled={!reportData.chequeReport || reportData.chequeReport.length === 0}
                  >
                    <Download className="h-4 w-4" />
                    <span>Export Excel</span>
                  </button>
                </div>
                {reportData.chequeReport && reportData.chequeReport.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-neutral-200">
                      <thead className="bg-neutral-50">
                        <tr>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Cheque No</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Customer</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Invoice</th>
                          <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Amount</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Cheque Date</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Status</th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-neutral-200">
                        {reportData.chequeReport.map((cheque) => (
                          <tr key={cheque.id} className="hover:bg-neutral-50">
                            <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-neutral-900">
                              {cheque.chequeNumber || cheque.referenceNumber || '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-neutral-900">
                              {cheque.customerName || 'Cash Customer'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-neutral-600">
                              {cheque.invoiceNo || '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-neutral-900">
                              {formatCurrency(cheque.amount || 0)}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-neutral-600">
                              {cheque.chequeDate ? new Date(cheque.chequeDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
 cheque.status === 'CLEARED' ? 'bg-green-100 text-green-800' :
 cheque.status === 'BOUNCED' ? 'bg-red-100 text-red-800' :
 'bg-yellow-100 text-yellow-800'
 }`}>
                                {cheque.status || 'PENDING'}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm">
                              {cheque.status === 'PENDING' && isAdminOrOwner(user) && (
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={async () => {
                                      try {
                                        const response = await paymentsAPI.updatePaymentStatus(cheque.id, 'CLEARED')
                                        if (response?.success) {
                                          toast.success('Cheque marked as cleared')
                                          fetchReportData(true)
                                        } else {
                                          toast.error(response?.message || 'Failed to update cheque status')
                                        }
                                      } catch (error) {
                                        console.error('Failed to clear cheque:', error)
                                        toast.error(error?.response?.data?.message || 'Failed to clear cheque')
                                      }
                                    }}
                                    className="text-success-fg hover:text-green-800 font-medium"
                                  >
                                    Clear
                                  </button>
                                  <button
                                    onClick={async () => {
                                      try {
                                        const response = await paymentsAPI.updatePaymentStatus(cheque.id, 'BOUNCED')
                                        if (response?.success) {
                                          toast.success('Cheque marked as bounced')
                                          fetchReportData(true)
                                        } else {
                                          toast.error(response?.message || 'Failed to update cheque status')
                                        }
                                      } catch (error) {
                                        console.error('Failed to bounce cheque:', error)
                                        toast.error(error?.response?.data?.message || 'Failed to bounce cheque')
                                      }
                                    }}
                                    className="text-error-fg hover:text-red-800 font-medium"
                                  >
                                    Bounce
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState compact icon={ShieldCheck} title="No cheque payments found" description="No cheques recorded for the selected period" />
                )}
              </div>
            </div>
          )}

          {activeTab === 'staff' && (
            <div className="space-y-6">
              <h3 className="text-lg font-semibold text-neutral-900">Staff Performance Report</h3>
              <p className="text-sm text-neutral-600">
                Per-staff sales and collection metrics (Owner view). Uses the shared date range above; filter by route to see performance for a single route.
              </p>
              {reportData.staffReport && reportData.staffReport.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-neutral-200">
                    <thead className="bg-neutral-50 sticky top-0">
                      <tr>
                        <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Staff Name</th>
                        <th className="px-6 py-3 text-left text-xs font-medium text-neutral-700 ">Assigned Routes</th>
                        <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Invoices</th>
                        <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Total Billed</th>
                        <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Collected</th>
                        <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Collection Rate</th>
                        <th className="px-6 py-3 text-right text-xs font-medium text-neutral-700 ">Avg Days to Pay</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-neutral-200">
                      {reportData.staffReport.map((staff, idx) => (
                        <tr key={staff.userId} className="hover:bg-neutral-50">
                          <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-neutral-900">
                            {staff.userName}
                          </td>
                          <td className="px-6 py-4 text-sm text-neutral-600 max-w-xs truncate" title={staff.assignedRoutes}>
                            {staff.assignedRoutes}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-neutral-900">
                            {staff.invoicesCreated}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-neutral-900">
                            {formatCurrency(staff.totalBilled)}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-success-fg">
                            <span className={moneyTone('paid', staff.cashCollected)}>{formatCurrency(staff.cashCollected)}</span>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm text-right">
                            <span className={staff.collectionRatePercent >= 80 ? 'text-success-fg font-medium' : staff.collectionRatePercent >= 50 ? 'text-yellow-600' : 'text-error-fg'}>
                              {staff.collectionRatePercent}%
                            </span>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-neutral-600">
                            {staff.avgDaysToPay > 0 ? `${staff.avgDaysToPay} days` : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {reportData.staffReport.length > 0 && (
                    <div className="mt-3 flex items-center justify-between text-sm text-neutral-500">
                      <span>Best Collector: {reportData.staffReport.reduce((best, s) =>
                        (s.totalBilled > 0 && (s.collectionRatePercent > (best?.collectionRatePercent ?? -1))) ? s : best
                      , reportData.staffReport[0] || null)?.userName ?? '-'}</span>
                    </div>
                  )}
                </div>
              ) : (
                <EmptyState compact icon={Users} title="No staff performance data for this period" description="Add Staff users and assign them to routes to see metrics" />
              )}
            </div>
          )}

          {/* AI Insights Tab */}
          {activeTab === 'ai' && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
                <div className="flex items-center mb-4">
                  <Eye className="h-6 w-6 text-primary-600 mr-2" />
                  <h3 className="text-lg font-semibold text-neutral-900">Business insights</h3>
                </div>
                <p className="text-neutral-600 mb-6">
                  Rule-based suggestions worked out from your own sales, stock and customer balances. No AI model is used here.
                </p>
                {reportData.insightMeta?.topSellers?.length > 0 && (
                  <div className="mb-6 rounded-lg border border-neutral-200 bg-white p-4">
                    <h4 className="text-sm font-semibold text-neutral-900">
                      Top sellers by {reportData.insightMeta.basis} (last {reportData.insightMeta.periodDays} days)
                    </h4>
                    <ol className="mt-2 space-y-1 text-sm">
                      {reportData.insightMeta.topSellers.map((item) => (
                        <li key={item.id} className="flex justify-between gap-3">
                          <span className="min-w-0 break-words">{item.name}</span>
                          <span className="shrink-0 tabular-nums text-neutral-700">{formatCurrency(item.revenue)}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="mt-2 text-xs text-neutral-500">
                      Sum of invoice lines, deleted invoices excluded.{reportData.insightMeta.asOf ? ` As of ${new Date(reportData.insightMeta.asOf).toLocaleString()}.` : ''}
                    </p>
                  </div>
                )}

                {reportData.aiSuggestions && reportData.aiSuggestions.length > 0 ? (
                  <div className="space-y-4">
                    {reportData.aiSuggestions.map((suggestion, index) => (
                      <div key={index} className={`p-4 rounded-lg ${suggestion.priority === 'high' ? 'bg-error-bg border-red-400' :
 suggestion.priority === 'medium' ? 'bg-yellow-50 border-yellow-400' :
 'bg-success-bg border-green-400'
 }`}>
                        <div className="flex items-start justify-between">
                          <div className="flex-1">
                            <h4 className="font-medium text-neutral-900">{suggestion.title}</h4>
                            <p className="text-sm text-neutral-600 mt-1">{suggestion.description}</p>
                          </div>
                          <button className="ml-4 px-3 py-1 bg-primary-600 text-white text-sm rounded-md hover:bg-primary-700">
                            {suggestion.action}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center justify-center py-12 text-neutral-500">
                    No suggestions right now. Nothing in your stock, margins or balances needs attention.
                  </div>
                )}
              </div>
            </div>
          )}

          </>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  )
}

export default ReportsPage
