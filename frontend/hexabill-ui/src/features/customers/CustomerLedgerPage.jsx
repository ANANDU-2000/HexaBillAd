import { playSound } from '../../utils/sounds'
import { moneyText } from '../../components/ui/Money'
import { DatePresetChips } from '../../components/ui/DateRangeFilter'
import { askAgentItem } from '../assistant/askAgent'
import { isAssistantEnabled } from '../assistant/assistantDraft'
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { loadAllCustomerPages } from '../../utils/loadAllPages'
import { statusTone, statusLabel } from '../../utils/statusTone'
import { useForm } from 'react-hook-form'
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom'
import {
  Search,
  Download,
  Printer,
  RefreshCw,
  Plus,
  FileText,
  Eye,
  DollarSign,
  TrendingUp,
  Users,
  CreditCard,
  Calendar,
  CheckCircle,
  XCircle,
  Clock,
  Send,
  Filter,
  X,
  Edit,
  Trash2,
  Wallet,
  AlertTriangle,
  ArrowLeft,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  AlertCircle
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useRequestControl } from '../../hooks/useRequestControl'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import { readApiErrorReason, saveOutcomeIsUncertain, uncertainSaveMessage } from '../../utils/apiError'
import { useBranding } from '../../tenant/TenantBrandingContext'
import { formatCurrency, formatBalancePlain, roundMoney } from '../../utils/currency'
import { createLedgerPaymentJournal, isDefinitivePaymentRejection, ledgerPaymentForm, ledgerPaymentScope, PAYMENT_RECONCILE_DELAYS_MS, settlePendingPayment, summarizeReconcileLookups } from '../../utils/ledgerPaymentIntent'
import { invoiceBillTotals } from '../../utils/invoiceBillTotals'
import { billingDateWindow, canonicalOutstandingBalance, mergeCustomerBillRows, salePdfId } from '../../utils/customerBillRows'
import { LoadingCard, LoadingButton } from '../../components/Loading'
import { Input, Select } from '../../components/Form'
import Modal from '../../components/Modal'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import { OverflowMenu, Money, Segmented, ModernTable, RowMenu, Badge, FilterChip, FilterSelect, StatStrip } from '../../components/ui'
import { customersAPI, paymentsAPI, salesAPI, reportsAPI, adminAPI, returnsAPI, subscriptionAPI, legacyAPI, openLegacyInvoicePdf, legacyPdfErrorMessage } from '../../services/index'
import {
  computeInvoiceSettlementShortfall,
  computeOutstanding,
  TENANT_FEATURE_SETTLEMENT_ADJUSTMENTS
} from '../../utils/salePaymentSettlement'
import { Lock, Unlock } from 'lucide-react'
import toast from 'react-hot-toast'
import PaymentModal from '../../components/PaymentModal'
import EditPaymentModal from '../../components/EditPaymentModal'
import { mobilePageShellClass, mobileFilterGridClass, mobileDateInputClass } from '../../components/tallyFormClasses'
import { MobileIconTabBar, mobilePageTitleClass } from '../../components/mobilePageUi'
import InvoicePreviewModal from '../../components/InvoicePreviewModal'
import LegacyInvoiceDetailModal from '../../components/LegacyInvoiceDetailModal'
import ReceiptPreviewModal from '../../components/ReceiptPreviewModal'
import { isAdminOrOwner } from '../../utils/roles'
import {
  canReceiveLegacyReceipt,
  canReceivePaymentReceipt,
  currentReceiptSelection,
  paymentFromCustomerLedgerEntry,
  receiptIneligibilityReason
} from '../../utils/receiptEligibility'
import { offerReceiptPreviewAfterPayment } from '../../utils/offerReceiptPreview'
import { patchInvoicesAfterPayment, paymentCustomerFromResponse, updatedInvoicesFromPaymentResponse } from '../../utils/paymentInvoiceSync'
import { emitPaymentSaved, onPaymentSaved } from '../../utils/paymentEventBus'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { localDateString } from '../../utils/dateFormat'
import { normalizeLedgerTab, syncLedgerTabSearchParam } from '../../utils/customerLedgerUrl'
import { getReturnLabel, showReturnToPrompt } from '../../utils/returnNavigation'
import { customerLedgerScrollKey, readCustomerLedgerScroll, writeCustomerLedgerScroll } from '../../utils/customerLedgerScroll'
import { copyText } from '../../utils/clipboard.js'
import LoadingSkeleton from '../../components/ui/LoadingSkeleton'
import { moneyTone } from '../../utils/moneyTone'
import { oldestUnpaidDays } from '../../utils/oldestUnpaidDays'
import { describeSameDayPayment } from '../../utils/sameDayPayment'

// CRITICAL: Define status property name constants at top level to prevent minifier from creating 'st' variable
// These must be defined before any component code to avoid TDZ errors
const STATUS_PROP = 'status'
const TYPE_PROP = 'type'

const CustomerLedgerPage = () => {
  const { user } = useAuth()
  const { companyName } = useBranding()
  const { branches, routes, staffHasNoAssignments, loading: branchesRoutesLoading } = useBranchesRoutes()
  const navigate = useNavigate()
  const location = useLocation()
  const returnTo = typeof location.state?.returnTo === 'string' ? location.state.returnTo : null
  const [searchParams, setSearchParams] = useSearchParams()
  // Keep URL customerId only until initial deep-link hydrate finishes — never resurrect after user clears/searches
  const preserveUrlCustomerIdRef = useRef(Boolean(searchParams.get('customerId')))
  const ignoreUrlCustomerRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [paymentLoading, setPaymentLoading] = useState(false) // Separate loading state for payment submission
  const [customerLoading, setCustomerLoading] = useState(false) // Separate loading state for customer creation
  const [pdfLoading, setPdfLoading] = useState(false)

  // Use refs to track loading state synchronously (prevents race conditions)
  const paymentLoadingRef = useRef(false)
  const customerLoadingRef = useRef(false)
  const recalculateInProgress = useRef(new Set()) // Track recalculate calls to prevent flooding
  const ledgerLoadInProgressRef = useRef(null) // RISK-2: Only one ledger load at a time per customer (prevents race)
  const selectedCustomerIdRef = useRef(null) // current selection id (normalized); used for race-safe async guards
  const ledgerLoadSeqRef = useRef(0) // monotonic; discard superseded loadCustomerData responses
  const searchSeqRef = useRef(0) // monotonic; discard out-of-order search responses
  const [balanceRefreshSkeleton, setBalanceRefreshSkeleton] = useState(false) // "Refreshing balance…" after payment
  const [settlementAdjustmentsEnabled, setSettlementAdjustmentsEnabled] = useState(false)
  const [customers, setCustomers] = useState([])
  const [customersTotal, setCustomersTotal] = useState(0) // P-04: server total; the list itself is only a first page
  const [customersLoadFailed, setCustomersLoadFailed] = useState(false)
  const [filteredCustomers, setFilteredCustomers] = useState([]) // Kept for backwards compat; search uses searchDropdownResults
  const [searchDropdownResults, setSearchDropdownResults] = useState([])
  const [searchDropdownLoading, setSearchDropdownLoading] = useState(false)
  const [searchDropdownPage, setSearchDropdownPage] = useState(1)
  const [searchDropdownTotal, setSearchDropdownTotal] = useState(0)
  const searchDebounceRef = useRef(null)
  const CUSTOMER_SEARCH_PAGE_SIZE = 20
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [loadedForCustomerId, setLoadedForCustomerId] = useState(null) // normalized id whose ledger data is committed

  // Customer data
  const [customerLedger, setCustomerLedger] = useState([])
  const [customerInvoices, setCustomerInvoices] = useState([])
  const [customerPayments, setCustomerPayments] = useState([])
  const [outstandingInvoices, setOutstandingInvoices] = useState([])
  const [customerSummary, setCustomerSummary] = useState(null)

  const normalizeLedgerCustomerId = (id) => {
    if (id == null || id === '') return null
    if (id === 'cash' || id === 0 || id === '0') return 'cash'
    const n = typeof id === 'number' ? id : parseInt(id, 10)
    return Number.isNaN(n) ? id : n
  }

  // UI State
  const [activeTab, setActiveTab] = useState(() => normalizeLedgerTab(searchParams.get('tab')))
  // The Reports tab only needs totals; the other tabs need the full rows. Keep the current tab
  // readable from the loader without making it a dependency of every in-flight request.
  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab
  const fullDataLoadedForRef = useRef(null)
  const previousTabRef = useRef(activeTab)
  const ledgerScrollRef = useRef(null)
  const ledgerScrollStorageKey = useMemo(
    () => customerLedgerScrollKey({
      tenantId: user?.tenantId,
      userId: user?.id,
      customerId: selectedCustomer?.id,
      tab: activeTab
    }),
    [user?.tenantId, user?.id, selectedCustomer?.id, activeTab]
  )
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [showSettleCreditModal, setShowSettleCreditModal] = useState(false)
  const [settleCreditEntry, setSettleCreditEntry] = useState(null)
  const [dangerModal, setDangerModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    requireTypedText: null, // null or string like 'DELETE'
    showInput: false,
    inputPlaceholder: '',
    defaultValue: '',
    inputType: 'text',
    onConfirm: () => { }
  })
  const [paymentModalInvoiceId, setPaymentModalInvoiceId] = useState(null)
  const [showInvoiceModal, setShowInvoiceModal] = useState(false)
  const [showLegacyInvoiceModal, setShowLegacyInvoiceModal] = useState(false)
  // On phones the customer header already owns the screen; hide the shell's duplicate top bar.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    if (selectedCustomer?.id) document.body.dataset.customerFocus = 'on'
    else delete document.body.dataset.customerFocus
    return () => { delete document.body.dataset.customerFocus }
  }, [selectedCustomer?.id])

  const [selectedLegacyInvoiceId, setSelectedLegacyInvoiceId] = useState(null)
  const [selectedInvoiceForView, setSelectedInvoiceForView] = useState(null)
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false)
  const [showEditCustomerModal, setShowEditCustomerModal] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState(null)
  const [showSendStatementModal, setShowSendStatementModal] = useState(false)
  const [showReceiptPreviewModal, setShowReceiptPreviewModal] = useState(false)
  const [receiptPreviewPaymentIds, setReceiptPreviewPaymentIds] = useState([])
  const [receiptPreviewSource, setReceiptPreviewSource] = useState('payment')
  const [editingPayment, setEditingPayment] = useState(null)
  const [payAllOutstandingMode, setPayAllOutstandingMode] = useState(false)
  const [dateRange, setDateRange] = useState(() => {
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    if (fromParam && toParam) return { from: fromParam, to: toParam }
    return { from: '', to: '' }
  })
  const [ledgerFilters, setLedgerFilters] = useState({
    status: 'all',
    type: 'all'
  })
  const [ledgerBranchId, setLedgerBranchId] = useState(() => searchParams.get('branchId') || '')
  const [ledgerRouteId, setLedgerRouteId] = useState(() => searchParams.get('routeId') || '')
  const [ledgerStaffId, setLedgerStaffId] = useState(() => searchParams.get('staffId') || '')
  // Staged filter values; applied values above drive API calls
  const [pickerFiltersOpen, setPickerFiltersOpen] = useState(false)
  const [ledgerFiltersOpen, setLedgerFiltersOpen] = useState(false)
  const [filterDraft, setFilterDraft] = useState(() => {
    // Default to ALL dates (empty From/To) so unpaid/pending bills are never hidden and the
    // "All dates" chip matches the actually-applied range. Only use a range when pinned in the URL.
    return {
      from: searchParams.get('from') || '',
      to: searchParams.get('to') || '',
      branchId: searchParams.get('branchId') || '',
      routeId: searchParams.get('routeId') || '',
      staffId: searchParams.get('staffId') || '',
    }
  })
  const activePickerFilters = (filterDraft.branchId ? 1 : 0) + (filterDraft.routeId ? 1 : 0)

  const [staffUsers, setStaffUsers] = useState([])
  const [staffAssignmentsLoaded, setStaffAssignmentsLoaded] = useState(false)
  const [duplicateCheckModal, setDuplicateCheckModal] = useState({ isOpen: false, message: '', customerData: null })
  const [duplicatePaymentModal, setDuplicatePaymentModal] = useState({ isOpen: false, amount: 0 })
  const pendingPaymentRef = useRef(null) // Store pending payment for duplicate confirm
  const paymentJournal = useMemo(() => createLedgerPaymentJournal({
    getItem: key => window.sessionStorage.getItem(key),
    setItem: (key, value) => window.sessionStorage.setItem(key, value),
    removeItem: key => window.sessionStorage.removeItem(key),
  }), [])
  const paymentScope = ledgerPaymentScope({
    origin: window.location.origin, tenantId: user?.tenantId, userId: user?.id,
    customerId: normalizeLedgerCustomerId(selectedCustomer?.id),
  })
  const paymentScopeRef = useRef(paymentScope)
  paymentScopeRef.current = paymentScope
  const [unconfirmedPayment, setUnconfirmedPayment] = useState(null)
  const [paymentRecoveryError, setPaymentRecoveryError] = useState(null)
  useEffect(() => {
    try {
      setUnconfirmedPayment(paymentScope ? paymentJournal.read(paymentScope) : null)
      setPaymentRecoveryError(null)
    } catch (error) {
      setUnconfirmedPayment(null)
      setPaymentRecoveryError(error.message)
    }
  }, [paymentScope, paymentJournal])

  // A request left unconfirmed by an earlier visit is checked on load, not left for the user to find. On a definite
  // server answer the entry is settled WITHOUT re-posting: saved on the server -> confirmed and cleared (the payment is
  // already booked; nothing new is sent and nothing can time out); never stored -> released. Anything unclear stays,
  // with the Retry button. The key is held only while a check is in flight, so a check that is discarded (e.g. the
  // user switches customer while it runs) can still run again instead of disabling the banner for the whole tab.
  const autoReconcileInFlightRef = useRef(new Set())
  useEffect(() => {
    const intent = unconfirmedPayment
    if (!intent || intent.scope !== paymentScope || paymentLoadingRef.current) return
    const key = intent.idempotencyKey
    if (autoReconcileInFlightRef.current.has(key)) return
    autoReconcileInFlightRef.current.add(key)
    ;(async () => {
      try {
        // settlePendingPayment completes the journal and clears the banner for both definite answers; 'unknown' keeps it.
        const outcome = await settlePendingPayment(paymentJournal, intent.scope, reconcileSavedPayment)
        if (intent.scope !== paymentScopeRef.current) return
        if (outcome.state === 'saved') {
          setUnconfirmedPayment(null)
          toast.success(`Payment of ${formatCurrency(intent.request.amount)} is saved. Bill updated.`, { id: 'payment-previous-saved', duration: 5000 })
          // The form still holds this same payment: close it, and let every open screen reload its figures.
          if (Number(paymentForm.getValues('amount')) === Number(intent.request.amount)) setShowPaymentModal(false)
          window.dispatchEvent(new CustomEvent('dataUpdated'))
        } else if (outcome.state === 'not_saved') {
          setUnconfirmedPayment(null)
        }
      } finally {
        autoReconcileInFlightRef.current.delete(key)
      }
    })()
    // paymentLoading: a check skipped while the save was running must run once it ends, not only after leaving the page.
  }, [unconfirmedPayment, paymentScope, paymentJournal, paymentLoading])

  // Keyboard shortcuts refs
  const searchInputRef = useRef(null)

  // Separate form instances for customer and payment forms
  const customerForm = useForm()
  const paymentForm = useForm()

  const {
    register: customerRegister,
    handleSubmit: handleCustomerSubmit,
    reset: resetCustomerForm,
    setValue: setCustomerValue,
    watch: watchCustomer,
    formState: { errors: customerErrors }
  } = customerForm
  const addModalBranchId = watchCustomer('branchId')

  const {
    register: paymentRegister,
    handleSubmit: handlePaymentFormSubmit,
    reset: resetPaymentForm,
    setValue: setPaymentValue,
    watch: watchPayment,
    formState: { errors: paymentErrors }
  } = paymentForm

  const selectedSaleId = watchPayment('saleId')
  const selectedCustomerId = watchPayment('customerId')

  // Keep ref in sync for race-safe async checks (and set eagerly in select/clear helpers)
  useEffect(() => {
    selectedCustomerIdRef.current = normalizeLedgerCustomerId(selectedCustomer?.id)
  }, [selectedCustomer?.id])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    subscriptionAPI.checkFeature(TENANT_FEATURE_SETTLEMENT_ADJUSTMENTS)
      .then((res) => {
        if (!cancelled) setSettlementAdjustmentsEnabled(Boolean(res?.success && res?.data))
      })
      .catch(() => {
        if (!cancelled) setSettlementAdjustmentsEnabled(false)
      })
    return () => { cancelled = true }
  }, [user])

  // Sync key filters to URL so they survive navigation and browser back.
  // When selection is cleared, always drop customerId — otherwise hydrate re-selects the previous customer.
  useEffect(() => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      const id = selectedCustomer?.id
      const isRealCustomer = id != null && id !== 'cash' && id !== 0 && id !== '0'
      if (isRealCustomer) {
        params.set('customerId', String(id))
        preserveUrlCustomerIdRef.current = false
      } else if (preserveUrlCustomerIdRef.current && !selectedCustomer) {
        // Initial deep-link only: keep customerId until hydrate selects a customer
      } else {
        params.delete('customerId')
      }
      if (dateRange.from) params.set('from', dateRange.from)
      else params.delete('from')
      if (dateRange.to) params.set('to', dateRange.to)
      else params.delete('to')
      if (ledgerBranchId) params.set('branchId', ledgerBranchId)
      else params.delete('branchId')
      if (ledgerRouteId) params.set('routeId', ledgerRouteId)
      else params.delete('routeId')
      if (ledgerStaffId) params.set('staffId', ledgerStaffId)
      else params.delete('staffId')
      syncLedgerTabSearchParam(params, { tab: activeTab })
      return params
    }, { replace: true })
  }, [selectedCustomer?.id, dateRange.from, dateRange.to, ledgerBranchId, ledgerRouteId, ledgerStaffId, activeTab, setSearchParams])

  useEffect(() => {
    const fromUrl = normalizeLedgerTab(searchParams.get('tab'))
    setActiveTab((current) => (current === fromUrl ? current : fromUrl))
  }, [searchParams])

  useEffect(() => {
    if (loading || !selectedCustomer) return
    if (loadedForCustomerId !== normalizeLedgerCustomerId(selectedCustomer.id)) return
    const el = ledgerScrollRef.current
    if (!el) return
    const top = readCustomerLedgerScroll(ledgerScrollStorageKey)
    requestAnimationFrame(() => {
      if (ledgerScrollRef.current) ledgerScrollRef.current.scrollTop = top
    })
  }, [loading, loadedForCustomerId, selectedCustomer?.id, activeTab, ledgerScrollStorageKey])

  const persistLedgerScroll = useCallback(() => {
    const el = ledgerScrollRef.current
    if (!el) return
    writeCustomerLedgerScroll(ledgerScrollStorageKey, el.scrollTop)
  }, [ledgerScrollStorageKey])

  const handleLedgerTabChange = useCallback((nextTab) => {
    const el = ledgerScrollRef.current
    if (el) {
      const keyForCurrentTab = customerLedgerScrollKey({
        tenantId: user?.tenantId,
        userId: user?.id,
        customerId: selectedCustomer?.id,
        tab: activeTab
      })
      writeCustomerLedgerScroll(keyForCurrentTab, el.scrollTop)
    }
    setActiveTab(normalizeLedgerTab(nextTab))
  }, [activeTab, user?.tenantId, user?.id, selectedCustomer?.id])

  /** Leave customer ledger view; invalidate in-flight loads. Shared by Back + search. */
  const clearSelectedCustomer = useCallback((options = {}) => {
    persistLedgerScroll()
    ignoreUrlCustomerRef.current = true
    preserveUrlCustomerIdRef.current = false
    ledgerLoadSeqRef.current += 1
    ledgerLoadInProgressRef.current = null
    selectedCustomerIdRef.current = null
    setSelectedCustomer(null)
    setCustomerLedger([])
    setCustomerInvoices([])
    setCustomerPayments([])
    setOutstandingInvoices([])
    setCustomerSummary(null)
    setLoadedForCustomerId(null)
    if (!options.keepSearch) setSearchTerm('')
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('customerId')
      next.delete('recordPayment')
      return next
    }, { replace: true })
  }, [setSearchParams, persistLedgerScroll])

  // ========== ALL HANDLER FUNCTIONS - DEFINED FIRST ==========
  // Excel Export Handler
  const handleExportExcel = () => {
    if (!selectedCustomer || customerLedger.length === 0) {
      toast.error('No data to export')
      return
    }

    try {
      // Filter by date range
      const filteredEntries = customerLedger.filter(entry => {
        if (!dateRange.from && !dateRange.to) return true
        const entryDate = new Date(entry.date)
        if (dateRange.from) {
          const fromDate = new Date(dateRange.from)
          if (entryDate < fromDate) return false
        }
        if (dateRange.to) {
          const toDate = new Date(dateRange.to)
          toDate.setHours(23, 59, 59, 999)
          if (entryDate > toDate) return false
        }
        return true
      })

      // Create CSV content
      const headers = ['Date', 'Type', 'Invoice No', 'Payment Mode', 'Debit (AED)', 'Credit (AED)', 'Status', 'Balance']
      const rows = filteredEntries.map(entry => {
        const dateStr = entry.type === 'Payment'
          ? new Date(entry.date).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
          : new Date(entry.date).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })

        const debit = Number(entry.debit) || 0
        const credit = Number(entry.credit) || 0
        const balance = Number(entry.balance) || 0
        return [
          dateStr,
          entry.type || '',
          entry.reference || '-',
          entry.paymentMode || entry.PaymentMode || '-',
          debit > 0 ? debit.toFixed(2) : '',
          credit > 0 ? credit.toFixed(2) : '',
          (entry[STATUS_PROP] || '-'),
          balance.toFixed(2)
        ]
      })

      // Add closing balance row
      const lastBalance = filteredEntries.length > 0 ? filteredEntries[filteredEntries.length - 1].balance : 0
      const closingBalance = Number(lastBalance) || 0
      rows.push(['', '', '', '', '', '', 'Closing Balance', closingBalance.toFixed(2)])

      // Convert to CSV
      const csvContent = [
        headers.join(','),
        ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
      ].join('\n')

      // Create blob and download
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
      const link = document.createElement('a')
      const url = URL.createObjectURL(blob)
      link.setAttribute('href', url)
      link.setAttribute('download', `Ledger_${selectedCustomer.name}_${localDateString(new Date())}.csv`)
      link.style.visibility = 'hidden'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      toast.success('Ledger exported to Excel successfully', { id: 'ledger-export', duration: 4000 })
    } catch (error) {
      console.error('Export error:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to export ledger')
    }
  }

  // Auto-apply filters with debounce (reduces API calls while user is selecting)
  const filterApplyTimeoutRef = useRef(null)
  const applyLedgerFilters = (immediate = false) => {
    if (filterApplyTimeoutRef.current) {
      clearTimeout(filterApplyTimeoutRef.current)
      filterApplyTimeoutRef.current = null
    }
    
    const applyFilters = () => {
      setDateRange({ from: filterDraft.from, to: filterDraft.to })
      setLedgerBranchId(filterDraft.branchId)
      setLedgerRouteId(filterDraft.routeId)
      setLedgerStaffId(filterDraft.staffId)
      const branchId = filterDraft.branchId || undefined
      const routeId = filterDraft.routeId || undefined
      if (branchId) {
        fetchCustomers({ branchId, routeId })
      } else if (isAdminOrOwner(user)) {
        fetchCustomers()
      }
      fetchCustomerSearch(searchTerm || '', 1, false)
    }
    
    if (immediate) {
      applyFilters()
    } else {
      // Debounce: auto-apply after 800ms of no changes
      filterApplyTimeoutRef.current = setTimeout(applyFilters, 800)
    }
  }

  // Auto-apply filters when filterDraft changes (debounced)
  useEffect(() => {
    if (selectedCustomer) {
      applyLedgerFilters(false)
    }
    return () => {
      if (filterApplyTimeoutRef.current) {
        clearTimeout(filterApplyTimeoutRef.current)
      }
    }
  }, [filterDraft.from, filterDraft.to, filterDraft.branchId, filterDraft.routeId, filterDraft.staffId])

  // Initial customer load: Owner/Admin get all; Staff get scoped list after default filter is set
  useEffect(() => {
    if (!user) return
    if (isAdminOrOwner(user)) {
      fetchCustomers()
    }
  }, [user])

  // CRITICAL: Branches/routes from context MUST be declared BEFORE useEffect hooks that use them
  // Move these declarations BEFORE any useEffect that references them to prevent TDZ errors
  const availableBranches = useMemo(() => branches || [], [branches])
  const availableRoutes = useMemo(() => routes || [], [routes])

  // Staff: load customers scoped to default (or current) branch/route once filter is set; if no assignments, show message
  useEffect(() => {
    if (!user || isAdminOrOwner(user)) return
    if (branchesRoutesLoading) return // Wait for branches/routes context to load before deciding
    if (availableBranches.length === 0 && availableRoutes.length === 0) {
      // Staff with no assignments - show helpful message
      setLoading(false)
      setCustomers([])
      if (staffHasNoAssignments) {
        toast.error('You have not been assigned to any branches or routes. Please contact your administrator.', { duration: 5000 })
      }
      return
    }
    let branchId = filterDraft.branchId || ledgerBranchId
    let routeId = filterDraft.routeId || ledgerRouteId
    // Staff with branches but no branch selected: auto-select first branch/route to break loading deadlock
    if (!branchId && (availableBranches.length > 0 || availableRoutes.length > 0)) {
      if (availableBranches.length > 0) {
        const firstBranch = availableBranches[0]
        const branchRoutes = availableRoutes.filter(r => r.branchId === firstBranch.id)
        branchId = String(firstBranch.id)
        routeId = routeId || (branchRoutes.length > 0 ? String(branchRoutes[0].id) : '')
      } else if (availableRoutes.length > 0) {
        const firstRoute = availableRoutes[0]
        branchId = firstRoute.branchId ? String(firstRoute.branchId) : ''
        routeId = String(firstRoute.id)
      }
      if (branchId || routeId) {
        setLedgerBranchId(branchId)
        setLedgerRouteId(routeId)
        setFilterDraft(prev => ({ ...prev, branchId, routeId }))
      }
    }
    if (branchId || routeId) {
      fetchCustomers({ branchId: branchId || undefined, routeId: routeId || undefined })
    }
  }, [user, filterDraft.branchId, filterDraft.routeId, ledgerBranchId, ledgerRouteId, availableBranches, availableRoutes, staffHasNoAssignments, branchesRoutesLoading])

  // Load customer from URL parameter (deep-link). Do not overwrite a newer intentional selection.
  useEffect(() => {
    const customerIdParam = searchParams.get('customerId')
    if (ignoreUrlCustomerRef.current) {
      if (!customerIdParam) ignoreUrlCustomerRef.current = false
      return
    }
    if (!customerIdParam) {
      preserveUrlCustomerIdRef.current = false
      return
    }
    const customerId = parseInt(customerIdParam, 10)
    if (isNaN(customerId)) return

    const currentId = selectedCustomerIdRef.current
    if (currentId === customerId) return
    // User already selected someone else (ref set eagerly) — ignore stale URL id
    if (currentId != null && currentId !== customerId) return

    const applyFromUrl = (customer) => {
      if (!customer?.id) return
      if (selectedCustomerIdRef.current != null && selectedCustomerIdRef.current !== customer.id) return
      preserveUrlCustomerIdRef.current = false
      selectedCustomerIdRef.current = normalizeLedgerCustomerId(customer.id)
      setLoadedForCustomerId(null)
      setSelectedCustomer(customer)
    }

    const customer = customers.find(c => c.id === customerId)
    if (customer) {
      applyFromUrl(customer)
      return
    }

    let cancelled = false
    customersAPI.getCustomer(customerId).then(response => {
      if (cancelled) return
      if (response?.success && response?.data) {
        applyFromUrl(response.data)
      }
    }).catch(err => console.error('Failed to load customer from URL:', err))
    return () => { cancelled = true }
  }, [searchParams, customers, selectedCustomer?.id])

  const recordPaymentParam = searchParams.get('recordPayment')
  useEffect(() => {
    if (!recordPaymentParam || !selectedCustomer?.id || selectedCustomer.id === 'cash' || selectedCustomer.id === 0) return
    const normalizedId = normalizeLedgerCustomerId(selectedCustomer.id)
    if (loadedForCustomerId !== normalizedId) return
    const saleId = parseInt(recordPaymentParam, 10)
    if (Number.isNaN(saleId)) return
    setActiveTab('payments')
    setPaymentModalInvoiceId(saleId)
    setShowPaymentModal(true)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('recordPayment')
      return next
    }, { replace: true })
  }, [selectedCustomer?.id, recordPaymentParam, loadedForCustomerId, setSearchParams])

  const openPaymentParam = searchParams.get('openPayment')
  useEffect(() => {
    if (openPaymentParam !== '1' || !selectedCustomer?.id || selectedCustomer.id === 'cash' || selectedCustomer.id === 0) return
    const normalizedId = normalizeLedgerCustomerId(selectedCustomer.id)
    if (loadedForCustomerId !== normalizedId) return
    setActiveTab('payments')
    setPaymentModalInvoiceId(null)
    setShowPaymentModal(true)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('openPayment')
      return next
    }, { replace: true })
  }, [selectedCustomer?.id, openPaymentParam, loadedForCustomerId, setSearchParams])

  // Load customer data when selected or date range changes (debounced to prevent excessive calls)
  useEffect(() => {
    if (selectedCustomer) {
      const timeoutId = setTimeout(() => {
        loadCustomerData(selectedCustomer.id)
      }, 300) // 300ms debounce
      return () => clearTimeout(timeoutId)
    }
  }, [selectedCustomer?.id, dateRange.from, dateRange.to])

  // Reports loads only totals. The first time the user opens Ledger/Bills/Payments for that customer,
  // fetch the full rows once; switching back and forth afterwards reuses the loaded data.
  useEffect(() => {
    const previousTab = previousTabRef.current
    previousTabRef.current = activeTab
    if (previousTab === activeTab) return
    const id = selectedCustomer?.id
    if (!id || id === 'cash' || id === 0) return
    if (activeTab === 'reports') return
    const normalized = normalizeLedgerCustomerId(id)
    if (fullDataLoadedForRef.current === normalized) return
    setLoadedForCustomerId(null)
    loadCustomerData(id, { forceFull: true })
  }, [activeTab, selectedCustomer?.id])

  // Load staff users only (branches/routes from shared context)
  useEffect(() => {
    const load = async () => {
      try {
        if (isAdminOrOwner(user)) {
          const uRes = await adminAPI.getUsers().catch(() => ({ success: false }))
          if (uRes?.success && uRes?.data) {
            const staffList = Array.isArray(uRes.data) ? uRes.data : (uRes.data?.items || [])
            setStaffUsers(staffList)
          }
        } else if (user) {
          setStaffUsers([user])
        }
        setStaffAssignmentsLoaded(true)
      } catch (err) {
        console.error('Failed to load staff users:', err)
        setStaffAssignmentsLoaded(true)
      }
    }
    load()
  }, [user])

  const availableStaff = useMemo(() => {
    if (!user) return []
    if (isAdminOrOwner(user)) return staffUsers
    // Staff can only see themselves
    return staffUsers.filter(u => u.id === user.id)
  }, [staffUsers, user])
  // One-line summary of the period/branch/route/staff filters for the phone toggle (UX-L02).
  const ledgerFilterSummary = (() => {
    const fmt = (d) => {
      if (!d) return '…'
      const [y, m, day] = String(d).split('-')
      return day && m && y ? `${day}/${m}/${y.slice(2)}` : d
    }
    const parts = [`${fmt(filterDraft.from)}–${fmt(filterDraft.to)}`]
    const branch = availableBranches.find((b) => String(b.id) === String(filterDraft.branchId))
    const route = availableRoutes.find((r) => String(r.id) === String(filterDraft.routeId))
    const staff = availableStaff.find((u) => String(u.id) === String(filterDraft.staffId))
    parts.push(branch ? branch.name : 'All branches')
    if (route) parts.push(route.name)
    if (staff) parts.push(staff.name || staff.email)
    return parts.join(' · ')
  })()

  // Auto-select filters for Staff: default to first assigned branch and first route of that branch
  useEffect(() => {
    if (user && !isAdminOrOwner(user) && !loading) {
      if (!ledgerBranchId && availableBranches.length > 0) {
        const branchIdStr = availableBranches[0].id.toString()
        const branchRoutes = availableRoutes.filter(r => r.branchId === availableBranches[0].id)
        const routeIdStr = branchRoutes.length > 0 ? branchRoutes[0].id.toString() : ''
        setLedgerBranchId(branchIdStr)
        setLedgerRouteId(routeIdStr)
        setFilterDraft(prev => ({ ...prev, branchId: branchIdStr, routeId: routeIdStr }))
      }
      // NOTE: Do NOT auto-set staffId for staff users. Staff should see ALL customer transactions
      // (from any creator). The staffId filter is only for admin/owner to filter by specific staff.
    }
  }, [user, availableBranches, availableRoutes, ledgerBranchId, ledgerRouteId, ledgerStaffId, loading])

  // Auto-fill branch/route from selected customer (Staff and Owner) - when customer selected, set filters
  useEffect(() => {
    if (!selectedCustomer?.id) return
    if (availableBranches.length === 0 || availableRoutes.length === 0) return
    const bid = selectedCustomer.branchId != null ? Number(selectedCustomer.branchId) : null
    const rid = selectedCustomer.routeId != null ? Number(selectedCustomer.routeId) : null
    if (bid != null && availableBranches.some(b => b.id === bid)) {
      setLedgerBranchId(String(bid))
      setFilterDraft(prev => ({ ...prev, branchId: String(bid) }))
    }
    if (rid != null && availableRoutes.some(r => r.id === rid)) {
      setLedgerRouteId(String(rid))
      setFilterDraft(prev => ({ ...prev, routeId: String(rid) }))
    }
  }, [selectedCustomer?.id, selectedCustomer?.branchId, selectedCustomer?.routeId, availableBranches, availableRoutes])

  // If customer selected but has no branchId/routeId, fetch full customer and set branch/route
  useEffect(() => {
    if (!selectedCustomer?.id) return
    if (selectedCustomer.id === 'cash' || selectedCustomer.id === 0) return // Cash customer has no DB record
    if (selectedCustomer.branchId != null || selectedCustomer.routeId != null) return
    let cancelled = false
    customersAPI.getCustomer(selectedCustomer.id)
      .then(res => {
        if (cancelled) return
        const data = res?.data ?? res
        if (!data?.id || (data.branchId == null && data.routeId == null)) return
        const bid = data.branchId != null ? Number(data.branchId) : null
        const rid = data.routeId != null ? Number(data.routeId) : null
        if (bid != null && availableBranches.some(b => b.id === bid)) {
          setLedgerBranchId(String(bid))
          setFilterDraft(prev => ({ ...prev, branchId: String(bid) }))
        }
        if (rid != null && availableRoutes.some(r => r.id === rid)) {
          setLedgerRouteId(String(rid))
          setFilterDraft(prev => ({ ...prev, routeId: String(rid) }))
        }
        setSelectedCustomer(prev => prev && prev.id === data.id ? { ...prev, branchId: data.branchId, routeId: data.routeId } : prev)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [selectedCustomer?.id, availableBranches, availableRoutes])

  // Soft refresh on payment/data events only — NEVER on window focus (that caused minimize→restore refresh loops).
  useEffect(() => {
    const customerId = selectedCustomer?.id
    if (!customerId) return

    let timer = null
    const scheduleRefresh = () => {
      if (editingPayment || showPaymentModal || showReceiptPreviewModal) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (ledgerLoadInProgressRef.current) return
        loadCustomerData(customerId)
      }, 400)
    }

    window.addEventListener('dataUpdated', scheduleRefresh)
    window.addEventListener('paymentCreated', scheduleRefresh)
    window.addEventListener('paymentUpdated', scheduleRefresh)
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('dataUpdated', scheduleRefresh)
      window.removeEventListener('paymentCreated', scheduleRefresh)
      window.removeEventListener('paymentUpdated', scheduleRefresh)
    }
  }, [selectedCustomer?.id, editingPayment, showPaymentModal, showReceiptPreviewModal])

  // Server-side search for customer dropdown (debounced)
  const fetchCustomerSearch = useCallback(async (query, page = 1, append = false) => {
    const seq = ++searchSeqRef.current
    setSearchDropdownLoading(true)
    try {
      const params = {
        page,
        pageSize: CUSTOMER_SEARCH_PAGE_SIZE,
        branchId: filterDraft.branchId ? parseInt(filterDraft.branchId, 10) : undefined,
        routeId: filterDraft.routeId ? parseInt(filterDraft.routeId, 10) : undefined
      }
      if (query && query.trim()) params.search = query.trim()
      const res = await customersAPI.getCustomers(params)
      if (seq !== searchSeqRef.current) return
      const items = res?.data?.items ?? res?.items ?? []
      const total = res?.data?.totalCount ?? res?.totalCount ?? items.length
      setSearchDropdownTotal(total)
      setSearchDropdownPage(page)
      setSearchDropdownResults(append ? prev => [...prev, ...items] : items)
    } catch (err) {
      if (seq !== searchSeqRef.current) return
      if (!err?._handledByInterceptor) toast.error('Failed to search customers')
      setSearchDropdownResults(append ? prev => prev : [])
    } finally {
      if (seq === searchSeqRef.current) {
        setSearchDropdownLoading(false)
      }
    }
  }, [filterDraft.branchId, filterDraft.routeId])

  useEffect(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    if (!searchTerm?.trim()) {
      fetchCustomerSearch('', 1, false)
      return
    }
    searchDebounceRef.current = setTimeout(() => {
      fetchCustomerSearch(searchTerm, 1, false)
    }, 300)
    return () => { if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current) }
  }, [searchTerm, filterDraft.branchId, filterDraft.routeId, fetchCustomerSearch])

  // Keep filterCustomers for any legacy usage; sync filteredCustomers from searchDropdownResults when dropdown visible
  useEffect(() => {
    filterCustomers()
  }, [customers, searchTerm])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyPress = (e) => {
      // F2 - Focus search
      if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
      // F4 - Add Payment
      if (e.key === 'F4' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        if (selectedCustomer) {
          setShowPaymentModal(true)
        }
      }
      // F5 - View Statement
      if (e.key === 'F5' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        if (selectedCustomer) {
          handleExportStatement()
        }
      }
      // F7 - Export PDF
      if (e.key === 'F7' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        if (selectedCustomer) {
          handleExportPDF()
        }
      }
    }

    window.addEventListener('keydown', handleKeyPress)
    return () => window.removeEventListener('keydown', handleKeyPress)
  }, [selectedCustomer])

  const fetchCustomers = async (opts = {}) => {
    try {
      setLoading(true)
      // P-04: first page of 20 only. The switcher searches on the server and a deep link loads its own customer.
      const params = { page: 1, pageSize: 20 }
      if (opts.branchId) params.branchId = typeof opts.branchId === 'number' ? opts.branchId : parseInt(opts.branchId, 10)
      if (opts.routeId) params.routeId = typeof opts.routeId === 'number' ? opts.routeId : parseInt(opts.routeId, 10)
      const response = await customersAPI.getCustomers(params)
      if (response.success && response.data) {
        setCustomers(response.data.items || [])
        setCustomersTotal(response.data.totalCount ?? (response.data.items || []).length)
        setCustomersLoadFailed(false)
      } else {
        setCustomersLoadFailed(true)
      }
    } catch (error) {
      setCustomersLoadFailed(true)
      console.error('Failed to load customers:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to load customers')
    } finally {
      setLoading(false)
    }
  }

  const filterCustomers = () => {
    let filtered = customers
    if (searchTerm) {
      const term = searchTerm.toLowerCase()
      filtered = filtered.filter(c =>
        c.name?.toLowerCase().includes(term) ||
        c.phone?.includes(term) ||
        c.trn?.toLowerCase().includes(term) ||
        c.address?.toLowerCase().includes(term)
      )
    }
    setFilteredCustomers(filtered)
  }

  // ============================================================================
  // DATA VALIDATION & RECONCILIATION FUNCTIONS - GUARANTEE REAL DATA INTEGRITY
  // ============================================================================

  /**
   * Validate and reconcile customer data to ensure 100% accuracy
   * Returns validation report with any discrepancies found
   */
  const validateAndReconcileCustomerData = async (customerId, ledgerData, invoicesData, paymentsData, customerData) => {
    const validationReport = {
      isValid: true,
      errors: [],
      warnings: [],
      discrepancies: []
    }

    try {
      // 1. VALIDATE CUSTOMER ID CONSISTENCY
      if (!customerId || customerId <= 0) {
        validationReport.isValid = false
        validationReport.errors.push('Invalid customer ID')
        return validationReport
      }

      // 2. VALIDATE ALL INVOICES BELONG TO CUSTOMER
      const invalidInvoices = invoicesData.filter(inv => {
        const invCustomerId = inv.customerId || inv.customerID
        return invCustomerId !== customerId &&
          parseInt(invCustomerId) !== parseInt(customerId)
      })
      if (invalidInvoices.length > 0) {
        validationReport.isValid = false
        validationReport.errors.push(`${invalidInvoices.length} invoice(s) do not belong to customer ${customerId}`)
        validationReport.discrepancies.push({
          type: 'INVOICE_MISMATCH',
          count: invalidInvoices.length,
          details: invalidInvoices.map(inv => ({ id: inv.id, invoiceNo: inv.invoiceNo, customerId: inv.customerId }))
        })
      }

      // 3. VALIDATE ALL PAYMENTS BELONG TO CUSTOMER
      const invalidPayments = paymentsData.filter(p => {
        const paymentCustomerId = p.customerId || p.customerID
        return paymentCustomerId !== customerId &&
          parseInt(paymentCustomerId) !== parseInt(customerId)
      })
      if (invalidPayments.length > 0) {
        validationReport.isValid = false
        validationReport.errors.push(`${invalidPayments.length} payment(s) do not belong to customer ${customerId}`)
        validationReport.discrepancies.push({
          type: 'PAYMENT_MISMATCH',
          count: invalidPayments.length,
          details: invalidPayments.map(p => ({ id: p.id, amount: p.amount, customerId: p.customerId }))
        })
      }

      // 4. RECONCILE BALANCE - Calculate from actual transactions
      if (customerData) {
        const calculatedTotalSales = invoicesData.reduce((sum, inv) => sum + (parseFloat(inv.grandTotal) || 0), 0)
        const calculatedTotalPayments = paymentsData.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0)
        const calculatedBalance = calculatedTotalSales - calculatedTotalPayments
        const storedBalance = parseFloat(customerData.balance) || 0

        // Allow small rounding differences (0.01)
        const balanceDifference = Math.abs(calculatedBalance - storedBalance)
        if (balanceDifference > 0.01) {
          validationReport.warnings.push(`Balance discrepancy detected: Calculated=${calculatedBalance.toFixed(2)}, Stored=${storedBalance.toFixed(2)}, Difference=${balanceDifference.toFixed(2)}`)
          validationReport.discrepancies.push({
            type: 'BALANCE_MISMATCH',
            calculated: calculatedBalance,
            stored: storedBalance,
            difference: balanceDifference
          })
        }
      }

      // 5. VALIDATE PAYMENT-INVOICE LINKAGE
      const paymentInvoiceMismatches = []
      paymentsData.forEach(payment => {
        if (payment.saleId || payment.invoiceId) {
          const linkedInvoiceId = payment.saleId || payment.invoiceId
          const linkedInvoice = invoicesData.find(inv => inv.id === linkedInvoiceId)
          if (linkedInvoice) {
            // Verify payment customer matches invoice customer
            const paymentCustomerId = payment.customerId || payment.customerID
            const invoiceCustomerId = linkedInvoice.customerId || linkedInvoice.customerID
            if (paymentCustomerId !== invoiceCustomerId &&
              parseInt(paymentCustomerId) !== parseInt(invoiceCustomerId)) {
              paymentInvoiceMismatches.push({
                paymentId: payment.id,
                invoiceId: linkedInvoiceId,
                paymentCustomerId,
                invoiceCustomerId
              })
            }
          }
        }
      })
      if (paymentInvoiceMismatches.length > 0) {
        validationReport.warnings.push(`${paymentInvoiceMismatches.length} payment-invoice linkage mismatch(es)`)
        validationReport.discrepancies.push({
          type: 'PAYMENT_INVOICE_LINKAGE_MISMATCH',
          count: paymentInvoiceMismatches.length,
          details: paymentInvoiceMismatches
        })
      }

      // 6. VALIDATE LEDGER ENTRIES CONSISTENCY
      if (ledgerData && ledgerData.length > 0) {
        const ledgerTotalDebit = ledgerData.reduce((sum, entry) => sum + (parseFloat(entry.debit) || 0), 0)
        const ledgerTotalCredit = ledgerData.reduce((sum, entry) => sum + (parseFloat(entry.credit) || 0), 0)
        const invoiceTotal = invoicesData.reduce((sum, inv) => sum + (parseFloat(inv.grandTotal) || 0), 0)
        const paymentTotal = paymentsData.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0)

        // Ledger debit should match invoice total (within rounding)
        const debitDifference = Math.abs(ledgerTotalDebit - invoiceTotal)
        if (debitDifference > 0.01) {
          validationReport.warnings.push(`Ledger debit mismatch: Ledger=${ledgerTotalDebit.toFixed(2)}, Invoices=${invoiceTotal.toFixed(2)}`)
        }

        // Ledger credit should match payment total (within rounding)
        const creditDifference = Math.abs(ledgerTotalCredit - paymentTotal)
        if (creditDifference > 0.01) {
          validationReport.warnings.push(`Ledger credit mismatch: Ledger=${ledgerTotalCredit.toFixed(2)}, Payments=${paymentTotal.toFixed(2)}`)
        }
      }

      console.log('Data validation completed:', validationReport)
      return validationReport
    } catch (error) {
      console.error('Error during data validation:', error)
      validationReport.isValid = false
      validationReport.errors.push(`Validation error: ${error.message}`)
      return validationReport
    }
  }

  /**
   * Recalculate and verify customer balance from real data
   * CRITICAL: Prevents duplicate calls for same customer
   */
  const recalculateCustomerBalance = async (customerId) => {
    // Prevent duplicate calls for same customer
    if (recalculateInProgress.current.has(customerId)) {
      console.log(`Balance recalculation already in progress for customer ${customerId}`)
      return { success: false, message: 'Recalculation already in progress' }
    }

    recalculateInProgress.current.add(customerId)

    try {
      const response = await customersAPI.recalculateBalance(customerId)
      if (response.success) {
        console.log(`Balance recalculated for customer ${customerId}`)
        return { success: true, message: 'Balance recalculated successfully' }
      } else {
        // Don't log errors repeatedly
        if (!response._logged) {
          console.error('Balance recalculation failed:', response.message)
          response._logged = true
        }
        return { success: false, message: response.message || 'Failed to recalculate balance' }
      }
    } catch (error) {
      // Don't log 429 errors repeatedly
      if (error?.response?.status !== 429 && !error?._logged) {
        console.error('Error recalculating balance:', error)
        error._logged = true
      }
      return { success: false, message: error.message || 'Error recalculating balance' }
    } finally {
      setTimeout(() => {
        recalculateInProgress.current.delete(customerId)
      }, 1000)
    }
  }

  /**
   * Verify payment data integrity
   */
  const verifyPaymentIntegrity = (payments, invoices) => {
    const issues = []

    payments.forEach(payment => {
      // Check payment amount is positive
      if (parseFloat(payment.amount) <= 0) {
        issues.push({ type: 'INVALID_AMOUNT', paymentId: payment.id, amount: payment.amount })
      }

      // Check payment date is valid
      if (!payment.paymentDate || isNaN(new Date(payment.paymentDate).getTime())) {
        issues.push({ type: 'INVALID_DATE', paymentId: payment.id })
      }

      // If payment is linked to invoice, verify invoice exists and amount doesn't exceed invoice total
      if (payment.saleId || payment.invoiceId) {
        const linkedInvoiceId = payment.saleId || payment.invoiceId
        const linkedInvoice = invoices.find(inv => inv.id === linkedInvoiceId)
        if (!linkedInvoice) {
          issues.push({ type: 'MISSING_INVOICE', paymentId: payment.id, invoiceId: linkedInvoiceId })
        } else {
          const invoiceOutstanding = parseFloat(linkedInvoice.grandTotal) - (parseFloat(linkedInvoice.paidAmount) || 0)
          if (parseFloat(payment.amount) > invoiceOutstanding + 0.01) { // Allow small rounding
            issues.push({
              type: 'PAYMENT_EXCEEDS_OUTSTANDING',
              paymentId: payment.id,
              paymentAmount: payment.amount,
              invoiceOutstanding: invoiceOutstanding
            })
          }
        }
      }
    })

    return {
      isValid: issues.length === 0,
      issues
    }
  }

  const ledgerRequest = useRequestControl({ timeoutMs: 60000 }) // each GET still times out at 15 s
  const loadCustomerData = async (customerId, options = {}) => {
    // Handle cash customer (customerId is null or special flag)
    const isCashCustomer = !customerId || customerId === 'cash' || customerId === 0
    const normalizedId = normalizeLedgerCustomerId(isCashCustomer ? 'cash' : customerId)

    // RISK-2 FIX: Block load when payment is in progress — prevents race where older load overwrites newer balance
    if (!isCashCustomer && paymentLoadingRef.current) {
      return
    }

    if (!isCashCustomer && (!customerId || customerId <= 0)) {
      console.error('Invalid customer ID:', customerId)
      return
    }

    // New load always wins: bump seq so older in-flight responses are discarded
    const seq = ++ledgerLoadSeqRef.current
    const loadKey = String(normalizedId)
    ledgerLoadInProgressRef.current = loadKey
    // A new load invalidates any previously loaded full row set; the matching tab reloads it.
    fullDataLoadedForRef.current = null

    // P-01: 3 s / 15 s notice and Cancel; a Cancel or timeout aborts the in-flight calls and makes this load stale.
    const ticket = ledgerRequest.start()
    const isStale = () =>
      seq !== ledgerLoadSeqRef.current || selectedCustomerIdRef.current !== normalizedId || ticket.signal.aborted

    if (isCashCustomer) {
      // Load cash customer ledger, invoices, and payments
      try {
        setLoading(true)
        setLoadedForCustomerId(null)
        setCustomerLedger([])
        setCustomerInvoices([])
        setCustomerPayments([])
        setOutstandingInvoices([])
        setCustomerSummary(null)

        // First, recalculate cash customer invoice statuses to fix any stale data
        try {
          await customersAPI.recalculateBalance('cash')
        } catch (recalcError) {
          // Silently ignore - this is just a fix-up operation
          console.log('Cash customer recalculate skipped:', recalcError?.message)
        }

        if (isStale()) return

        // Load ledger, sales, and payments in parallel
        const [ledgerRes, salesRes, paymentsRes] = await Promise.all([
          customersAPI.getCashCustomerLedger({ signal: ticket.signal }),
          salesAPI.getSales({ page: 1, pageSize: 1000 }, { signal: ticket.signal }),
          paymentsAPI.getPayments({ page: 1, pageSize: 1000, customerId: 0 }, { signal: ticket.signal })
        ])

        if (isStale()) return

        if (ledgerRes.success && ledgerRes.data) {
          const ledgerData = (Array.isArray(ledgerRes.data) ? ledgerRes.data : []).map(entry => ({
            ...entry,
            debit: Number(entry.debit) || 0,
            credit: Number(entry.credit) || 0,
            balance: Number(entry.balance) || 0
          }))
          setCustomerLedger(ledgerData)
        }

        // Load cash customer sales (where customerId is null)
        if (salesRes.success && salesRes.data) {
          const allSales = salesRes.data.items || []
          const cashSales = allSales.filter(sale => !sale.customerId)
          setCustomerInvoices(cashSales)

          // Calculate outstanding invoices for cash customer
          const outstanding = cashSales.filter(sale => {
            const paid = sale.paidAmount || 0
            const total = sale.grandTotal || 0
            return paid < total
          })
          setOutstandingInvoices(outstanding)
        }

        // CRITICAL: Load cash customer payments (where customerId is null)
        if (paymentsRes.success && paymentsRes.data) {
          const allPayments = paymentsRes.data.items || []
          // Filter for cash customer payments (customerId is null or missing)
          const cashPayments = allPayments.filter(payment => {
            const paymentCustomerId = payment.customerId || payment.customerID
            return !paymentCustomerId || paymentCustomerId === null || paymentCustomerId === 0
          }).filter(p => {
            // Also filter by date range
            if (!dateRange.from && !dateRange.to) return true
            const paymentDate = new Date(p.paymentDate)
            if (dateRange.from) {
              const fromDate = new Date(dateRange.from)
              if (paymentDate < fromDate) return false
            }
            if (dateRange.to) {
              const toDate = new Date(dateRange.to)
              toDate.setHours(23, 59, 59, 999)
              if (paymentDate > toDate) return false
            }
            return true
          })
          setCustomerPayments(cashPayments)
        }

        setCustomerSummary({
          totalDebit: ledgerRes.data?.reduce((sum, e) => sum + (e.debit || 0), 0) || 0,
          totalCredit: ledgerRes.data?.reduce((sum, e) => sum + (e.credit || 0), 0) || 0,
          balance: 0 // Cash customers always have 0 balance
        })
        setLoadedForCustomerId('cash')
      } catch (error) {
        if (!isStale() && ticket.classify(error) === 'error') {
          console.error('Failed to load cash customer data:', error)
          if (!error?._handledByInterceptor) toast.error('Failed to load cash customer ledger')
        }
      } finally {
        if (seq === ledgerLoadSeqRef.current) {
          ledgerLoadInProgressRef.current = null
          setLoading(false)
        }
        ticket.finish()
      }
      return
    }

    try {
      setLoading(true)
      setLoadedForCustomerId(null)

      // Reports only needs totals. Do not download the full ledger/legacy rows for that tab.
      if (activeTabRef.current === 'reports' && !options.forceFull) {
        const [summaryRes, outstandingRes, customerRes] = await Promise.all([
          customersAPI.getCustomerLedgerSummary(customerId, {
            fromDate: dateRange.from,
            toDate: dateRange.to
          }, { signal: ticket.signal }),
          customersAPI.getOutstandingInvoices(customerId, { signal: ticket.signal }),
          customersAPI.getCustomer(customerId, { signal: ticket.signal })
        ])

        if (isStale()) return

        if (summaryRes?.success && summaryRes.data) {
          setOutstandingInvoices([])
          setCustomerSummary(null)
          let canonicalOutstanding = null
          if (outstandingRes.success && outstandingRes.data) {
            const validOutstanding = (Array.isArray(outstandingRes.data) ? outstandingRes.data : [])
              .filter(inv => inv.customerId === customerId || inv.customerId === parseInt(customerId))
            setOutstandingInvoices(validOutstanding)
            canonicalOutstanding = canonicalOutstandingBalance(validOutstanding)
          }
          if (customerRes.success && customerRes.data) {
            const customer = customerRes.data
            const summary = summaryRes.data
            const customerBalance = canonicalOutstanding ?? (Number(customer.balance) || 0)
            setCustomerSummary({
              totalSales: Number(summary.totalSales) || 0,
              totalPayments: Number(summary.totalPayments) || 0,
              outstanding: Number(summary.outstanding) || 0,
              customerBalance,
              customer
            })
            setSelectedCustomer(prev =>
              prev && normalizeLedgerCustomerId(prev.id) === normalizedId
                ? { ...prev, balance: customerBalance }
                : prev
            )
          }
          setLoadedForCustomerId(normalizedId)
          return
        }
        // A failed summary must not show zeros; fall through to the full loader below.
      }

      // Clear data first to prevent showing stale data
      setCustomerLedger([])
      setCustomerInvoices([])
      setCustomerPayments([])
      setOutstandingInvoices([])
      setCustomerSummary(null)

      // Load all data in parallel
      // CRITICAL: Use Reports API which properly filters by customerId on backend
      // This ensures ALL customer invoices are retrieved, not just first 1000 from entire database
      // CRITICAL: Do NOT pass branchId/routeId/staffId - always fetch full ledger.
      // Passing them filters out sales with different/null branch - causes "No transactions found"
      // when customer has data under multiple branches or legacy null BranchId.
      // Tenant 20 (FrozenHub 1) Starplus continuity: load legacy invoices and payments
      const isTenant20 = Number(user?.tenantId) === 20 || !user?.tenantId || (typeof window !== 'undefined' && window.location.hostname.includes('frozenhub') && !window.location.hostname.includes('frozenhub2'))
      // One explicit window for the report and the legacy list (see utils/customerBillRows.js).
      const billWindow = billingDateWindow(dateRange)
      const legacyInvoicesPromise = isTenant20
        ? legacyAPI.getInvoices({
            customerId,
            pageSize: 1000,
            fromDate: billWindow.fromDate,
            toDate: billWindow.toDate
          }).catch(err => {
            console.warn('Could not fetch legacy invoices for customer ledger:', err)
            return null
          })
        : Promise.resolve(null)

      const legacyPaymentsPromise = isTenant20
        ? legacyAPI.getPayments({
            customerId,
            pageSize: 1000,
            fromDate: billWindow.fromDate,
            toDate: billWindow.toDate
          }).catch(err => {
            console.warn('Could not fetch legacy payments for customer ledger:', err)
            return null
          })
        : Promise.resolve(null)

      const [ledgerRes, invoicesRes, outstandingRes, customerRes, legacyInvoicesRes, legacyPaymentsRes] = await Promise.all([
        customersAPI.getCustomerLedger(customerId, {
          fromDate: dateRange.from,
          toDate: dateRange.to
          // branchId, routeId, staffId intentionally omitted - full ledger
        }, { signal: ticket.signal }),
        // includeLegacy=false: historical invoices come only from the legacy list below (no second copy).
        reportsAPI.getSalesReport({
          page: 1,
          pageSize: 1000,
          customerId,
          fromDate: billWindow.fromDate,
          toDate: billWindow.toDate,
          includeLegacy: false
        }, { signal: ticket.signal }),
        customersAPI.getOutstandingInvoices(customerId, { signal: ticket.signal }),
        customersAPI.getCustomer(customerId, { signal: ticket.signal }),
        legacyInvoicesPromise,
        legacyPaymentsPromise
      ])

      if (isStale()) return

      let ledgerData = []
      let invoicesData = []
      let outstandingData = []

      if (ledgerRes.success && ledgerRes.data) {
        ledgerData = Array.isArray(ledgerRes.data) ? ledgerRes.data : []
        // Normalize numeric fields to prevent NaN - backend may return null/undefined
        const validLedgerData = ledgerData.map(entry => ({
          ...entry,
          debit: Number(entry.debit) || 0,
          credit: Number(entry.credit) || 0,
          balance: Number(entry.balance) || 0
        }))
        setCustomerLedger(validLedgerData)
      }

      const sales = (invoicesRes.success && invoicesRes.data?.items) ? invoicesRes.data.items : []
      const validSales = sales.filter(sale => sale.customerId === customerId || sale.customerId === parseInt(customerId))

      const legacyInvoices = (legacyInvoicesRes?.success && legacyInvoicesRes.data?.items)
        ? legacyInvoicesRes.data.items.map(inv => ({
            id: inv.id,
            legacyInvoiceId: inv.id,
            sourceInvoiceId: inv.sourceInvoiceId,
            invoiceNo: inv.legacyInvoiceNumber,
            invoiceDate: inv.invoiceDate,
            date: inv.invoiceDate,
            dueDate: inv.dueDate,
            customerId: customerId,
            customerName: inv.customerName,
            subtotal: Number(inv.subtotal) || 0,
            taxAmount: Number(inv.vatTotal) || 0,
            vatTotal: Number(inv.vatTotal) || 0,
            discount: Number(inv.discount) || 0,
            grandTotal: Number(inv.grandTotal) || 0,
            total: Number(inv.grandTotal) || 0,
            paidAmount: Number(inv.paidAmount) || 0,
            outstandingCalculated: Number(inv.outstandingCalculated) || 0,
            paymentStatus: Number(inv.outstandingCalculated) <= 0.005 ? 'Paid' : (Number(inv.paidAmount) > 0 ? 'Partial' : 'Pending'),
            paymentMethod: 'Legacy',
            itemCount: inv.itemCount,
            notes: inv.notes,
            isLegacy: true,
            sourceCompany: inv.legacyIssuer || 'Previous company'
          }))
        : []

      const { rows: mergedBillRows, duplicatesDropped, historicalRowsInOperatingSource } = mergeCustomerBillRows(validSales, legacyInvoices)
      if (duplicatesDropped > 0 || historicalRowsInOperatingSource > 0) {
        console.warn('Customer ledger: repeated invoice records were collapsed to one row each', { duplicatesDropped, historicalRowsInOperatingSource })
      }
      const combinedInvoices = [...mergedBillRows].sort((a, b) => {
        const dA = new Date(a.invoiceDate || a.date || 0).getTime()
        const dB = new Date(b.invoiceDate || b.date || 0).getTime()
        if (dB !== dA) return dB - dA
        return (b.id ?? 0) - (a.id ?? 0)
      })
      invoicesData = combinedInvoices
      setCustomerInvoices(invoicesData)

      // Canonical all-history outstanding (current + historical). Feeds the header balance.
      let canonicalOutstanding = null
      if (outstandingRes.success && outstandingRes.data) {
        outstandingData = Array.isArray(outstandingRes.data) ? outstandingRes.data : []
        // Validate outstanding invoices belong to this customer
        const validOutstanding = outstandingData.filter(inv => {
          return inv.customerId === customerId || inv.customerId === parseInt(customerId)
        })
        setOutstandingInvoices(validOutstanding)
        canonicalOutstanding = canonicalOutstandingBalance(validOutstanding)
      }

      if (customerRes.success && customerRes.data) {
        const customer = customerRes.data
        // Calculate summary using FRESH data filtered by date range (matching what's shown in tabs)
        // Filter ledger data by date range for accurate calculations
        const filteredLedgerData = ledgerData.filter(entry => {
          if (!dateRange.from && !dateRange.to) return true
          const entryDate = new Date(entry.date)
          if (dateRange.from) {
            const fromDate = new Date(dateRange.from)
            if (entryDate < fromDate) return false
          }
          if (dateRange.to) {
            const toDate = new Date(dateRange.to)
            toDate.setHours(23, 59, 59, 999)
            if (entryDate > toDate) return false
          }
          return true
        })

        // Calculate totals from filtered ledger data (matching LedgerStatementTab logic)
        // IMPORTANT: Only count invoice/sale debits as Total Sales, exclude refunds/other debits
        const totalSales = filteredLedgerData
          .filter(entry => entry.type === 'Invoice' || entry.type === 'Sale')
          .reduce((sum, entry) => sum + (Number(entry.debit) || 0), 0)
        const totalPayments = filteredLedgerData
          .filter(entry => entry.type === 'Payment')
          .reduce((sum, entry) => sum + (Number(entry.credit) || 0), 0)

        // Outstanding is the difference between sales and payments in the date range
        let outstanding = Number(totalSales) - Number(totalPayments)
        if (isNaN(outstanding)) outstanding = 0

        // Also store the customer's overall balance for reference
        // Header balance: canonical outstanding when available. The cached Customers.Balance excludes historical
        // pending invoices (customer 139 showed 1,475 instead of 5,880).
        let customerBalance = canonicalOutstanding ?? (Number(customer.balance) || 0)
        if (isNaN(customerBalance)) customerBalance = 0

        setCustomerSummary({
          totalSales,
          totalPayments,
          outstanding,
          customerBalance, // Store overall balance separately
          customer
        })
        // RISK-2: Update selectedCustomer with fresh balance so UI shows correct value
        setSelectedCustomer(prev =>
          prev && normalizeLedgerCustomerId(prev.id) === normalizedId
            ? { ...prev, balance: customerBalance }
            : prev
        )
      }

      // Load payments separately
      const paymentsRes = await paymentsAPI.getPayments({ page: 1, pageSize: 1000, customerId }, { signal: ticket.signal })

      if (isStale()) return

      const allPayments = (paymentsRes.success && paymentsRes.data?.items) ? paymentsRes.data.items : []
      const customerPayments = allPayments
        .filter(p => {
          const paymentCustomerId = p.customerId || p.customerID
          return paymentCustomerId === customerId ||
            paymentCustomerId === parseInt(customerId) ||
            parseInt(paymentCustomerId) === parseInt(customerId)
        })
        .filter(p => {
          if (!dateRange.from && !dateRange.to) return true
          const paymentDate = new Date(p.paymentDate)
          if (dateRange.from) {
            const fromDate = new Date(dateRange.from)
            if (paymentDate < fromDate) return false
          }
          if (dateRange.to) {
            const toDate = new Date(dateRange.to)
            toDate.setHours(23, 59, 59, 999)
            if (paymentDate > toDate) return false
          }
          return true
        })

      const legacyPayments = (legacyPaymentsRes?.success && legacyPaymentsRes.data?.items)
        ? legacyPaymentsRes.data.items.map(p => ({
            id: p.id,
            legacyPaymentId: p.id,
            sourcePaymentId: p.sourcePaymentId,
            paymentNumber: p.reference || `LP-${p.sourcePaymentId}`,
            reference: p.reference || p.legacyInvoiceNumber || `LP-${p.sourcePaymentId}`,
            invoiceNo: p.legacyInvoiceNumber,
            paymentDate: p.paymentDate,
            date: p.paymentDate,
            amount: Number(p.amount) || 0,
            mode: p.mode || 'Cash',
            paymentMethod: p.mode || 'Cash',
            status: p.status || 'Cleared',
            customerId: customerId,
            customerName: p.customerName,
            isLegacy: true
          }))
        : []

      const combinedPayments = [...customerPayments, ...legacyPayments].sort((a, b) => {
        const dA = new Date(a.paymentDate || a.date || 0).getTime()
        const dB = new Date(b.paymentDate || b.date || 0).getTime()
        if (dB !== dA) return dB - dA
        return (b.id ?? 0) - (a.id ?? 0)
      })
      setCustomerPayments(combinedPayments)

        // SILENT VALIDATION: Only log errors, don't show toast floods
        // Only validate and show errors during manual reconciliation or critical operations
        const validationReport = await validateAndReconcileCustomerData(
          customerId,
          ledgerData,
          invoicesData,
          customerPayments,
          customerRes.success ? customerRes.data : null
        )

        if (isStale()) return

        // ONLY log validation errors to console - don't show toasts on every load
        if (!validationReport.isValid && validationReport.errors.length > 0) {
          console.error('DATA VALIDATION ERRORS:', validationReport.errors)
          // Don't show toast - this floods the UI on every refresh
          // Only auto-fix if it's a critical error (not just warnings)
        } else if (validationReport.warnings.length > 0) {
          console.warn('Data validation warnings:', validationReport.warnings)
          // Don't show toast or auto-recalculate - this causes refresh loops
        }

        // SILENT PAYMENT INTEGRITY CHECK - only log, don't show toast
        const paymentIntegrity = verifyPaymentIntegrity(customerPayments, invoicesData)
        if (!paymentIntegrity.isValid) {
          console.warn('Payment integrity issues:', paymentIntegrity.issues)
          // Don't show toast - this message is confusing and floods on every load
          // User can manually reconcile if needed using the Reconcile button
        }

      if (!isStale()) {
        fullDataLoadedForRef.current = normalizedId
        setLoadedForCustomerId(normalizedId)
      }
    } catch (error) {
      ticket.classify(error) // marks a read timeout so the notice shows
      if (isStale()) return
      if (ticket.classify(error) !== 'error') return

      // CRITICAL: Prevent error flooding - only show error once
      if (!error._logged) {
        console.error('Failed to load customer data:', error)
        error._logged = true

        // Only show error if it's not a 429 (rate limit) or throttled request, and not already shown by interceptor
        if (error?.response?.status !== 429 && !error?.isThrottled && !error?.isRateLimited && !error?._handledByInterceptor) {
          toast.error('Failed to load customer data')
        }
      }

      // CRITICAL: Don't auto-retry on 429 errors - this causes infinite loops
      if (error?.response?.status === 429 || error?.isThrottled || error?.isRateLimited) {
        // Rate limited - don't retry automatically
        return
      }

      // CRITICAL: Prevent infinite retry loops - only retry once per error
      // Only attempt recovery for 500 errors, and only once
      if (error?.response?.status === 500 && !error._retryAttempted && !error._recoveryAttempted) {
        error._retryAttempted = true
        error._recoveryAttempted = true
        try {
          await recalculateCustomerBalance(customerId)
          // Retry after delay, but only once and only if still same customer
          setTimeout(() => {
            if (selectedCustomerIdRef.current === normalizedId) {
              loadCustomerData(customerId)
            }
          }, 5000) // 5 second delay before retry (increased to prevent flooding)
        } catch (recoveryError) {
          // Don't log recovery errors to prevent flooding
          if (!recoveryError._logged) {
            console.error('Recovery failed:', recoveryError)
            recoveryError._logged = true
          }
        }
      }
    } finally {
      if (seq === ledgerLoadSeqRef.current) {
        ledgerLoadInProgressRef.current = null
        setLoading(false)
      }
      ticket.finish()
    }
  }

  const handleSelectCustomer = (customer) => {
    persistLedgerScroll()
    // Invalidate in-flight loads and clear UI before switching
    preserveUrlCustomerIdRef.current = false
    ledgerLoadSeqRef.current += 1
    ledgerLoadInProgressRef.current = null
    const normalizedId = normalizeLedgerCustomerId(customer?.id)
    selectedCustomerIdRef.current = normalizedId
    setCustomerLedger([])
    setCustomerInvoices([])
    setCustomerPayments([])
    setOutstandingInvoices([])
    setCustomerSummary(null)
    setLoadedForCustomerId(null)
    setSelectedCustomer(customer)
    setSearchTerm('')
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (normalizedId && normalizedId !== 'cash') {
        next.set('customerId', String(normalizedId))
      } else {
        next.delete('customerId')
      }
      next.delete('recordPayment')
      return next
    }, { replace: true })
  }

  const findCustomersByName = async (name) => {
    const res = await customersAPI.getCustomers({ search: name, pageSize: 50 })
    const list = res?.data?.items ?? res?.items ?? []
    const wanted = (name || '').trim().toLowerCase()
    return list.filter(c => (c.name || '').trim().toLowerCase() === wanted)
  }

  const doCreateCustomer = async (customerData) => {
    customerLoadingRef.current = true
    setCustomerLoading(true)
    let idsBefore = null
    try { idsBefore = new Set((await findCustomersByName(customerData.name)).map(c => c.id)) } catch (_) { /* reconcile is best effort */ }
    const finishSaved = async (saved) => {
      toast.success('Customer added successfully!', { id: 'customer-add', duration: 4000 })
      setShowAddCustomerModal(false)
      setDuplicateCheckModal({ isOpen: false, message: '', customerData: null })
      resetCustomerForm()
      await fetchCustomers()
      if (saved) handleSelectCustomer(saved)
      window.dispatchEvent(new CustomEvent('customerCreated', { detail: saved }))
      window.dispatchEvent(new CustomEvent('dataUpdated'))
    }
    try {
      const response = await customersAPI.createCustomer(customerData)
      if (response?.success !== false && response?.data?.id) {
        await finishSaved(response.data)
      } else {
        const created = idsBefore
          ? (await findCustomersByName(customerData.name).catch(() => [])).find(c => !idsBefore.has(c.id))
          : null
        if (created) await finishSaved(created)
        else toast.error(response?.message || 'Customer was not saved. Please check the details and try again.', { id: 'customer-add-error' })
      }
    } catch (error) {
      // The server may have saved the customer even though the answer was lost or failed (timeout, gateway error).
      if (idsBefore && saveOutcomeIsUncertain(error)) {
        try {
          const created = (await findCustomersByName(customerData.name)).find(c => !idsBefore.has(c.id))
          if (created) {
            await finishSaved(created)
            return
          }
        } catch (_) { /* fall through to the error message */ }
      }
      const reason = readApiErrorReason(error, saveOutcomeIsUncertain(error)
        ? uncertainSaveMessage('customer')
        : 'Customer was not saved. Please check the details and try again.')
      toast.error(reason, { id: 'customer-add-error' })
    } finally {
      customerLoadingRef.current = false
      setCustomerLoading(false)
    }
  }

  const handleAddCustomer = async (data) => {
    // Prevent multiple submissions using ref (synchronous check)
    if (customerLoadingRef.current || customerLoading) {
      console.log('Customer creation already in progress, ignoring duplicate submission')
      toast.error('Please wait, customer creation in progress...')
      return
    }

    if (!data || !data.name) {
      console.error('Customer data validation failed:', data)
      toast.error('Customer name is required')
      return
    }

    // Set loading state IMMEDIATELY (both ref and state)
    customerLoadingRef.current = true
    setCustomerLoading(true)

    try {
      // Ensure creditLimit is a number
      const customerData = {
        name: data.name?.trim() || '',
        phone: data.phone?.trim() || null,
        email: data.email?.trim() || null,
        trn: data.trn?.trim() || null,
        address: data.address?.trim() || null,
        location: data.location?.trim() || null,
        creditLimit: data.creditLimit ? parseFloat(data.creditLimit) : 0,
        paymentTerms: data.paymentTerms?.trim() || null,
        branchId: data.branchId ? parseInt(data.branchId, 10) : null,
        routeId: data.routeId ? parseInt(data.routeId, 10) : null
      }

      // Validate required field
      if (!customerData.name) {
        toast.error('Customer name is required')
        customerLoadingRef.current = false
        setCustomerLoading(false) // Reset loading state on validation error
        return
      }

      // Duplicate check: warn if another customer has same phone or email
      if (customerData.phone || customerData.email) {
        try {
          // The server caps a page at 100 customers, so walk every page or a duplicate beyond the first 100 is missed.
          const { items: list } = await loadAllCustomerPages(customersAPI.getCustomers)
          const phoneMatch = customerData.phone && list.find(c => (c.phone || '').replace(/\s/g, '') === (customerData.phone || '').replace(/\s/g, ''))
          if (phoneMatch) {
            // The server rejects a duplicate phone for the tenant, so do not offer "Add anyway".
            customerLoadingRef.current = false
            setCustomerLoading(false)
            toast.error(`Customer "${phoneMatch.name}" already uses this phone number. Use a different number or open that customer.`, { id: 'customer-add-error' })
            return
          }
          const emailMatch = customerData.email && list.find(c => (c.email || '').toLowerCase().trim() === (customerData.email || '').toLowerCase().trim())
          if (phoneMatch || emailMatch) {
            const msg = phoneMatch && emailMatch
              ? `Another customer (${phoneMatch.name}) has this phone and email. Add anyway?`
              : phoneMatch
                ? `Another customer (${phoneMatch.name}) has this phone number. Add anyway?`
                : `Another customer (${emailMatch.name}) has this email. Add anyway?`
            customerLoadingRef.current = false
            setCustomerLoading(false)
            setDuplicateCheckModal({ isOpen: true, message: msg, customerData })
            return
          }
        } catch (_) { /* Ignore duplicate check errors */ }
      }

      await doCreateCustomer(customerData)
    } catch (error) {
      console.error('Failed to create customer - Full error:', error)
      console.error('Error response:', error?.response)
      const errorMessage = error?.response?.data?.message ||
        (Array.isArray(error?.response?.data?.errors) ? error.response.data.errors.join(', ') : '') ||
        'Failed to create customer'
      if (!error?._handledByInterceptor) toast.error(errorMessage)
    } finally {
      // Reset loading state (both ref and state)
      customerLoadingRef.current = false
      setCustomerLoading(false)
    }
  }

  const handleEditCustomer = async (data) => {
    if (!editingCustomer || !editingCustomer.id) {
      toast.error('No customer selected for editing')
      return
    }

    customerLoadingRef.current = true
    setCustomerLoading(true)

    try {
      const customerData = {
        name: data.name?.trim() || '',
        phone: data.phone?.trim() || null,
        email: data.email?.trim() || null,
        trn: data.trn?.trim() || null,
        address: data.address?.trim() || null,
        location: data.location?.trim() || null,
        creditLimit: data.creditLimit ? parseFloat(data.creditLimit) : 0,
        paymentTerms: data.paymentTerms?.trim() || null,
        branchId: data.branchId ? parseInt(data.branchId, 10) : null,
        routeId: data.routeId ? parseInt(data.routeId, 10) : null
      }

      if (!customerData.name) {
        toast.error('Customer name is required')
        customerLoadingRef.current = false
        setCustomerLoading(false)
        return
      }

      const response = await customersAPI.updateCustomer(editingCustomer.id, customerData)

      if (response?.success) {
        toast.success('Customer updated successfully!', { id: 'customer-update', duration: 4000 })
        setShowEditCustomerModal(false)
        setEditingCustomer(null)
        resetCustomerForm()

        // Refresh data
        await Promise.all([
          fetchCustomers(),
          loadCustomerData(editingCustomer.id)
        ])

        // Update selected customer with new data
        if (response?.data) {
          setSelectedCustomer(response.data)
        }

        window.dispatchEvent(new CustomEvent('customerUpdated', { detail: response.data }))
        window.dispatchEvent(new CustomEvent('dataUpdated'))
      } else {
        toast.error(response?.message || 'Failed to update customer', { id: 'customer-update-error' })
      }
    } catch (error) {
      console.error('Failed to update customer:', error)
      const errorMessage = error?.response?.data?.message || 'Failed to update customer'
      if (!error?._handledByInterceptor) toast.error(errorMessage)
    } finally {
      customerLoadingRef.current = false
      setCustomerLoading(false)
    }
  }

  /**
   * Manual reconciliation function - user can trigger to verify and fix data
   */
  const handleManualReconciliation = async () => {
    if (!selectedCustomer) {
      toast.error('Please select a customer first')
      return
    }

    const customerId = selectedCustomer.id
    toast.loading('Validating and reconciling data...', { id: 'reconciliation' })

    try {
      // First recalculate balance from backend
      const recalcResult = await recalculateCustomerBalance(customerId)

      if (recalcResult.success) {
        // Reload all data
        await loadCustomerData(customerId)
        toast.success('Data reconciled successfully!', { id: 'reconciliation' })
      } else {
        toast.error(`Reconciliation failed: ${recalcResult.message}`, { id: 'reconciliation' })
      }
    } catch (error) {
      console.error('Reconciliation error:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to reconcile data', { id: 'reconciliation' })
    }
  }

  const openReceiptPreviewForPaymentId = useCallback((paymentId) => {
    const id = Number(paymentId)
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Invalid payment for receipt.')
      return
    }
    const fromPayments = customerPayments.find((p) => Number(p.id) === id)
    if (fromPayments?.isLegacy) {
      setReceiptPreviewSource('legacy')
      setReceiptPreviewPaymentIds([id])
      setShowReceiptPreviewModal(true)
      return
    }
    const ledgerEntry = customerLedger.find(
      (e) => e.type === 'Payment' && Number(e.paymentId ?? e.PaymentId) === id
    )
    const payment = fromPayments || (ledgerEntry ? paymentFromCustomerLedgerEntry(ledgerEntry) : null)
    if (payment && !canReceivePaymentReceipt(payment)) {
      toast.error(receiptIneligibilityReason(payment))
      return
    }
    setReceiptPreviewSource('payment')
    setReceiptPreviewPaymentIds([id])
    setShowReceiptPreviewModal(true)
  }, [customerPayments, customerLedger])

  const openLegacyReceiptPreview = useCallback((legacyPaymentId) => {
    const id = Number(legacyPaymentId)
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Invalid Starplus payment for receipt.')
      return
    }
    const row = customerPayments.find((p) => p.isLegacy && Number(p.id) === id)
    if (row && !canReceiveLegacyReceipt(row)) {
      toast.error(receiptIneligibilityReason(row))
      return
    }
    setReceiptPreviewSource('legacy')
    setReceiptPreviewPaymentIds([id])
    setShowReceiptPreviewModal(true)
  }, [customerPayments])

  const onPaymentReceiptOffer = useCallback((payment) => {
    offerReceiptPreviewAfterPayment(payment, openReceiptPreviewForPaymentId)
  }, [openReceiptPreviewForPaymentId])

  const handlePaymentSubmit = async (data) => {
    if (paymentLoadingRef.current || paymentLoading) return
    if (!selectedCustomer) { toast.error('Please select a customer first'); return }
    try {
      const previous = paymentJournal.read(paymentScope)
      if (previous) {
        if (previous.form === ledgerPaymentForm(data, payAllOutstandingMode)) {
          await executePaymentApi({ savedIntent: previous })
          return
        }
        // A different payment: settle the pending one with the server first instead of refusing the new one.
        const settled = await settlePendingPayment(paymentJournal, paymentScope, reconcileSavedPayment)
        if (settled.state === 'unknown') {
          toast.error('The previous payment for this customer could not be confirmed yet. Check your connection and try again.')
          return
        }
        setUnconfirmedPayment(null)
        if (settled.state === 'saved') {
          toast(`Previous payment of ${formatCurrency(settled.pending.request.amount)} was already saved.`, { id: 'payment-previous-saved', duration: 4000 })
        }
      }
    } catch (error) { toast.error(error.message); return }

    const amount = Number(data.amount)
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
      toast.error('Enter a payment amount greater than 0 and no more than 10,000,000.')
      return
    }
    const isCashCustomer = normalizeLedgerCustomerId(selectedCustomer.id) === 'cash'
    const isAllocate = payAllOutstandingMode
    const saleId = data.saleId ? parseInt(data.saleId, 10) : null
    const mode = (data.method || data.mode || 'CASH').toUpperCase()
    let request = {
      customerId: isCashCustomer ? null : parseInt(selectedCustomer.id, 10),
      saleId, amount, mode, reference: data.ref || data.reference || null,
      paymentDate: data.paymentDate || new Date().toISOString(),
    }
    if (isAllocate) {
      const allocations = outstandingInvoices.filter(inv => Number(inv.balanceAmount) > 0)
        .map(inv => ({ invoiceId: inv.id, amount: Number(inv.balanceAmount) }))
      const total = roundMoney(allocations.reduce((sum, allocation) => sum + allocation.amount, 0))
      if (!allocations.length || Math.abs(total - amount) > 0.01) {
        toast.error('Outstanding amounts may have changed. Please refresh and try again.')
        return
      }
      request = { ...request, amount: total, allocations }
      delete request.saleId
    } else if (settlementAdjustmentsEnabled && saleId && mode === 'CASH' && data.applySettlementAdjustment) {
      const invoice = outstandingInvoices.find(inv => inv.id === saleId) || customerInvoices.find(inv => inv.id === saleId)
      const balance = invoice ? Number(invoice.balanceAmount ?? computeOutstanding(invoice.grandTotal || invoice.total, invoice.paidAmount)) : 0
      const shortfall = computeInvoiceSettlementShortfall(balance, amount)
      const reason = (data.settlementAdjustmentReason || '').trim()
      if (shortfall <= 0 || reason.length < 3) {
        toast.error(shortfall <= 0 ? 'Settlement adjustment is not applicable for this cash amount' : 'Enter an adjustment reason (at least 3 characters)')
        return
      }
      request.settlementAdjustmentAmount = shortfall
      request.settlementAdjustmentReason = reason
    }
    const draft = { kind: isAllocate ? 'allocate' : 'create', request, form: ledgerPaymentForm(data, isAllocate) }
    const scope = paymentScope
    paymentLoadingRef.current = true
    setPaymentLoading(true)
    try {
      if (!isCashCustomer) {
        try {
          const check = await paymentsAPI.checkDuplicatePayment(request.customerId, request.amount, request.paymentDate.split('T')[0])
          if (scope !== paymentScopeRef.current) return
          if (check?.data?.hasDuplicate || check?.hasDuplicate) {
            pendingPaymentRef.current = { scope, draft }
            setDuplicatePaymentModal({ isOpen: true, amount: request.amount, earlier: describeSameDayPayment(customerPayments, { amount: request.amount, date: request.paymentDate }) })
            return
          }
        } catch (error) { console.warn('Duplicate check failed:', error.message) }
      }
      if (scope === paymentScopeRef.current) await executePaymentApi({ scope, draft })
    } finally {
      paymentLoadingRef.current = false
      setPaymentLoading(false)
    }
  }

  // Asks the server whether a payment with this key was saved. Several lookups, spaced out, so a save still in flight is seen.
  const reconcileSavedPayment = async (idempotencyKey) => {
    const lookups = []
    for (const delay of PAYMENT_RECONCILE_DELAYS_MS) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay))
      try {
        const res = await paymentsAPI.findPaymentByIdempotencyKey(idempotencyKey)
        if (res?.success && res.data) { lookups.push({ state: 'saved', response: res.data }); break }
        lookups.push(res?.success ? { state: 'not_saved' } : { state: 'unknown' })
      } catch {
        lookups.push({ state: 'unknown' })
      }
    }
    return summarizeReconcileLookups(lookups)
  }

  // A lost response is not a failed payment. If the server saved it, it is confirmed (never re-sent). If the server never
  // stored it, it is released. Otherwise the original error is kept and the request stays uncertain.
  const settleUnknownPaymentOutcome = async ({ idempotencyKey, scope, sendError }) => {
    const outcome = await reconcileSavedPayment(idempotencyKey)
    if (outcome.state === 'saved') return { success: true, data: outcome.response }
    if (outcome.state === 'not_saved') {
      paymentJournal.complete(scope, idempotencyKey)
      if (scope === paymentScopeRef.current) setUnconfirmedPayment(null)
      const notSaved = new Error('This payment was not recorded. Nothing was saved, so you can enter it again.')
      notSaved.notSaved = true
      throw notSaved
    }
    throw sendError
  }

  // The payment is already committed. Apply the server's invoice/customer snapshot to local
  // state first so the badge and header balance change at once; the refetch is only a reconcile.
  const applyConfirmedPaymentOptimistically = useCallback((response) => {
    const updates = updatedInvoicesFromPaymentResponse(response)
    if (updates.length > 0) {
      setCustomerInvoices(prev => patchInvoicesAfterPayment(prev, updates))
      setOutstandingInvoices(prev => patchInvoicesAfterPayment(prev, updates)
        .filter(inv => (Number(inv.balanceAmount ?? inv.outstandingAmount) || 0) > 0.005))
    }
    const customer = paymentCustomerFromResponse(response)
    const isCurrentCustomer = !customer || !selectedCustomer?.id ||
      String(customer.id) === String(selectedCustomer.id)
    if (customer && isCurrentCustomer && Number.isFinite(Number(customer.balance))) {
      const balance = Number(customer.balance)
      setSelectedCustomer(prev => prev ? { ...prev, balance } : prev)
      setCustomers(prev => prev.map(row => (row.id === customer.id ? { ...row, balance } : row)))
      setCustomerSummary(prev => prev ? {
        ...prev,
        customerBalance: balance,
        customer: prev.customer ? { ...prev.customer, balance } : prev.customer
      } : prev)
    }
  }, [selectedCustomer?.id])

  useEffect(() => onPaymentSaved((detail) => {
    applyConfirmedPaymentOptimistically({ data: detail })
  }), [applyConfirmedPaymentOptimistically])

  const executePaymentApi = async ({ savedIntent, scope = savedIntent?.scope, draft }) => {
    if (scope !== paymentScopeRef.current) return
    paymentLoadingRef.current = true
    setPaymentLoading(true)
    let intent, timer, confirmed = false, recovering = false
    try {
      recovering = Boolean(savedIntent || paymentJournal.read(scope))
      intent = savedIntent || paymentJournal.begin(scope, draft)
      const { request, idempotencyKey } = intent
      setUnconfirmedPayment(intent)
      const send = intent.kind === 'allocate' ? paymentsAPI.allocatePayment : paymentsAPI.createPayment
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Payment confirmation timed out. Retry the previous payment.')), 30000)
      })
      let response
      try {
        response = await Promise.race([send(request, idempotencyKey), timeout])
      } catch (sendError) {
        if (isDefinitivePaymentRejection(sendError)) throw sendError
        response = await settleUnknownPaymentOutcome({ idempotencyKey, scope, sendError })
      }
      // A reply that is neither success nor refusal is not an answer: look the payment up before saying anything.
      if (typeof response?.success !== 'boolean') {
        response = await settleUnknownPaymentOutcome({ idempotencyKey, scope, sendError: new Error('Payment is unconfirmed. Retry the previous payment.') })
      }
      if (!response?.success) {
        if (scope === paymentScopeRef.current) toast.error(response?.message || 'Payment is unconfirmed. Retry the previous payment.')
        return
      }
      confirmed = true
      paymentJournal.complete(scope, idempotencyKey)
      if (scope !== paymentScopeRef.current) return
      // No await before this: the row flips red -> green from the committed response, not from a refetch.
      applyConfirmedPaymentOptimistically(response)
      const paymentForEvent = response?.data?.payment || response?.data?.Payment || response?.data
      const invoiceUpdates = updatedInvoicesFromPaymentResponse(response)
      if (String(paymentForEvent?.status || '').toUpperCase() !== 'VOID') {
        emitPaymentSaved({
          payment: paymentForEvent,
          updatedInvoices: invoiceUpdates,
          customer: paymentCustomerFromResponse(response),
          request,
          source: 'customer-ledger'
        })
      }
      setUnconfirmedPayment(null)
      const payment = response?.data?.payment || response?.data?.Payment || response?.data
      const voided = String(payment?.status || '').toUpperCase() === 'VOID'
      const adjustment = response?.data?.settlementAdjustment?.amount
      const allocationText = intent.kind === 'allocate' ? ` across ${request.allocations.length} invoice(s)` : ''
      const statusText = invoiceUpdates.length > 0
        ? invoiceUpdates.length === 1
          ? ` — ${invoiceUpdates[0].invoiceNo ? `Bill ${invoiceUpdates[0].invoiceNo} is ` : 'Bill is '}${invoiceUpdates[0].status || 'updated'}`
          : ` — ${invoiceUpdates.length} bills updated`
        : ''
      if (!voided) playSound('success')
      toast.success(voided ? 'This payment was cancelled. No new payment was recorded.' :
        `Payment Successful! ${formatCurrency(request.amount)} (${request.mode})${allocationText}${statusText}${adjustment > 0 ? ` + ${formatCurrency(adjustment)} adjustment` : ''}`,
      { id: 'payment-success', duration: 5000 })
      if (!voided) onPaymentReceiptOffer(payment)
      showReturnToPrompt(navigate, returnTo)
      setShowPaymentModal(false)
      setPayAllOutstandingMode(false)
      setPaymentModalInvoiceId(null)
      resetPaymentForm()
      const customerId = request.customerId ?? 'cash'
      if (customerId !== 'cash') setBalanceRefreshSkeleton(true)
      try { await customersAPI.recalculateBalance(customerId) }
      catch (error) { console.warn('Balance recalc after payment:', error.message) }
      if (scope !== paymentScopeRef.current) return
      await loadCustomerData(customerId)
      const refreshCustomers = async () => {
        // P-04: refresh only the paying customer (fresh balance), not a 1,000-row customer list.
        if (customerId === 'cash') return
        const result = await customersAPI.getCustomer(customerId)
        if (scope !== paymentScopeRef.current) return
        const updated = result?.success ? result.data : null
        if (updated) {
          setCustomers(prev => prev.map(customer => (customer.id === updated.id ? updated : customer)))
          setSelectedCustomer(updated)
        }
      }
      await refreshCustomers()
      if (scope !== paymentScopeRef.current) return
      setBalanceRefreshSkeleton(false)
      const dispatch = () => {
        window.dispatchEvent(new CustomEvent('paymentCreated', { detail: { customerId, payment } }))
        window.dispatchEvent(new CustomEvent('dataUpdated'))
      }
      dispatch()
      setTimeout(async () => {
        if (scope !== paymentScopeRef.current) return
        try {
          await loadCustomerData(customerId)
          await refreshCustomers()
          if (scope === paymentScopeRef.current) dispatch()
        } catch (error) {
          console.warn('Confirmed payment ledger refresh:', error.message)
        }
      }, 2000)
    } catch (error) {
      // A 400/422 proves this key saved nothing (the server looks the key up before it validates), so it is released even on a
      // retry. Access errors (403/404) are only trusted on a first attempt: they say nothing about an earlier unconfirmed one.
      if (!confirmed && intent && (isDefinitivePaymentRejection(error) || (!recovering && [403, 404].includes(error.response?.status)))) {
        paymentJournal.complete(scope, intent.idempotencyKey)
        if (scope === paymentScopeRef.current) setUnconfirmedPayment(null)
      }
      if (scope !== paymentScopeRef.current) return
      if (confirmed) {
        // The payment is saved. A failed refresh is not a failed payment: no error toast, retry the refresh quietly.
        console.warn('Ledger refresh after confirmed payment failed:', error?.message)
        setBalanceRefreshSkeleton(false)
        try {
          const cid = intent?.request?.customerId
          if (cid) { await loadCustomerData(cid) }
          window.dispatchEvent(new CustomEvent('dataUpdated'))
        } catch (retryError) {
          console.warn('Ledger refresh retry failed:', retryError?.message)
        }
        return
      }
      if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || error.message || 'Payment is unconfirmed. Retry the previous payment.',
        { id: 'payment-error', duration: 5000 })
      // The server refused it (already paid, just recorded, over the balance): the figures on screen may be old, so reload them.
      if (intent?.request?.customerId && isDefinitivePaymentRejection(error)) loadCustomerData(intent.request.customerId).catch(() => {})
    } finally {
      clearTimeout(timer)
      paymentLoadingRef.current = false
      setPaymentLoading(false)
    }
  }

  const handleExportPDF = async () => {
    if (!selectedCustomer || !selectedCustomer.id) {
      toast.error('Please select a customer first')
      return
    }
    if (pdfLoading) return

    const customerId = selectedCustomer.id
    setPdfLoading(true)
    try {
      if (!selectedCustomer || selectedCustomer.id !== customerId) {
        toast.error('Customer selection changed. Please try again.')
        return
      }

      const fromStr = dateRange.from.includes('T') ? dateRange.from.split('T')[0] : dateRange.from
      const toStr = dateRange.to.includes('T') ? dateRange.to.split('T')[0] : dateRange.to
      const pdfBlob = await customersAPI.getCustomerStatement(
        customerId,
        fromStr,
        toStr
      )

      const url = window.URL.createObjectURL(pdfBlob)
      const opened = window.open(url, '_blank')
      if (!opened) {
        const a = document.createElement('a')
        a.href = url
        a.download = `Ledger_${selectedCustomer.name}_${localDateString(new Date())}.pdf`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
      }
      setTimeout(() => window.URL.revokeObjectURL(url), 60000)
      toast.success('Statement PDF ready', { id: 'ledger-pdf', duration: 3000 })
    } catch (error) {
      console.error('Failed to export PDF:', error)
      if (!error?._handledByInterceptor) {
        toast.error('Failed to export PDF')
      }
    } finally {
      setPdfLoading(false)
    }
  }

  const handleExportStatement = async () => {
    await handleExportPDF()
  }

  // WhatsApp Sharing Handler - Downloads PDF first, then opens WhatsApp
  const handleShareWhatsApp = async () => {
    if (!selectedCustomer || customerLedger.length === 0) {
      toast.error('No data to share')
      return
    }

    try {
      // First, download the PDF statement
      const fromDate = new Date(dateRange.from)
      const toDate = new Date(dateRange.to)
      let pdfBlob
      try {
        pdfBlob = await customersAPI.getCustomerStatement(selectedCustomer.id, localDateString(fromDate), localDateString(toDate))
      } catch (pdfError) {
        console.error('Failed to generate PDF:', pdfError)
        toast.error('Failed to generate PDF statement')
        return
      }

      // Create download link for PDF
      const pdfUrl = window.URL.createObjectURL(pdfBlob)
      const pdfLink = document.createElement('a')
      pdfLink.href = pdfUrl
      pdfLink.download = `statement_${selectedCustomer.name}_${localDateString(new Date())}.pdf`
      document.body.appendChild(pdfLink)
      pdfLink.click()
      document.body.removeChild(pdfLink)
      window.URL.revokeObjectURL(pdfUrl)

      // Prepare WhatsApp message
      const filteredEntries = customerLedger.filter(entry => {
        if (!dateRange.from && !dateRange.to) return true
        const entryDate = new Date(entry.date)
        if (dateRange.from) {
          const fromDate = new Date(dateRange.from)
          if (entryDate < fromDate) return false
        }
        if (dateRange.to) {
          const toDate = new Date(dateRange.to)
          toDate.setHours(23, 59, 59, 999)
          if (entryDate > toDate) return false
        }
        return true
      })

      const totalDebit = filteredEntries.reduce((sum, e) => sum + (Number(e.debit) || 0), 0)
      const totalCredit = filteredEntries.reduce((sum, e) => sum + (Number(e.credit) || 0), 0)
      const lastBal = filteredEntries.length > 0 ? filteredEntries[filteredEntries.length - 1].balance : 0
      const closingBalance = Number(lastBal) || 0

      const message = `*Customer Ledger Statement*\n\n` +
        `*Customer:* ${selectedCustomer.name}\n` +
        `*TRN:* ${selectedCustomer.trn || 'N/A'}\n` +
        `*Phone:* ${selectedCustomer.phone || 'N/A'}\n` +
        `*Period:* ${new Date(dateRange.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} to ${new Date(dateRange.to).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}\n\n` +
        `*Summary:*\n` +
        `Total Sales: ${formatCurrency(totalDebit)}\n` +
        `Payments Received: ${formatCurrency(totalCredit)}\n` +
        `Outstanding: ${formatCurrency(totalDebit - totalCredit)}\n` +
        `Closing Balance: ${formatBalancePlain(closingBalance)}\n\n` +
        `📎 PDF statement has been downloaded. Please attach it to this message.\n\n` +
        `_Generated on ${new Date().toLocaleString()}_`

      const phoneNumber = selectedCustomer.phone?.replace(/\D/g, '') || ''
      if (phoneNumber) {
        // Small delay to ensure PDF download starts
        setTimeout(() => {
          const url = `https://wa.me/${phoneNumber}?text=${encodeURIComponent(message)}`
          window.open(url, '_blank')
          toast.success('PDF downloaded. Opening WhatsApp... Please attach the PDF file.', { id: 'statement-share', duration: 5000 })
        }, 500)
      } else {
        // Copy to clipboard if no phone
        copyText(message)
        toast.success('PDF downloaded. Statement summary copied to clipboard!', { id: 'statement-copy', duration: 3000 })
      }
    } catch (error) {
      console.error('Share error:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to share statement')
    }
  }

  // Print Preview Handler
  const handlePrintPreview = () => {
    if (!selectedCustomer || customerLedger.length === 0) {
      toast.error('No data to print')
      return
    }

    // Create print window
    const printWindow = window.open('', '_blank')
    const filteredEntries = customerLedger.filter(entry => {
      if (!dateRange.from && !dateRange.to) return true
      const entryDate = new Date(entry.date)
      if (dateRange.from) {
        const fromDate = new Date(dateRange.from)
        if (entryDate < fromDate) return false
      }
      if (dateRange.to) {
        const toDate = new Date(dateRange.to)
        toDate.setHours(23, 59, 59, 999)
        if (entryDate > toDate) return false
      }
      return true
    })

    const totalDebit = filteredEntries.reduce((sum, e) => sum + (Number(e.debit) || 0), 0)
    const totalCredit = filteredEntries.reduce((sum, e) => sum + (Number(e.credit) || 0), 0)
    const lastBal = filteredEntries.length > 0 ? filteredEntries[filteredEntries.length - 1].balance : 0
    const closingBalance = Number(lastBal) || 0

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Customer Ledger Statement - ${selectedCustomer.name}</title>
          <style>
            :root { --fs: 11px; }
            html { font-size: var(--fs); }
            body { font-family: Arial, sans-serif; margin: 12px; line-height: 1.35; }
            h1 { color: #1e40af; font-size: 1.35rem; margin: 0 0 0.35rem 0; }
            h2 { font-size: 1.1rem; margin: 0.25rem 0 0.5rem 0; }
            p { margin: 0.2rem 0; font-size: 1em; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 0.95em; }
            th, td { border: 1px solid #ddd; padding: 4px 6px; text-align: left; }
            th { background-color: #f3f4f6; font-weight: bold; }
            .debit-row { background-color: #fee2e2; }
            .credit-row { background-color: #dcfce7; }
            .summary { margin-top: 12px; padding: 10px; background-color: #f9fafb; border-radius: 5px; font-size: 1em; }
            table { page-break-inside: auto; }
            tr { page-break-inside: avoid; page-break-after: auto; }
            @media print {
              @page { size: A5 portrait; margin: 8mm; }
              body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            }
          </style>
        </head>
        <body>
          <h1>${companyName} - Customer Ledger</h1>
          <h2>Customer Ledger Statement</h2>
          <p><strong>Customer:</strong> ${selectedCustomer.name}</p>
          <p><strong>TRN:</strong> ${selectedCustomer.trn || 'N/A'}</p>
          <p><strong>Period:</strong> ${new Date(dateRange.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} to ${new Date(dateRange.to).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
          
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Invoice No</th>
                <th>Payment Mode</th>
                <th>Debit</th>
                <th>Credit</th>
                <th>Status</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              ${filteredEntries.map(entry => {
      const dateStr = entry.type === 'Payment'
        ? new Date(entry.date).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : new Date(entry.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      const rowClass = entry.debit > 0 ? 'debit-row' : entry.credit > 0 ? 'credit-row' : ''
      return `<tr class="${rowClass}">
                  <td>${dateStr}</td>
                  <td>${entry.type || ''}</td>
                  <td>${entry.reference || '-'}</td>
                  <td>${entry.paymentMode || entry.PaymentMode || '-'}</td>
                  <td>${(Number(entry.debit) || 0) > 0 ? formatCurrency(Number(entry.debit) || 0) : '-'}</td>
                  <td>${(Number(entry.credit) || 0) > 0 ? formatCurrency(Number(entry.credit) || 0) : '-'}</td>
                  <td>${(entry[STATUS_PROP] || '-')}</td>
                  <td>${formatBalancePlain(Number(entry.balance) || 0)}</td>
                </tr>`
    }).join('')}
            </tbody>
            <tfoot>
              <tr style="background-color: #f3f4f6; font-weight: bold;">
                <td colspan="4">CLOSING BALANCE</td>
                <td>${formatCurrency(totalDebit)}</td>
                <td>${formatCurrency(totalCredit)}</td>
                <td>-</td>
                <td>${formatBalancePlain(closingBalance)}</td>
              </tr>
            </tfoot>
          </table>
          
          <div class="summary">
            <h3>Summary</h3>
            <p>Total Debit: ${formatCurrency(totalDebit)}</p>
            <p>Total Credit: ${formatCurrency(totalCredit)}</p>
            <p>Net Balance: ${formatBalancePlain(closingBalance)}</p>
          </div>
          
          <p style="margin-top: 30px; font-size: 12px; color: #666;">
            Generated on ${new Date().toLocaleString()}
          </p>
        </body>
      </html>
    `)
    printWindow.document.close()
    printWindow.focus()
    setTimeout(() => {
      printWindow.print()
    }, 250)
  }


  const getStatusColor = (status) => statusTone(status, 'invoice')

  const getStatusIcon = (status) => {
    switch (status?.toLowerCase()) {
      case 'paid': return <CheckCircle className="h-4 w-4 text-success-fg" />
      case 'partial': return <Clock className="h-4 w-4 text-yellow-600" />
      case 'pending': return <XCircle className="h-4 w-4 text-error-fg" />
      default: return <Clock className="h-4 w-4 text-neutral-600" />
    }
  }


  if (user && !isAdminOrOwner(user) && staffAssignmentsLoaded && staffHasNoAssignments) {
    return (
      <div className="min-h-screen flex flex-col bg-neutral-50 items-center justify-center p-6">
        <div className="flex items-center gap-3 px-4 py-4 rounded-sm bg-white border border-neutral-200 text-neutral-800 max-w-md">
          <AlertTriangle className="h-8 w-8 shrink-0" />
          <p className="text-sm font-medium">No branches or routes assigned. Contact your admin.</p>
        </div>
      </div>
    )
  }

  const ledgerNotice = (
    <LoadStatusNotice
      phase={ledgerRequest.phase}
      onCancel={ledgerRequest.cancel}
      onRetry={() => loadCustomerData(selectedCustomerIdRef.current ?? 'cash')}
      className="mx-3 mt-2 shrink-0"
    />
  )

  if (loading && !selectedCustomer) {
    return <LoadingCard message="Loading customers..." />
  }

  const selectedNormalizedId = normalizeLedgerCustomerId(selectedCustomer?.id)
  const ledgerDataReady =
    selectedNormalizedId != null && loadedForCustomerId === selectedNormalizedId
  const showLedgerLoading = Boolean(selectedCustomer) && (loading || !ledgerDataReady)

  const openEditSelectedCustomer = () => {
    setEditingCustomer(selectedCustomer)
    customerForm.setValue('name', selectedCustomer.name)
    customerForm.setValue('phone', selectedCustomer.phone || '')
    customerForm.setValue('email', selectedCustomer.email || '')
    customerForm.setValue('trn', selectedCustomer.trn || '')
    customerForm.setValue('address', selectedCustomer.address || '')
    customerForm.setValue('location', selectedCustomer.location || '')
    customerForm.setValue('creditLimit', selectedCustomer.creditLimit || 0)
    customerForm.setValue('paymentTerms', selectedCustomer.paymentTerms || '')
    customerForm.setValue('branchId', selectedCustomer.branchId || '')
    customerForm.setValue('routeId', selectedCustomer.routeId || '')
    setShowEditCustomerModal(true)
  }

  const openPayAllOutstanding = () => {
    setPayAllOutstandingMode(true)
    setPaymentModalInvoiceId(null)
    const total = outstandingInvoices.reduce((s, inv) => s + (Number(inv.balanceAmount) || 0), 0)
    setPaymentValue('amount', total)
    setPaymentValue('saleId', '')
    setPaymentValue('paymentDate', localDateString(new Date()))
    setPaymentValue('method', 'CASH')
    setShowPaymentModal(true)
  }

  // Reusable invoice View / PDF / Pay handlers (shared by the Pending & Partial tab and the
  // Pending Bills List inside Summary & Stats, so every unpaid bill exposes these actions).
  const openInvoiceView = (invoiceId, inv) => {
    const target = inv || customerInvoices.find(i => i.id === invoiceId)
    if (target?.isLegacy) {
      setSelectedLegacyInvoiceId(target.legacyInvoiceId || target.id)
      setShowLegacyInvoiceModal(true)
    } else {
      setSelectedInvoiceForView(invoiceId)
      setShowInvoiceModal(true)
    }
  }
  const openInvoicePdf = async (invoiceId, invoiceRow) => {
    const target = invoiceRow || customerInvoices.find(i => i.id === invoiceId)
    // Historical rows never reach the Sales PDF endpoint: their id is a legacy id and can equal a live sale id.
    if (target?.isLegacy) {
      try {
        await openLegacyInvoicePdf(target.legacyInvoiceId || target.id)
      } catch (error) {
        toast.error(await legacyPdfErrorMessage(error, 'Failed to generate the historical invoice PDF'))
      }
      return
    }
    const saleId = salePdfId(target)
    if (saleId === undefined) {
      toast.error('This invoice has no printable sale record')
      return
    }
    try {
      const pdfBlob = await salesAPI.getInvoicePdf(saleId, { layout: 'full' })
      const url = window.URL.createObjectURL(pdfBlob)
      window.open(url, '_blank')
      setTimeout(() => window.URL.revokeObjectURL(url), 100)
    } catch (error) {
      if (!error?._handledByInterceptor) toast.error('Failed to generate PDF')
    }
  }
  const openPayInvoice = (invoiceId) => {
    setPaymentModalInvoiceId(invoiceId)
    setShowPaymentModal(true)
  }

  const handlePendingBillsPdf = async () => {
    if (pdfLoading) return
    if (!selectedCustomer || !selectedCustomer.id) {
      toast.error('Please select a customer first')
      return
    }
    const loadingToast = toast.loading('Generating PDF...')
    setPdfLoading(true)
    try {
      const fromDate = dateRange.from
      const toDate = dateRange.to
      const pdfBlob = await customersAPI.getCustomerPendingBillsPdf(
        selectedCustomer.id,
        fromDate,
        toDate
      )

      const url = window.URL.createObjectURL(pdfBlob)
      const opened = window.open(url, '_blank')
      if (!opened) {
        const a = document.createElement('a')
        a.href = url
        a.download = `Pending_Bills_${selectedCustomer.name}_${fromDate}_to_${toDate}.pdf`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
      }
      setTimeout(() => window.URL.revokeObjectURL(url), 60000)
      toast.success('Pending Bills PDF ready', { id: 'invoice-pdf-download', duration: 3000 })
    } catch (error) {
      console.error('Failed to export pending bills PDF:', error)
      if (!error?._handledByInterceptor) {
        toast.error('Failed to export PDF')
      }
    } finally {
      toast.dismiss(loadingToast)
      setPdfLoading(false)
    }
  }

  return (
    <div className={`flex w-full max-w-full flex-col overflow-x-hidden ${mobilePageShellClass}`}>
      {ledgerNotice}
      {/* TOP BAR (UX-L01): back + title; record actions live in one menu once a customer is open.
          Phones show it only for an open customer — the shell top bar already names the page. */}
      <div className={`${selectedCustomer ? 'hidden' : 'hidden md:block'} shrink-0 pb-1`}>
        {/* With a customer open this row is hidden, so it must not count as the page's title row. */}
        <div data-page-header={selectedCustomer ? undefined : true} className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (selectedCustomer) {
                clearSelectedCustomer({ keepSearch: false })
                return
              }
              navigate(returnTo || '/customers')
            }}
            className="hidden"
            aria-label={
              selectedCustomer
                ? 'Back to customer list'
                : returnTo
                  ? `Back to ${getReturnLabel(returnTo)}`
                  : 'Back to Customers'
            }
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </button>
          <div className="min-w-0 flex-1">
            <h1 data-keep-size className="text-[28px] font-bold leading-[34px] tracking-[-0.022em] text-text-primary">Customer Ledger</h1>
            <p className="text-[15px] tabular-nums text-neutral-500" aria-live="polite">
              {customersLoadFailed && !searchTerm ? <span role="alert">Customers did not load. <button type="button" onClick={() => fetchCustomers()} className="font-semibold text-primary-700 underline">Retry</button></span> : searchDropdownLoading ? 'Searching…' : (searchTerm ? `${searchDropdownTotal} matching customers` : `${customersTotal || customers.length} customers · pick one to open the statement`)}
            </p>
          </div>
          {returnTo && (
            <button
              type="button"
              onClick={() => navigate(returnTo)}
              className="hidden sm:inline-flex btn btn-ghost btn-sm shrink-0"
            >
              {getReturnLabel(returnTo)}
            </button>
          )}
          {selectedCustomer && (
            <OverflowMenu
              label="Ledger actions"
              items={[
                { label: pdfLoading ? 'Preparing PDF…' : 'Export / print PDF', icon: Download, disabled: pdfLoading, onClick: handleExportPDF },
                {
                  label: 'Refresh',
                  icon: RefreshCw,
                  onClick: () => {
                    ledgerLoadInProgressRef.current = null
                    loadCustomerData(selectedCustomer.id)
                  },
                },
                { label: 'Reconcile & verify balance', icon: CheckCircle, disabled: loading, onClick: handleManualReconciliation },
              ]}
            />
          )}
        </div>
      </div>

      {/* MAIN CONTENT AREA */}
      <div className="flex w-full flex-col">
        {/* Receivables overview: what customers owe you in total, before picking one account */}
        {!selectedCustomer && !searchTerm && customers.length > 0 && (() => {
          const owing = customers.filter((c) => (Number(c.balance) || 0) > 0)
          const owed = owing.reduce((a, c) => a + (Number(c.balance) || 0), 0)
          const credit = customers.filter((c) => (Number(c.balance) || 0) < 0).length
          const top = owing.slice().sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0))[0]
          const partial = (customersTotal || 0) > customers.length
          return (
            <section className="mt-1 mb-1 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Receivables overview">
              <div className="rounded-2xl bg-white p-4">
                <p className="text-[13px] font-medium text-neutral-500">Owed to you{partial ? ' (shown customers)' : ''}</p>
                <p className="mt-1 text-[19px] sm:text-[24px] font-bold tabular-nums tracking-[-0.015em] text-neutral-900">{moneyText(formatCurrency(owed))}</p>
              </div>
              <div className="rounded-2xl bg-white p-4">
                <p className="text-[13px] font-medium text-neutral-500">Customers owing</p>
                <p className="mt-1 text-[22px] font-bold tabular-nums text-neutral-900">{owing.length}</p>
              </div>
              <div className="rounded-2xl bg-white p-4 max-sm:hidden">
                <p className="text-[13px] font-medium text-neutral-500">In credit</p>
                <p className="mt-1 text-[22px] font-bold tabular-nums text-neutral-900">{credit}</p>
              </div>
              <button
                type="button"
                disabled={!top}
                onClick={() => top && handleSelectCustomer(top)}
                className="flex min-w-0 flex-col items-start rounded-2xl bg-white p-4 text-left hover:bg-neutral-50 disabled:opacity-60 max-sm:hidden"
              >
                <span className="text-[13px] font-medium text-neutral-500">Largest balance</span>
                <span className="mt-1 w-full truncate text-[15px] font-semibold text-neutral-900">{top ? top.name : 'No one owes you'}</span>
                {top && <span className="text-[13px] tabular-nums text-neutral-600">{formatCurrency(top.balance)} · open statement</span>}
              </button>
            </section>
          )
        })()}

        {/* Customer picker: only show full search bar when no customer is selected */}
        {!selectedCustomer && (
          <div className="shrink-0 py-2">
          <div className="flex items-center gap-2">
            {selectedCustomer && (
              <button
                type="button"
                onClick={() => clearSelectedCustomer({ keepSearch: false })}
                className="md:hidden inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
                aria-label="Back to customer list"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden />
              </button>
            )}
            <div className="relative min-w-0 flex-1 lg:max-w-xl">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
            <input
              ref={searchInputRef}
              type="search"
              placeholder="Search customer"
              title="Search customer (F2)"
              value={searchTerm}
              onFocus={() => {
                if (selectedCustomerIdRef.current != null) {
                  clearSelectedCustomer({ keepSearch: true })
                }
              }}
              onChange={(e) => {
                const v = e.target.value
                setSearchTerm(v)
                if (v.trim() && selectedCustomerIdRef.current != null) {
                  clearSelectedCustomer({ keepSearch: true })
                }
              }}
              aria-label="Search customer"
              className="h-10 w-full rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] pl-9 pr-3 text-[15px] text-text-primary placeholder:text-neutral-500"
            />
            </div>
            {!selectedCustomer && (
              <button
                type="button"
                onClick={() => setPickerFiltersOpen((v) => !v)}
                className="btn btn-secondary shrink-0"
                aria-expanded={pickerFiltersOpen || activePickerFilters > 0}
                aria-controls="ledger-picker-filters"
                aria-label={activePickerFilters > 0 ? `Filters, ${activePickerFilters} active` : 'Filters'}
              >
                <Filter className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Filters</span>
                {activePickerFilters > 0 && (
                  <span className="rounded-full bg-primary-600 px-1.5 text-micro font-semibold leading-5 text-white">{activePickerFilters}</span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setShowAddCustomerModal(true)
              }}
              className="btn btn-secondary shrink-0"
              aria-label="Add customer"
            >
              <Plus className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Add customer</span>
            </button>
          </div>
          {!selectedCustomer && (pickerFiltersOpen || activePickerFilters > 0) && (
            <div id="ledger-picker-filters" className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:max-w-lg">
              <select
                value={filterDraft.branchId}
                onChange={(e) => {
                  const v = e.target.value
                  setFilterDraft(prev => ({ ...prev, branchId: v, routeId: '' }))
                  setLedgerBranchId(v)
                  setLedgerRouteId('')
                }}
                className="input min-w-0 text-sm sm:flex-1"
                aria-label="Filter customers by branch"
              >
                <option value="">All branches</option>
                {availableBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select
                value={filterDraft.routeId}
                onChange={(e) => {
                  const v = e.target.value
                  setFilterDraft(prev => ({ ...prev, routeId: v }))
                  setLedgerRouteId(v)
                }}
                className="input min-w-0 text-sm sm:flex-1"
                aria-label="Filter customers by route"
              >
                <option value="">All routes</option>
                {(filterDraft.branchId ? availableRoutes.filter(r => r.branchId === parseInt(filterDraft.branchId, 10)) : availableRoutes).map(r => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="mt-1 flex items-center gap-2 text-xs text-neutral-600 md:hidden">
            {selectedCustomer && (
              <span className="hidden md:inline min-w-0 truncate font-semibold text-primary-800" title={selectedCustomer.name}>{selectedCustomer.name}</span>
            )}
            <span className="ml-auto whitespace-nowrap" aria-live="polite">
              {searchDropdownLoading ? 'Searching…' : (searchTerm ? `${searchDropdownTotal} customer(s)` : `Total: ${customersTotal || customers.length}`)}
            </span>
          </div>
        </div>
        )}

        {/* CUSTOMER LIST — fills remaining viewport when no customer selected */}
        {(searchTerm || !selectedCustomer) && (
          <div className={`${selectedCustomer ? 'max-h-48 shrink-0' : 'flex-1 min-h-0'} overflow-y-auto overflow-x-hidden rounded-2xl bg-white shadow-card z-20`}>
            <div className="divide-y divide-black/[0.05]">
              {/* Cash Customer Option */}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  handleSelectCustomer({ id: 'cash', name: 'Cash Customer', balance: 0 })
                }}
                className={`flex w-full min-h-[60px] items-center gap-3 px-4 py-2.5 text-left transition-colors ${selectedCustomer?.id === 'cash' ? 'bg-primary-50' : 'hover:bg-black/[0.02]'}`}
              >
                <span className="hb-navtile !h-9 !w-9 !rounded-full text-[14px] font-semibold" style={{ '--c': '#34C759' }} aria-hidden>$</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-text-primary">Cash Customer</span>
                  <span className="block text-[13px] text-neutral-500">Walk-in cash sales</span>
                </span>
              </button>
              {searchDropdownLoading && searchDropdownResults.length === 0 && (
                <div className="px-2.5 py-2 text-sm text-neutral-500">Searching…</div>
              )}
              {!searchDropdownLoading && searchDropdownResults.length === 0 && searchTerm && (
                <div className="px-2.5 py-2 text-sm text-neutral-500">No customers found. Try a different search.</div>
              )}
              {searchDropdownResults.map((customer) => (
                <button
                  type="button"
                  key={customer.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelectCustomer(customer)}
                  className={`flex w-full min-h-[60px] items-center gap-3 px-4 py-2.5 text-left transition-colors ${selectedCustomer?.id === customer.id ? 'bg-primary-50' : 'hover:bg-black/[0.02]'}`}
                >
                  <span className="hb-avatar flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold" aria-hidden>
                    {String(customer.name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-text-primary">{customer.name}</span>
                    {customer.phone && <span className="block truncate text-[13px] text-neutral-500">{customer.phone}</span>}
                  </span>
                  <span className="shrink-0 text-right" title={formatBalancePlain(customer.balance ?? 0)}>
                    <span className="block text-[15px] font-semibold tabular-nums"><Money value={Math.abs(Number(customer.balance) || 0)} kind={(customer.balance ?? 0) < 0 ? 'credit' : 'due'} /></span>
                    <span className={`flex items-center justify-end gap-1 text-[12.5px] font-medium ${(customer.balance ?? 0) > 0 ? 'text-error-fg' : 'text-success-fg'}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${(customer.balance ?? 0) > 0 ? 'bg-error' : 'bg-success'}`} aria-hidden />
                      {(customer.balance ?? 0) > 0 ? 'Owes you' : (customer.balance ?? 0) < 0 ? 'In credit' : 'Settled'}
                    </span>
                  </span>
                </button>
              ))}
              {!searchDropdownLoading && searchDropdownResults.length > 0 && searchDropdownResults.length < searchDropdownTotal && (
                <button
                  type="button"
                  onClick={() => fetchCustomerSearch(searchTerm, searchDropdownPage + 1, true)}
                  className="w-full py-2 text-sm text-primary-600 hover:bg-primary-50 font-medium"
                >
                  Load more ({searchDropdownResults.length} of {searchDropdownTotal})
                </button>
              )}
            </div>
          </div>
        )}

        {/* MAIN LEDGER VIEW */}
        <div
          key={selectedCustomer?.id ?? 'none'}
          className={`flex w-full flex-col ${selectedCustomer ? '' : 'hidden'}`}
        >
          {selectedCustomer && (
            <>
              {(paymentRecoveryError || unconfirmedPayment?.scope === paymentScope) && (
                <div role="alert" className="m-3 p-3 rounded-sm border border-neutral-200 bg-white text-sm text-neutral-800">
                  {paymentRecoveryError || (paymentLoading
                    ? `Waiting for confirmation of ${formatCurrency(unconfirmedPayment.request.amount)}.`
                    : `A payment of ${formatCurrency(unconfirmedPayment.request.amount)} needs confirmation. Retry it before recording another payment.`)}
                  {!paymentRecoveryError && (
                    <button type="button" disabled={paymentLoading} className="btn btn-secondary ml-3 disabled:opacity-50"
                      onClick={() => { if (!paymentLoadingRef.current) executePaymentApi({ savedIntent: unconfirmedPayment }) }}>
                      Retry previous payment
                    </button>
                  )}
                </div>
              )}
              {/* Compact customer + balance + actions */}
              <div className="relative z-20 w-full rounded-2xl bg-white px-4 py-3 shadow-card sm:px-5 sm:py-4">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 sm:items-center">
                  <div className="flex w-full min-w-0 items-center gap-2.5 sm:flex-1 sm:basis-auto">
                    <button
                      type="button"
                      onClick={() => clearSelectedCustomer({ keepSearch: false })}
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)]"
                      title="Back to customer list"
                      aria-label="Back to customer list"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden />
                    </button>
                    <div className="min-w-0 flex-1">
                      <h1 data-keep-mobile data-keep-size className="truncate text-[22px] font-bold leading-tight tracking-[-0.02em] text-text-primary sm:text-[28px]">{selectedCustomer.name}</h1>
                    </div>
                      {selectedCustomer.id !== 'cash' && selectedCustomer.phone && (
                        <span className="hidden whitespace-nowrap text-[14px] tabular-nums text-neutral-500 sm:inline">{selectedCustomer.phone}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => clearSelectedCustomer({ keepSearch: true })}
                        className="hidden whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium text-primary-600 hover:bg-black/[0.04] sm:inline"
                        title="Switch customer (F2)"
                      >
                        Switch (F2)
                      </button>
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-3">
                    <div>
                      <span className="block text-[13px] leading-none text-neutral-500">Balance due</span>
                      {balanceRefreshSkeleton ? (
                        <span className="skeleton mt-1 block h-6 w-28" role="status" aria-label="Refreshing balance" />
                      ) : (
                        <span className="mt-1 flex items-baseline gap-2">
                          <span className="text-[20px] font-semibold tabular-nums tracking-[-0.02em] sm:text-[24px]"><Money value={Math.abs(selectedCustomer.balance ?? 0)} kind={(selectedCustomer.balance ?? 0) < 0 ? 'credit' : 'due'} /></span>
                          <span className={`text-[13px] font-medium ${(selectedCustomer.balance ?? 0) > 0 ? 'text-error-fg' : 'text-success-fg'}`}>
                            {(selectedCustomer.balance ?? 0) < 0 ? 'We owe customer' : (selectedCustomer.balance ?? 0) > 0 ? 'Customer owes' : 'Settled'}
                          </span>
                        </span>
                      )}
                      {!balanceRefreshSkeleton && (selectedCustomer.balance ?? 0) > 0 && oldestUnpaidDays(outstandingInvoices) > 0 && (
                        <span className="mt-0.5 block text-[12.5px] text-neutral-500">Oldest unpaid bill: {oldestUnpaidDays(outstandingInvoices)} day{oldestUnpaidDays(outstandingInvoices) === 1 ? '' : 's'}</span>
                      )}
                    </div>
                    {outstandingInvoices.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('pending')
                          setDateRange({ from: '', to: '' })
                          setFilterDraft(prev => ({ ...prev, from: '', to: '' }))
                        }}
                        title="View unpaid bills"
                        className="inline-flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-full bg-warning-bg px-3 text-[13px] font-semibold text-warning-fg"
                      >
                        {outstandingInvoices.length} Unpaid
                      </button>
                    )}
                  </div>

                  {/* UX-L02: one labelled primary action, Pay all only when invoices are open, the rest in a menu. */}
                  <div className="flex w-full items-center gap-2 sm:w-auto">
                    {selectedCustomer.id !== 'cash' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayAllOutstandingMode(false)
                          setPaymentModalInvoiceId(null)
                          setShowPaymentModal(true)
                        }}
                        className="btn btn-primary flex-1 sm:flex-none"
                        title="Receive payment (F4)"
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                        Receive payment
                      </button>
                    )}
                    {selectedCustomer.id !== 'cash' && outstandingInvoices.length > 0 && (selectedCustomer.balance ?? 0) > 0 && (
                      <button type="button" onClick={openPayAllOutstanding} className="btn btn-secondary flex-1 sm:flex-none" title="Pay all outstanding invoices in one payment">
                        <Wallet className="h-4 w-4" aria-hidden />
                        Pay all
                      </button>
                    )}
                    <OverflowMenu
                      label={`More actions for ${selectedCustomer.name}`}
                      items={[
                        { label: 'Edit customer (F3)', icon: Edit, hidden: selectedCustomer.id === 'cash', onClick: openEditSelectedCustomer },
                        { label: 'Statement PDF (F5)', icon: FileText, disabled: pdfLoading, onClick: handleExportStatement },
                        { label: 'Pending bills PDF', icon: DollarSign, disabled: pdfLoading, onClick: handlePendingBillsPdf },
                        { label: 'Full ledger PDF (F7)', icon: Download, disabled: pdfLoading, onClick: handleExportPDF },
                        askAgentItem({ kind: 'customer', label: selectedCustomer.name }, { hidden: selectedCustomer.id === 'cash' || !isAssistantEnabled(import.meta.env), separatorBefore: true }),
                        { label: 'Share on WhatsApp', icon: Send, onClick: handleShareWhatsApp },
                        { label: 'Send statement…', icon: Send, disabled: customerLedger.length === 0, onClick: () => setShowSendStatementModal(true) },
                        {
                          label: 'Refresh',
                          icon: RefreshCw,
                          separatorBefore: true,
                          onClick: () => {
                            ledgerLoadInProgressRef.current = null
                            loadCustomerData(selectedCustomer.id)
                          },
                        },
                        { label: 'Reconcile & verify balance', icon: CheckCircle, disabled: loading, onClick: handleManualReconciliation },
                      ]}
                    />
                  </div>
                </div>
              </div>

              {/* Send Statement Modal */}
              {showSendStatementModal && selectedCustomer && (
                <Modal
                  isOpen={showSendStatementModal}
                  onClose={() => setShowSendStatementModal(false)}
                  title="Send Statement"
                >
                  <div className="space-y-4">
                    <p className="text-sm text-neutral-600">
                      Send account statement for <strong>{selectedCustomer.name}</strong> ({dateRange.from} to {dateRange.to})
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <button
                        onClick={() => {
                          handleShareWhatsApp()
                          setShowSendStatementModal(false)
                        }}
                        className="btn btn-primary"
                      >
                        <Send className="h-4 w-4" />
                        Share via WhatsApp
                      </button>
                      <button
                        disabled={pdfLoading}
                        onClick={async () => {
                          await handleExportPDF()
                          setShowSendStatementModal(false)
                        }}
                        className="flex items-center justify-center gap-2 px-4 py-2.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors disabled:opacity-50"
                      >
                        <Download className="h-4 w-4" />
                        {pdfLoading ? 'Generating...' : 'Download PDF'}
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            const filteredEntries = customerLedger.filter(entry => {
                              if (!dateRange.from && !dateRange.to) return true
                              const entryDate = new Date(entry.date)
                              if (dateRange.from) {
                                const fromDate = new Date(dateRange.from)
                                if (entryDate < fromDate) return false
                              }
                              if (dateRange.to) {
                                const toDate = new Date(dateRange.to)
                                toDate.setHours(23, 59, 59, 999)
                                if (entryDate > toDate) return false
                              }
                              return true
                            })
                            const totalDebit = filteredEntries.reduce((sum, e) => sum + (Number(e.debit) || 0), 0)
                            const totalCredit = filteredEntries.reduce((sum, e) => sum + (Number(e.credit) || 0), 0)
                            const lastBal = filteredEntries.length > 0 ? filteredEntries[filteredEntries.length - 1].balance : 0
                            const closingBalance = Number(lastBal) || 0
                            const message = `Customer Ledger Statement\n\nCustomer: ${selectedCustomer.name}\nTRN: ${selectedCustomer.trn || 'N/A'}\nPhone: ${selectedCustomer.phone || 'N/A'}\nPeriod: ${dateRange.from} to ${dateRange.to}\n\nSummary:\nTotal Sales: ${formatCurrency(totalDebit)}\nPayments Received: ${formatCurrency(totalCredit)}\nOutstanding: ${formatCurrency(totalDebit - totalCredit)}\nClosing Balance: ${formatBalancePlain(closingBalance)}\n\nGenerated on ${new Date().toLocaleString()}`
                            await copyText(message)
                            toast.success('Statement summary copied to clipboard', { id: 'statement-summary-copy', duration: 3000 })
                            setShowSendStatementModal(false)
                          } catch (e) {
                            if (!e?._handledByInterceptor) toast.error('Failed to copy')
                          }
                        }}
                        className="flex items-center justify-center gap-2 px-4 py-2.5 bg-neutral-600 text-white rounded-lg hover:bg-neutral-700 transition-colors"
                      >
                        <FileText className="h-4 w-4" />
                        Copy Summary
                      </button>
                    </div>
                  </div>
                </Modal>
              )}

              <div className="ledger-quick-dates shrink-0 py-3 flex items-center gap-2 max-md:-mx-1 max-md:overflow-x-auto max-md:px-1 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden md:flex-wrap">
                  <DatePresetChips from={filterDraft.from} to={filterDraft.to} onChange={(r) => setFilterDraft(prev => ({ ...prev, from: r.from, to: r.to }))} />
                  <label className="hidden xl:flex items-center gap-1 text-xs text-neutral-600">
                    <span className="text-micro font-medium text-neutral-500 shrink-0">From date</span>
                    <input
                      type="date"
                      value={filterDraft.from}
                      onChange={(e) => setFilterDraft(prev => ({ ...prev, from: e.target.value }))}
                      className="h-9 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-2.5 text-[14px]"
                    />
                  </label>
                  <label className="hidden xl:flex items-center gap-1 text-xs text-neutral-600">
                    <span className="text-micro font-medium text-neutral-500 shrink-0">To date</span>
                    <input
                      type="date"
                      value={filterDraft.to}
                      onChange={(e) => setFilterDraft(prev => ({ ...prev, to: e.target.value }))}
                      className="h-9 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-2.5 text-[14px]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setLedgerFiltersOpen((v) => !v)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium ${ledgerFiltersOpen ? 'bg-primary-50 text-primary-700' : 'bg-[rgba(118,118,128,0.12)] text-text-primary hover:bg-[rgba(118,118,128,0.18)]'}`}
                    aria-expanded={ledgerFiltersOpen}
                  >
                    <Filter className="h-3.5 w-3.5 shrink-0 text-neutral-500" aria-hidden />
                    Filters
                  </button>
                  {ledgerFiltersOpen && (
                    <div className="flex flex-wrap items-center gap-2 w-full">
                      <label className="flex items-center gap-1 text-xs text-neutral-600 xl:hidden">
                        <span className="text-micro font-medium text-neutral-500 shrink-0">From date</span>
                        <input type="date" value={filterDraft.from} onChange={(e) => setFilterDraft(prev => ({ ...prev, from: e.target.value }))} className="h-9 text-sm px-2 rounded-md border bg-white" />
                      </label>
                      <label className="flex items-center gap-1 text-xs text-neutral-600 xl:hidden">
                        <span className="text-micro font-medium text-neutral-500 shrink-0">To date</span>
                        <input type="date" value={filterDraft.to} onChange={(e) => setFilterDraft(prev => ({ ...prev, to: e.target.value }))} className="h-9 text-sm px-2 rounded-md border bg-white" />
                      </label>
                      <select aria-label="branches"
                        value={filterDraft.branchId}
                        onChange={(e) => setFilterDraft(prev => ({ ...prev, branchId: e.target.value, routeId: '' }))}
                        className={`input min-w-0 text-sm md:min-h-9 md:max-w-[11rem] ${(!isAdminOrOwner(user) && availableBranches.length <= 1) ? 'bg-neutral-100 text-neutral-500 cursor-not-allowed' : ''}`}
                        disabled={!isAdminOrOwner(user) && availableBranches.length <= 1}
                        title="Filter by branch"
                      >
                        {isAdminOrOwner(user) && <option value="">All branches</option>}
                        {availableBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                      <select aria-label="routes"
                        value={filterDraft.routeId}
                        onChange={(e) => setFilterDraft(prev => ({ ...prev, routeId: e.target.value }))}
                        className={`input min-w-0 text-sm md:min-h-9 md:max-w-[11rem] ${(!isAdminOrOwner(user) && availableRoutes.length <= 1) ? 'bg-neutral-100 text-neutral-500 cursor-not-allowed' : ''}`}
                        disabled={!isAdminOrOwner(user) && availableRoutes.length <= 1}
                        title="Filter by route"
                      >
                        {isAdminOrOwner(user) && <option value="">All routes</option>}
                        {(filterDraft.branchId ? availableRoutes.filter(r => r.branchId === parseInt(filterDraft.branchId, 10)) : availableRoutes).map(r => (
                          <option key={r.id} value={r.id}>{r.name}</option>
                        ))}
                      </select>
                      <select aria-label="staff"
                        value={filterDraft.staffId}
                        onChange={(e) => setFilterDraft(prev => ({ ...prev, staffId: e.target.value }))}
                        className={`input min-w-0 text-sm md:min-h-9 md:max-w-[11rem] ${(!isAdminOrOwner(user)) ? 'bg-neutral-100 text-neutral-500 cursor-not-allowed' : ''}`}
                        disabled={!isAdminOrOwner(user)}
                        title="Filter by staff"
                      >
                        {isAdminOrOwner(user) && <option value="">All staff</option>}
                        {availableStaff.map(u => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
                      </select>
                    </div>
                  )}
                </div>

              {/* TAB SECTIONS - Full Width, natural document scroll (no tablet 1-row slit) */}
              <div className="flex w-full min-w-0 flex-col">
                <div className="sticky top-0 z-10 shrink-0 pb-3">
                  <Segmented
                    label="Ledger sections"
                    value={activeTab}
                    onChange={handleLedgerTabChange}
                    options={[
                      { value: 'pending', label: 'Unpaid & partial', count: outstandingInvoices.length },
                      { value: 'invoices', label: 'All bills' },
                      { value: 'payments', label: 'Payments' },
                      { value: 'ledger', label: 'Statement' },
                      { value: 'reports', label: 'Summary' }
                    ]}
                  />
                </div>

                {/* TAB CONTENT — primary scroll region */}
                <div
                  ref={ledgerScrollRef}
                  onScroll={persistLedgerScroll}
                  className="flex w-full flex-col pb-24 md:pb-6"
                >
                  {activeTab === 'ledger' && (
                    showLedgerLoading ? (
                      <div className="flex items-center justify-center h-full p-8">
                        <LoadingCard message="Loading ledger data..." />
                      </div>
                    ) : (
                      <LedgerStatementTab
                        ledgerEntries={customerLedger
                          .filter(entry => {
                            // CRITICAL: Validate entry belongs to selected customer (extra safety check)
                            if (!selectedCustomer) return false

                            if (dateRange.from || dateRange.to) {
                              const entryDate = new Date(entry.date)
                              if (dateRange.from) {
                                const fromDate = new Date(dateRange.from)
                                if (entryDate < fromDate) return false
                              }
                              if (dateRange.to) {
                                const toDate = new Date(dateRange.to)
                                toDate.setHours(23, 59, 59, 999)
                                if (entryDate > toDate) return false
                              }
                            }

                            // Ledger entries from API don't have branchId/routeId - only date/type/amount.
                            // Do NOT filter by branch/route here - it would exclude all (undefined != null).
                            // Branch/route filters apply to customer list only; ledger shows full history.

                            // Apply status/type filters
                            if (ledgerFilters[STATUS_PROP] !== 'all') {
                              const entryStatusValue = entry[STATUS_PROP] || ''
                              const filterStatusValue = ledgerFilters[STATUS_PROP] || ''
                              const statusMatch = entryStatusValue?.toLowerCase() === filterStatusValue.toLowerCase()
                              if (!statusMatch && entry.type !== 'Payment') return false
                            }
                            if (ledgerFilters[TYPE_PROP] !== 'all') {
                              if (entry.type !== ledgerFilters[TYPE_PROP]) return false
                            }

                            return true
                          })}
                        customer={selectedCustomer}
                        onExportExcel={handleExportExcel}
                        onGeneratePDF={handleExportStatement}
                        onShareWhatsApp={handleShareWhatsApp}
                        onPrintPreview={handlePrintPreview}
                        onDeleteReturn={isAdminOrOwner(user) ? (returnId) => {
                          setDangerModal({
                            isOpen: true,
                            title: 'Delete return',
                            message: 'This will reverse stock, remove any refund payment and credit note for this return. This cannot be undone. Are you sure?',
                            confirmLabel: 'Delete return',
                            onConfirm: async () => {
                              try {
                                const response = await returnsAPI.deleteSaleReturn(returnId)
                                if (response?.success !== false) {
                                  toast.success('Return deleted successfully.', { id: 'return-delete', duration: 4000 })
                                  window.dispatchEvent(new CustomEvent('dataUpdated'))
                                  if (selectedCustomer) {
                                    ledgerLoadInProgressRef.current = null
                                    await loadCustomerData(selectedCustomer.id)
                                  }
                                } else {
                                  toast.error(response?.message || 'Failed to delete return')
                                }
                              } catch (error) {
                                if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to delete return')
                              }
                            }
                          })
                        } : undefined}
                        onSettleCredit={isAdminOrOwner(user) ? (entry) => {
                          setSettleCreditEntry(entry)
                          setShowSettleCreditModal(true)
                        } : undefined}
                        filters={ledgerFilters}
                        onFilterChange={(key, value) => {
                          setLedgerFilters(prev => {
                            const updated = { ...prev }
                            // Map 'status' key to maintain compatibility
                            // Use constant property name to prevent minifier from creating 'st' variable
                            if (key === STATUS_PROP) {
                              updated[STATUS_PROP] = value
                            } else if (key === TYPE_PROP) {
                              updated[TYPE_PROP] = value
                            } else {
                              updated[key] = value
                            }
                            return updated
                          })
                        }}
                        onViewReceipt={openReceiptPreviewForPaymentId}
                        onViewLegacyReceipt={openLegacyReceiptPreview}
                      />
                    )
                  )}

                  {activeTab === 'pending' && (
                    showLedgerLoading ? (
                      <div className="flex items-center justify-center h-full min-h-[12rem] p-8">
                        <LoadingCard message="Loading pending bills..." />
                      </div>
                    ) : (
                      <PendingPartialTab
                        outstandingInvoices={outstandingInvoices}
                        onPayInvoice={openPayInvoice}
                        onViewInvoice={openInvoiceView}
                        onViewPDF={openInvoicePdf}
                        onEditInvoice={(invoiceId) => navigate(`/pos?editId=${invoiceId}`, { state: { returnTo: location.pathname + location.search } })}
                        canEdit={['admin', 'owner', 'manager'].includes(String(user?.role || '').toLowerCase())}
                      />
                    )
                  )}

                  {activeTab === 'invoices' && (
                    showLedgerLoading ? (
                      <div className="flex items-center justify-center h-full min-h-[12rem] p-8">
                        <LoadingCard message="Loading ledger data..." />
                      </div>
                    ) : (
                    <InvoicesTab
                      invoices={customerInvoices}
                      outstandingInvoices={outstandingInvoices}
                      dateRange={dateRange}
                      onShowAllDates={() => {
                        setDateRange({ from: '', to: '' })
                        setFilterDraft(prev => ({ ...prev, from: '', to: '' }))
                      }}
                      user={user}
                      onViewInvoice={(invoiceId, inv) => {
                        const target = inv || customerInvoices.find(i => i.id === invoiceId)
                        if (target?.isLegacy) {
                          setSelectedLegacyInvoiceId(target.legacyInvoiceId || target.id)
                          setShowLegacyInvoiceModal(true)
                        } else {
                          setSelectedInvoiceForView(invoiceId)
                          setShowInvoiceModal(true)
                        }
                      }}
                      onViewPDF={async (invoiceId, invoiceRow) => {
                        const target = invoiceRow || customerInvoices.find(i => i.id === invoiceId)
                        // Historical rows never reach the Sales PDF endpoint: their id is a legacy id and can equal a live sale id
                        // in the same tenant. They print through the legacy PDF endpoint with the same A4 renderer.
                        if (target?.isLegacy) {
                          try {
                            await openLegacyInvoicePdf(target.legacyInvoiceId || target.id)
                          } catch (error) {
                            toast.error(await legacyPdfErrorMessage(error, 'Failed to generate the historical invoice PDF'))
                          }
                          return
                        }
                        const saleId = salePdfId(target)
                        if (saleId === undefined) {
                          toast.error('This invoice has no printable sale record')
                          return
                        }
                        try {
                          const pdfBlob = await salesAPI.getInvoicePdf(saleId, { layout: 'full' })
                          const url = window.URL.createObjectURL(pdfBlob)
                          window.open(url, '_blank')
                          setTimeout(() => window.URL.revokeObjectURL(url), 100)
                        } catch (error) {
                          if (!error?._handledByInterceptor) toast.error('Failed to generate PDF')
                        }
                      }}
                      onEditInvoice={(invoiceId) => {
                        navigate(`/pos?editId=${invoiceId}`, { state: { returnTo: location.pathname + location.search } })
                      }}
                      onPayInvoice={(invoiceId) => {
                        setPaymentModalInvoiceId(invoiceId)
                        setShowPaymentModal(true)
                      }}
                      onUnlockInvoice={async (invoiceId) => {
                        setDangerModal({
                          isOpen: true,
                          title: 'Unlock Invoice',
                          message: 'Please provide a reason for unlocking this invoice:',
                          confirmLabel: 'Unlock Invoice',
                          showInput: true,
                          inputPlaceholder: 'Reason for unlocking',
                          onConfirm: async (reason) => {
                            if (!reason?.trim()) {
                              toast.error('Unlock reason is required')
                              return
                            }
                            try {
                              const response = await salesAPI.unlockInvoice(invoiceId, reason)
                              if (response.success) {
                                toast.success('Invoice unlocked successfully!', { id: 'invoice-unlock', duration: 4000 })
                                if (selectedCustomer) {
                                  await loadCustomerData(selectedCustomer.id)
                                }
                              } else {
                                toast.error(response.message || 'Failed to unlock invoice')
                              }
                            } catch (error) {
                              if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to unlock invoice')
                            }
                          }
                        })
                      }}
                      onDeleteInvoice={(invoiceId) => {
                        setDangerModal({
                          isOpen: true,
                          title: 'DELETE INVOICE',
                          message: 'WARNING: This will restore stock and cannot be undone!\n\nAre you sure you want to delete this invoice?',
                          confirmLabel: 'Delete Invoice',
                          requireTypedText: 'DELETE',
                          onConfirm: async () => {
                            try {
                              const response = await salesAPI.deleteSale(invoiceId)
                              if (response.success) {
                                toast.success('Invoice deleted successfully!', { id: 'invoice-delete', duration: 4000 })
                                window.dispatchEvent(new CustomEvent('dataUpdated'))
                                if (selectedCustomer) {
                                  ledgerLoadInProgressRef.current = null
                                  await loadCustomerData(selectedCustomer.id)
                                  await fetchCustomers()
                                }
                              } else {
                                toast.error(response.message || 'Failed to delete invoice')
                              }
                            } catch (error) {
                              if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to delete invoice')
                            }
                          }
                        })
                      }}
                      onReturnInvoice={(invoiceId) => navigate(`/returns/create?saleId=${invoiceId}`, { state: { returnTo: location.pathname + location.search } })}
                    />
                    )
                  )}

                  {activeTab === 'payments' && (
                    showLedgerLoading ? (
                      <div className="flex items-center justify-center h-full min-h-[12rem] p-8">
                        <LoadingCard message="Loading ledger data..." />
                      </div>
                    ) : (
                    <PaymentsTab
                      key={`${user?.tenantId}:${selectedCustomer?.id}`}
                      payments={customerPayments}
                      user={user}
                      onViewReceipt={openReceiptPreviewForPaymentId}
                      onViewLegacyReceipt={openLegacyReceiptPreview}
                      onGenerateReceiptBatch={(paymentIds) => {
                        const ids = currentReceiptSelection(customerPayments, paymentIds)
                        if (ids.length === 0) {
                          toast.error('Select active payments for one receipt. Older Starplus rows print individually.')
                          return
                        }
                        setReceiptPreviewSource('payment')
                        setReceiptPreviewPaymentIds(ids)
                        setShowReceiptPreviewModal(true)
                      }}
                      onEditPayment={(payment) => {
                        setEditingPayment({
                          ...payment,
                          customerId: selectedCustomer?.id,
                          customerName: selectedCustomer?.name
                        })
                      }}
                      onDeletePayment={(payment) => {
                        setDangerModal({
                          isOpen: true,
                          title: 'Cancel payment',
                          message: `Amount: ${formatCurrency(payment.amount)}\nMode: ${payment.method || payment.mode || 'N/A'}\nDate: ${new Date(payment.paymentDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}\n\nThis reverses the payment effects on the invoice and customer balance. The payment stays in history and an Admin can restore it.\n\nCancel this payment?`,
                          confirmLabel: 'Cancel payment',
                          onConfirm: async () => {
                            try {
                              toast.loading('Cancelling payment...', { id: 'delete-payment' })
                              const response = await paymentsAPI.deletePayment(payment.id)
                              if (response?.success) {
                                toast.success('Payment cancelled; history retained', { id: 'delete-payment' })
                                if (selectedCustomer) {
                                  await loadCustomerData(selectedCustomer.id)
                                  await fetchCustomers()
                                  window.dispatchEvent(new CustomEvent('dataUpdated'))
                                }
                              } else {
                                toast.error(response?.message || 'Failed to cancel payment', { id: 'delete-payment' })
                              }
                            } catch (error) {
                              console.error('Error cancelling payment:', error)
                              const errorMsg = error?.response?.data?.message || 'Failed to cancel payment'
                              if (!error?._handledByInterceptor) toast.error(errorMsg, { id: 'delete-payment' })
                            }
                          }
                        })
                      }}
                      onRestorePayment={(payment) => {
                        setDangerModal({
                          isOpen: true,
                          title: 'Restore payment',
                          message: `Amount: ${formatCurrency(payment.amount)}\nMode: ${payment.method || payment.mode || 'N/A'}\nDate: ${new Date(payment.paymentDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}\n\nThis re-applies the full amount to its invoice and recalculates the customer balance. If the amount was entered wrong, choose Edit and correct it first. The action is recorded in the audit log.\n\nRestore this payment?`,
                          confirmLabel: 'Restore payment',
                          onConfirm: async () => {
                            try {
                              toast.loading('Restoring payment...', { id: 'restore-payment' })
                              const response = await paymentsAPI.restorePayment(payment.id)
                              if (response?.success) {
                                toast.success('Payment restored; invoice and customer balance recalculated.', { id: 'restore-payment' })
                                if (selectedCustomer) {
                                  await loadCustomerData(selectedCustomer.id)
                                  await fetchCustomers()
                                  window.dispatchEvent(new CustomEvent('dataUpdated'))
                                }
                              } else {
                                toast.error(response?.message || 'Failed to restore payment', { id: 'restore-payment' })
                              }
                            } catch (error) {
                              console.error('Error restoring payment:', error)
                              const errorMsg = error?.response?.data?.message || 'Failed to restore payment'
                              if (!error?._handledByInterceptor) toast.error(errorMsg, { id: 'restore-payment' })
                            }
                          }
                        })
                      }}
                    />
                    )
                  )}

                  {activeTab === 'reports' && (
                    showLedgerLoading ? (
                      <div className="flex items-center justify-center h-full min-h-[12rem] p-8">
                        <LoadingCard message="Loading ledger data..." />
                      </div>
                    ) : (
                    <ReportsTab
                      customer={selectedCustomer}
                      summary={customerSummary}
                      invoices={customerInvoices}
                      payments={customerPayments}
                      outstandingInvoices={outstandingInvoices}
                      dateRange={dateRange}
                      onPay={openPayInvoice}
                      onViewPDF={openInvoicePdf}
                      onView={openInvoiceView}
                    />
                    )
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Payment Entry Modal */}
      <PaymentEntryModal
        isOpen={showPaymentModal}
        onClose={() => {
          setShowPaymentModal(false)
          resetPaymentForm()
          setPaymentModalInvoiceId(null)
          setPayAllOutstandingMode(false)
        }}
        customer={selectedCustomer}
        invoiceId={paymentModalInvoiceId}
        outstandingInvoices={outstandingInvoices}
        allInvoices={customerInvoices}
        payAllOutstandingMode={payAllOutstandingMode}
        onSubmit={handlePaymentSubmit}
        register={paymentRegister}
        handleSubmit={handlePaymentFormSubmit}
        errors={paymentErrors}
        setValue={setPaymentValue}
        watch={watchPayment}
        loading={paymentLoading}
        settlementAdjustmentsEnabled={settlementAdjustmentsEnabled}
        unconfirmedPayment={unconfirmedPayment?.scope === paymentScope ? unconfirmedPayment : null}
        onRetryPayment={() => { if (!paymentLoadingRef.current && unconfirmedPayment?.scope === paymentScope) executePaymentApi({ savedIntent: unconfirmedPayment }) }}
      />

      {/* Settle Credit Modal — Apply to invoice or Issue refund */}
      {showSettleCreditModal && settleCreditEntry && selectedCustomer && (
        <SettleCreditModal
          isOpen={showSettleCreditModal}
          onClose={() => {
            setShowSettleCreditModal(false)
            setSettleCreditEntry(null)
          }}
          entry={settleCreditEntry}
          customerId={selectedCustomer.id}
          customerName={selectedCustomer.name}
          outstandingInvoices={outstandingInvoices || []}
          onSuccess={async () => {
            setShowSettleCreditModal(false)
            setSettleCreditEntry(null)
            if (selectedCustomer) await loadCustomerData(selectedCustomer.id)
          }}
        />
      )}

      {/* Starplus Historical Invoice Modal */}
      {showLegacyInvoiceModal && selectedLegacyInvoiceId && (
        <LegacyInvoiceDetailModal
          invoiceId={selectedLegacyInvoiceId}
          isOpen={showLegacyInvoiceModal}
          onClose={() => {
            setShowLegacyInvoiceModal(false)
            setSelectedLegacyInvoiceId(null)
          }}
        />
      )}

      {/* Invoice Preview Modal */}
      {showInvoiceModal && selectedInvoiceForView && (
        <InvoicePreviewModal
          saleId={selectedInvoiceForView}
          invoiceNo={customerInvoices.find(inv => inv.id === selectedInvoiceForView)?.invoiceNo}
          onClose={() => {
            setShowInvoiceModal(false)
            setSelectedInvoiceForView(null)
          }}
          onPrint={async () => {
            try {
              const pdfBlob = await salesAPI.getInvoicePdf(selectedInvoiceForView, { layout: 'auto' })
              const url = window.URL.createObjectURL(pdfBlob)
              const printWindow = window.open(url, '_blank')
              if (printWindow) {
                printWindow.onload = () => {
                  printWindow.print()
                }
              }
              setTimeout(() => window.URL.revokeObjectURL(url), 100)
            } catch (error) {
              if (!error?._handledByInterceptor) toast.error('Failed to print invoice')
            }
          }}
        />
      )}

      {/* Payment Receipt Preview Modal (from ledger) */}
      <ReceiptPreviewModal
        paymentIds={receiptPreviewPaymentIds}
        source={receiptPreviewSource}
        isOpen={showReceiptPreviewModal}
        onClose={() => {
          setShowReceiptPreviewModal(false)
          setReceiptPreviewPaymentIds([])
          setReceiptPreviewSource('payment')
        }}
      />

      <EditPaymentModal
        isOpen={!!editingPayment}
        payment={editingPayment}
        outstandingInvoices={outstandingInvoices}
        allInvoices={customerInvoices}
        canSetStatus={isAdminOrOwner(user)}
        onClose={() => setEditingPayment(null)}
        onSaved={async () => {
          setEditingPayment(null)
          if (selectedCustomer?.id) {
            await loadCustomerData(selectedCustomer.id)
            await fetchCustomers()
          }
        }}
      />

      {/* Add Customer Modal */}
      <Modal
        isOpen={showAddCustomerModal}
        onClose={() => {
          setShowAddCustomerModal(false)
          resetCustomerForm()
        }}
        title="Add New Customer"
        size="lg"
      >
        <form
          onSubmit={handleCustomerSubmit((data) => {
            console.log('Customer form submitted with data:', data)
            handleAddCustomer(data)
          }, (errors) => {
            console.log('Customer form validation errors:', errors)
            const errorMessages = Object.values(errors).map(e => e?.message).filter(Boolean)
            if (errorMessages.length > 0) {
              toast.error(errorMessages[0] || 'Please fix the form errors')
            }
          })}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Customer Name <span className="text-red-500">*</span>
              </label>
              <input aria-label="Enter customer name"
                type="text"
                placeholder="Enter customer name"
                className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.name ? 'border-red-500' : 'border-neutral-300'
 }`}
                {...customerRegister('name', { required: 'Customer name is required' })}
              />
              {customerErrors.name && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.name.message}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Phone</label>
              <input aria-label="+971 50 123 4567 or 050 123 4567"
                type="text"
                placeholder="+971 50 123 4567 or 050 123 4567"
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('phone', {
                  validate: (v) => {
                    const s = (v || '').trim()
                    if (!s) return true
                    const uaePhone = /^(\+971|0)(5[0-9]|[1-9])[0-9]{7}$/
                    return uaePhone.test(s.replace(/\s/g, '')) || 'Enter valid UAE phone (+971... or 05X...)'
                  }
                })}
              />
              {customerErrors.phone && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.phone.message}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Email</label>
              <input aria-label="customer@example.com"
                type="email"
                placeholder="customer@example.com"
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('email')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">TRN (15 digits)</label>
              <input aria-label="UAE Tax Registration Number"
                type="text"
                placeholder="UAE Tax Registration Number"
                maxLength={15}
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('trn', {
                  validate: (v) => {
                    const s = (v || '').trim()
                    if (!s) return true
                    return /^\d{15}$/.test(s) || 'TRN must be exactly 15 digits'
                  }
                })}
              />
              {customerErrors.trn && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.trn.message}</p>
              )}
            </div>

            <div className="col-span-2">
              <label className="block text-sm font-medium text-neutral-700 mb-1">Address</label>
              <input aria-label="Full address"
                type="text"
                placeholder="Full address"
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('address')}
              />
            </div>

            <div className="col-span-2">
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Location <span className="text-slate-500 font-normal">(optional)</span>
              </label>
              <input aria-label="Area / landmark (e.g. Mussafah, ICAD)"
                type="text"
                placeholder="Area / landmark (e.g. Mussafah, ICAD)"
                maxLength={200}
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('location')}
              />
            </div>

            {branches.length > 0 && (
              <>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1">
                    Branch {branches.length > 0 && <span className="text-red-500">*</span>}
                  </label>
                  <select aria-label="branch"
                    className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.branchId ? 'border-red-500' : 'border-neutral-300'}`}
                    {...customerRegister('branchId', {
                      required: branches.length > 0 ? 'Branch is required when company has branches' : false,
                      onChange: (e) => {
                        setCustomerValue('branchId', e.target.value)
                        setCustomerValue('routeId', '')
                      }
                    })}
                  >
                    <option value="">Select branch</option>
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                  {customerErrors.branchId && (
                    <p className="mt-1 text-sm text-error-fg">{customerErrors.branchId.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1">
                    Route {addModalBranchId && <span className="text-red-500">*</span>}
                  </label>
                  <select
                    aria-label="Route"
                    className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 disabled:bg-neutral-100 disabled:cursor-not-allowed ${customerErrors.routeId ? 'border-red-500' : 'border-neutral-300'}`}
                    {...customerRegister('routeId', {
                      required: addModalBranchId ? 'Route is required when branch is selected' : false
                    })}
                    disabled={!addModalBranchId}
                  >
                    <option value="">
                      {addModalBranchId ? 'Select route' : 'Select branch first'}
                    </option>
                    {(addModalBranchId ? routes.filter(r => r.branchId === parseInt(addModalBranchId, 10)) : []).map(r => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                  {customerErrors.routeId && (
                    <p className="mt-1 text-sm text-error-fg">{customerErrors.routeId.message}</p>
                  )}
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Credit Limit (AED)</label>
              <input aria-label="0 = unlimited"
                type="number" inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="0 = unlimited"
                className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.creditLimit ? 'border-red-500' : 'border-neutral-300'
 }`}
                {...customerRegister('creditLimit', {
                  valueAsNumber: true,
                  min: { value: 0, message: 'Credit limit must be 0 or greater' }
                })}
              />
              {customerErrors.creditLimit && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.creditLimit.message}</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Payment Terms {(watchCustomer('creditLimit') || 0) > 0 && <span className="text-red-500">*</span>}
              </label>
              <select aria-label="payment terms"
                className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.paymentTerms ? 'border-red-500' : 'border-neutral-300'}`}
                {...customerRegister('paymentTerms', {
                  validate: (v) => {
                    const creditLimit = watchCustomer('creditLimit')
                    const credit = typeof creditLimit === 'number' ? creditLimit : parseFloat(creditLimit) || 0
                    if (credit > 0 && (!v || !String(v).trim())) return 'Payment terms are required when credit limit is set'
                    return true
                  }
                })}
              >
                <option value="">Select payment terms</option>
                <option value="Cash on Delivery">Cash on Delivery</option>
                <option value="Net 7">Net 7</option>
                <option value="Net 15">Net 15</option>
                <option value="Net 30">Net 30</option>
                <option value="Net 60">Net 60</option>
                <option value="Custom">Custom</option>
              </select>
              {customerErrors.paymentTerms && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.paymentTerms.message}</p>
              )}
            </div>
          </div>

          <div className="flex justify-end space-x-3 pt-4 border-t">
            <button
              type="button"
              onClick={() => {
                setShowAddCustomerModal(false)
                resetCustomerForm()
              }}
              className="px-4 py-2 border border-neutral-300 rounded-md text-neutral-700 hover:bg-neutral-50 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={customerLoading || customerLoadingRef.current}
              className="px-4 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors active:bg-primary-800 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
              style={{
                pointerEvents: (customerLoading || customerLoadingRef.current) ? 'none' : 'auto',
                cursor: (customerLoading || customerLoadingRef.current) ? 'not-allowed' : 'pointer',
                position: 'relative',
                zIndex: 10,
                minWidth: '120px'
              }}
            >
              {customerLoading || customerLoadingRef.current ? (
                <span className="flex items-center">
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  Adding...
                </span>
              ) : (
                'Add Customer'
              )}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Customer Modal */}
      <Modal
        isOpen={showEditCustomerModal}
        onClose={() => {
          setShowEditCustomerModal(false)
          setEditingCustomer(null)
          resetCustomerForm()
        }}
        title="Edit Customer"
        size="lg"
      >
        <form
          onSubmit={handleCustomerSubmit((data) => {
            handleEditCustomer(data)
          }, (errors) => {
            const errorMessages = Object.values(errors).map(e => e?.message).filter(Boolean)
            if (errorMessages.length > 0) {
              toast.error(errorMessages[0] || 'Please fix the form errors')
            }
          })}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Customer Name <span className="text-red-500">*</span>
              </label>
              <input aria-label="Enter customer name"
                type="text"
                placeholder="Enter customer name"
                className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.name ? 'border-red-500' : 'border-neutral-300'
 }`}
                {...customerRegister('name', { required: 'Customer name is required' })}
              />
              {customerErrors.name && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.name.message}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Phone</label>
              <input aria-label="+971 50 123 4567 or 050 123 4567"
                type="text"
                placeholder="+971 50 123 4567 or 050 123 4567"
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('phone', {
                  validate: (v) => {
                    const s = (v || '').trim()
                    if (!s) return true
                    const uaePhone = /^(\+971|0)(5[0-9]|[1-9])[0-9]{7}$/
                    return uaePhone.test(s.replace(/\s/g, '')) || 'Enter valid UAE phone (+971... or 05X...)'
                  }
                })}
              />
              {customerErrors.phone && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.phone.message}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Email</label>
              <input aria-label="customer@example.com"
                type="email"
                placeholder="customer@example.com"
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('email')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">TRN (15 digits)</label>
              <input aria-label="UAE Tax Registration Number"
                type="text"
                placeholder="UAE Tax Registration Number"
                maxLength={15}
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('trn', {
                  validate: (v) => {
                    const s = (v || '').trim()
                    if (!s) return true
                    return /^\d{15}$/.test(s) || 'TRN must be exactly 15 digits'
                  }
                })}
              />
              {customerErrors.trn && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.trn.message}</p>
              )}
            </div>

            <div className="col-span-2">
              <label className="block text-sm font-medium text-neutral-700 mb-1">Address</label>
              <input aria-label="Full address"
                type="text"
                placeholder="Full address"
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('address')}
              />
            </div>

            <div className="col-span-2">
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Location <span className="text-slate-500 font-normal">(optional)</span>
              </label>
              <input aria-label="Area / landmark (e.g. Mussafah, ICAD)"
                type="text"
                placeholder="Area / landmark (e.g. Mussafah, ICAD)"
                maxLength={200}
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                {...customerRegister('location')}
              />
            </div>

            {branches.length > 0 && (
              <>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1">Branch</label>
                  <select aria-label="branches"
                    className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    {...(function () {
                      const r = customerRegister('branchId')
                      return {
                        ...r,
                        onChange: (e) => {
                          r.onChange(e)
                          setCustomerValue('routeId', '')
                        }
                      }
                    })()}
                  >
                    <option value="">All branches</option>
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1">Route</label>
                  <select aria-label="Route"
                    className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 disabled:bg-neutral-100 disabled:cursor-not-allowed"
                    {...customerRegister('routeId')}
                    disabled={!watchCustomer('branchId')}
                  >
                    <option value="">
                      {watchCustomer('branchId') ? 'All routes' : 'Select branch first'}
                    </option>
                    {(watchCustomer('branchId') ? routes.filter(r => r.branchId === parseInt(watchCustomer('branchId'), 10)) : []).map(r => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">Credit Limit (AED)</label>
              <input aria-label="0 = unlimited"
                type="number" inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="0 = unlimited"
                className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.creditLimit ? 'border-red-500' : 'border-neutral-300'
 }`}
                {...customerRegister('creditLimit', {
                  valueAsNumber: true,
                  min: { value: 0, message: 'Credit limit must be 0 or greater' }
                })}
              />
              {customerErrors.creditLimit && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.creditLimit.message}</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Payment Terms {(watchCustomer('creditLimit') || 0) > 0 && <span className="text-red-500">*</span>}
              </label>
              <select aria-label="payment terms"
                className={`w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${customerErrors.paymentTerms ? 'border-red-500' : 'border-neutral-300'}`}
                {...customerRegister('paymentTerms', {
                  validate: (v) => {
                    const creditLimit = watchCustomer('creditLimit')
                    const credit = typeof creditLimit === 'number' ? creditLimit : parseFloat(creditLimit) || 0
                    if (credit > 0 && (!v || !String(v).trim())) return 'Payment terms are required when credit limit is set'
                    return true
                  }
                })}
              >
                <option value="">Select payment terms</option>
                <option value="Cash on Delivery">Cash on Delivery</option>
                <option value="Net 7">Net 7</option>
                <option value="Net 15">Net 15</option>
                <option value="Net 30">Net 30</option>
                <option value="Net 60">Net 60</option>
                <option value="Custom">Custom</option>
              </select>
              {customerErrors.paymentTerms && (
                <p className="mt-1 text-sm text-error-fg">{customerErrors.paymentTerms.message}</p>
              )}
            </div>
          </div>

          <div className="flex justify-end space-x-3 pt-4 border-t">
            <button
              type="button"
              onClick={() => {
                setShowEditCustomerModal(false)
                setEditingCustomer(null)
                resetCustomerForm()
              }}
              className="px-4 py-2 border border-neutral-300 rounded-md text-neutral-700 hover:bg-neutral-50 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={customerLoading || customerLoadingRef.current}
              className="px-4 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {customerLoading || customerLoadingRef.current ? (
                <span className="flex items-center">
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  Updating...
                </span>
              ) : (
                'Update Customer'
              )}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDangerModal
        isOpen={dangerModal.isOpen}
        title={dangerModal.title}
        message={dangerModal.message}
        confirmLabel={dangerModal.confirmLabel}
        requireTypedText={dangerModal.requireTypedText}
        showInput={dangerModal.showInput}
        inputPlaceholder={dangerModal.inputPlaceholder}
        defaultValue={dangerModal.defaultValue}
        inputType={dangerModal.inputType}
        onConfirm={dangerModal.onConfirm}
        onClose={() => setDangerModal(prev => ({ ...prev, isOpen: false }))}
      />

      <ConfirmDangerModal
        isOpen={duplicateCheckModal.isOpen}
        title="Possible Duplicate Customer"
        message={duplicateCheckModal.message}
        confirmLabel="Yes, add anyway"
        onConfirm={() => {
          if (duplicateCheckModal.customerData) {
            doCreateCustomer(duplicateCheckModal.customerData)
            setDuplicateCheckModal({ isOpen: false, message: '', customerData: null })
          }
        }}
        onClose={() => setDuplicateCheckModal({ isOpen: false, message: '', customerData: null })}
      />

      <ConfirmDangerModal
        isOpen={duplicatePaymentModal.isOpen}
        title="Possible Duplicate Payment"
        message={`A payment of ${formatCurrency(duplicatePaymentModal.amount)} was already recorded for this customer today${duplicatePaymentModal.earlier ? ` (${duplicatePaymentModal.earlier})` : ''}. Record another payment anyway?`}
        confirmLabel="Yes, Record Another"
        onConfirm={async () => {
          if (pendingPaymentRef.current) {
            const command = pendingPaymentRef.current
            setDuplicatePaymentModal({ isOpen: false })
            pendingPaymentRef.current = null
            await executePaymentApi(command)
          }
        }}
        onClose={() => {
          setDuplicatePaymentModal({ isOpen: false })
          pendingPaymentRef.current = null
        }}
      />
    </div>
  )
}

// Settle Credit Modal — Apply to invoice or Issue refund for Credit Issued returns
const SettleCreditModal = ({ isOpen, onClose, entry, customerId, customerName, outstandingInvoices, onSuccess }) => {
  const [creditNote, setCreditNote] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applySaleId, setApplySaleId] = useState('')
  const [amountToApply, setAmountToApply] = useState('')
  const [actionLoading, setActionLoading] = useState(false)
  const [showRefundConfirm, setShowRefundConfirm] = useState(false)

  useEffect(() => {
    if (!isOpen || !customerId || !entry?.returnId) return
    let cancelled = false
    const run = async () => {
      setLoading(true)
      try {
        const res = await returnsAPI.getCreditNotes({ customerId })
        const list = (res?.success && res?.data) ? res.data : []
        const cn = list.find(c => (c.linkedReturnId ?? c.LinkedReturnId) === entry.returnId)
        if (!cancelled) {
          if (!cn) {
            toast.error('Credit note not found for this return.')
            onClose()
            return
          }
          setCreditNote(cn)
          setApplySaleId('')
          setAmountToApply('')
        }
      } catch (e) {
        if (!cancelled) toast.error(e?.response?.data?.message || 'Failed to load credit note')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    run()
    return () => { cancelled = true }
  }, [isOpen, customerId, entry?.returnId, onClose])

  const remaining = creditNote ? (Number(creditNote.amount ?? creditNote.Amount) || 0) - (Number(creditNote.appliedAmount ?? creditNote.AppliedAmount) || 0) : 0
  const handleApply = async () => {
    const saleId = parseInt(applySaleId, 10)
    const amount = parseFloat(amountToApply)
    if (!creditNote || !saleId || amount <= 0 || amount > remaining) {
      toast.error('Select an invoice and enter a valid amount.')
      return
    }
    setActionLoading(true)
    try {
      const res = await returnsAPI.applyCreditNote(creditNote.id ?? creditNote.Id, { saleId, amountToApply: amount })
      if (res?.success !== false) {
        toast.success('Credit applied to invoice successfully.')
        onSuccess()
      } else {
        toast.error(res?.message || 'Failed to apply credit')
      }
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Failed to apply credit')
    } finally {
      setActionLoading(false)
    }
  }
  const handleRefundClick = () => {
    if (!creditNote || remaining <= 0) return
    setShowRefundConfirm(true)
  }

  const handleRefundConfirm = async () => {
    if (!creditNote || remaining <= 0) return
    setShowRefundConfirm(false)
    setActionLoading(true)
    try {
      const res = await returnsAPI.refundCreditNote(creditNote.id ?? creditNote.Id)
      if (res?.success !== false) {
        toast.success('Refund issued successfully.')
        onSuccess()
      } else {
        toast.error(res?.message || 'Failed to issue refund')
      }
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Failed to issue refund')
    } finally {
      setActionLoading(false)
    }
  }

  if (!isOpen) return null
  return (
    <>
    <Modal isOpen={isOpen} onClose={onClose} title="Settle Credit" size="md">
      {loading ? (
        <LoadingSkeleton variant="line" count={3} label="Loading credit note" />
      ) : creditNote ? (
        <div className="space-y-4">
          <p className="text-sm text-neutral-600">
            Return <strong>{entry.reference || entry.returnId}</strong> · Credit: <strong>{remaining.toFixed(2)} AED</strong> remaining
          </p>
          <div className="border-t pt-4">
            <p className="text-sm font-medium text-neutral-700 mb-2">Apply to invoice</p>
            <select aria-label="invoice"
              value={applySaleId}
              onChange={(e) => setApplySaleId(e.target.value)}
              className="w-full px-3 py-2 border border-neutral-300 rounded-md text-sm mb-2"
            >
              <option value="">Select invoice</option>
              {(outstandingInvoices || []).filter(inv => (Number(inv.grandTotal) || 0) > 0).map(inv => (
                <option key={inv.id ?? inv.Id} value={inv.id ?? inv.Id}>
                  {inv.invoiceNo ?? inv.InvoiceNo} — {(inv.grandTotal ?? inv.GrandTotal ?? 0).toFixed(2)} AED
                </option>
              ))}
            </select>
            {(outstandingInvoices || []).length === 0 && (
              <p className="text-xs text-warning-fg mb-2">
                This customer has no outstanding invoices. Use <strong>Issue refund</strong> below to settle the credit in cash.
              </p>
            )}
            <input aria-label="Amount to apply"
              type="number" inputMode="decimal"
              min="0.01"
              step="0.01"
              max={remaining}
              value={amountToApply}
              onChange={(e) => setAmountToApply(e.target.value)}
              placeholder="Amount to apply"
              className="w-full px-3 py-2 border border-neutral-300 rounded-md text-sm mb-2"
            />
            <button
              type="button"
              onClick={handleApply}
              disabled={actionLoading || !applySaleId || !amountToApply}
              className="inline-flex items-center px-3 py-2 bg-primary-600 text-white text-sm font-medium rounded hover:bg-primary-700 disabled:opacity-50"
            >
              {actionLoading ? 'Applying...' : 'Apply to invoice'}
            </button>
          </div>
          <div className="border-t pt-4">
            <p className="text-sm font-medium text-neutral-700 mb-2">Issue refund</p>
            <button
              type="button"
              onClick={handleRefundClick}
              disabled={actionLoading || remaining <= 0}
              className="inline-flex items-center px-3 py-2 bg-warning-fg text-white text-sm font-medium rounded hover:bg-warning-fg disabled:opacity-50"
            >
              {actionLoading ? 'Processing...' : `Issue refund (${remaining.toFixed(2)} AED)`}
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
    <ConfirmDangerModal
      isOpen={showRefundConfirm}
      onClose={() => setShowRefundConfirm(false)}
      onConfirm={handleRefundConfirm}
      title="Issue cash refund"
      message={remaining > 0 ? `Issue cash refund of ${remaining.toFixed(2)} AED for this credit?` : ''}
      confirmLabel="Issue refund"
    />
    </>
  )
}

// Ledger Statement Tab Component - Tally Style Redesign
// CRITICAL: Define default filters OUTSIDE component to prevent TDZ errors
const DEFAULT_LEDGER_FILTERS = { statusFilterValue: 'all', typeFilterValue: 'all' }

// Constants already defined at top of file - do not redefine here

const LedgerStatementTab = ({ ledgerEntries, customer, onExportExcel, onGeneratePDF, onShareWhatsApp, onPrintPreview, onDeleteReturn, onSettleCredit, onViewReceipt, onViewLegacyReceipt, filters, onFilterChange }) => {
  const navigate = useNavigate()
  const location = useLocation()
  // CRITICAL: Initialize safeFilters FIRST before any other code to prevent TDZ errors
  // Use constant property name to prevent minifier from creating 'st' from filters.status
  const hasFilters = filters && typeof filters === 'object'
  const filterStatusValue = (hasFilters && Object.prototype.hasOwnProperty.call(filters, STATUS_PROP)) ? filters[STATUS_PROP] : 'all'
  const filterTypeValue = (hasFilters && Object.prototype.hasOwnProperty.call(filters, TYPE_PROP)) ? filters[TYPE_PROP] : 'all'
  const safeFilters = { statusFilterValue: filterStatusValue, typeFilterValue: filterTypeValue }
  const safeOnFilterChange = onFilterChange || (() => {})
  
  const [displayLimit, setDisplayLimit] = React.useState(100) // Show first 100 entries by default
  const INITIAL_DISPLAY_LIMIT = 100
  const LOAD_MORE_INCREMENT = 100

  // Paginated entries
  const displayedEntries = React.useMemo(() => {
    return ledgerEntries.slice(0, displayLimit)
  }, [ledgerEntries, displayLimit])

  const hasMore = ledgerEntries.length > displayLimit
  const handleLoadMore = () => {
    setDisplayLimit(prev => prev + LOAD_MORE_INCREMENT)
  }

  // Always use the LAST entry of the full ledger (not paginated) for true closing balance
  const lastEntryBalance = ledgerEntries.length > 0
    ? ledgerEntries[ledgerEntries.length - 1].balance
    : (customer?.balance ?? customer?.pendingBalance ?? 0)
  const closingBalance = Number(lastEntryBalance) || 0
  // Totals for summary cards and closing balance footer:
  // - Total Sales (debit) should only include invoice/sale rows
  // - Payments Received (credit) should only include payment rows
  const totalDebit = ledgerEntries.reduce(
    (sum, e) => sum + ((e.type === 'Invoice' || e.type === 'Sale') ? (Number(e.debit) || 0) : 0),
    0
  )
  const totalCredit = ledgerEntries.reduce(
    (sum, e) => sum + (e.type === 'Payment' ? (Number(e.credit) || 0) : 0),
    0
  )

  const downloadReturnPdf = async (entry) => {
    try {
      const blob = await returnsAPI.getReturnBillPdf(entry.returnId ?? entry.ReturnId)
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Return_${entry.reference || entry.returnId || entry.ReturnId}_${localDateString(new Date())}.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
      toast.success('Return bill PDF downloaded')
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Failed to generate PDF')
    }
  }
  const entryMenu = (entry) => {
    const saleId = entry.saleId ?? entry.SaleId
    const legacyPaymentId = entry.legacyPaymentId ?? entry.LegacyPaymentId
    const paymentId = entry.paymentId ?? entry.PaymentId
    const returnId = entry.returnId ?? entry.ReturnId
    const ledgerPay = entry.type === 'Payment' && paymentId ? paymentFromCustomerLedgerEntry(entry) : null
    return [
      { label: 'Create return for this bill', icon: RotateCcw, hidden: !((entry.type === 'Sale' || entry.type === 'Invoice') && saleId), onClick: () => navigate(`/returns/create?saleId=${saleId}`, { state: { returnTo: location.pathname + location.search } }) },
      { label: 'Print Starplus receipt', icon: Printer, hidden: !(entry.type === 'Payment' && (entry.isLegacy || entry.LegacyPaymentId) && legacyPaymentId && onViewLegacyReceipt), onClick: () => onViewLegacyReceipt(legacyPaymentId) },
      { label: 'Print payment receipt', icon: Printer, hidden: !(entry.type === 'Payment' && !(entry.isLegacy || entry.LegacyPaymentId) && paymentId && onViewReceipt && !(ledgerPay && !canReceivePaymentReceipt(ledgerPay))), onClick: () => onViewReceipt(paymentId) },
      { label: 'Return bill PDF', icon: FileText, hidden: !(entry.type === 'Sale Return' && returnId), onClick: () => downloadReturnPdf(entry) },
      { label: 'Apply credit or refund', icon: CreditCard, hidden: !(entry.type === 'Sale Return' && returnId && (entry.status === 'Credit Issued' || entry.status === 'CreditIssued') && onSettleCredit), onClick: () => onSettleCredit(entry) },
      { label: 'Delete this return', icon: Trash2, danger: true, separatorBefore: true, hidden: !(entry.type === 'Sale Return' && returnId && onDeleteReturn), onClick: () => onDeleteReturn(returnId) },
    ]
  }
  const hasMenu = (entry) => entryMenu(entry).some((i) => !i.hidden)
  const statusVariant = (st) => (st === 'Paid' ? 'success' : st === 'Unpaid' ? 'error' : st === 'Partial' ? 'warning' : 'neutral')
  const fmt2 = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const rows = displayedEntries.map((entry, idx) => ({ ...entry, __key: idx }))
  const columns = [
    { key: 'particulars', label: 'Particulars', mobile: 'title', render: (entry) => (
      <div className="min-w-0">
        <div className="truncate text-text-primary">{entry.type}{entry.reference ? ` · ${entry.reference}` : ''}</div>
        <div className="mt-0.5 hidden items-center gap-2 md:flex">
          {entry[STATUS_PROP] && entry[STATUS_PROP] !== '-' && <Badge plain variant={statusVariant(entry[STATUS_PROP])}>{entry[STATUS_PROP]}</Badge>}
          {entry.paymentMode && <span className="text-[13px] text-neutral-500">{entry.paymentMode}</span>}
        </div>
      </div>
    ) },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (entry) => [new Date(entry.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }), entry[STATUS_PROP] && entry[STATUS_PROP] !== '-' ? entry[STATUS_PROP] : null, entry.paymentMode].filter(Boolean).join(' · ') },
    { key: 'date', label: 'Date', mobile: 'hidden', render: (entry) => <span className="whitespace-nowrap text-neutral-600" title={new Date(entry.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}>{new Date(entry.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span> },
    { key: 'debit', label: 'Debit', align: 'right', mobile: 'hidden', render: (entry) => (Number(entry.debit) > 0 ? <span className="tabular-nums">{fmt2(entry.debit)}</span> : null) },
    { key: 'credit', label: 'Credit', align: 'right', mobile: 'hidden', render: (entry) => (Number(entry.credit) > 0 ? <span className="tabular-nums">{fmt2(entry.credit)}</span> : null) },
    { key: 'movement', label: 'Amount', mobile: 'trailing', desktop: false, render: (entry) => {
      const d = Number(entry.debit) || 0
      const c = Number(entry.credit) || 0
      return <span className="tabular-nums">{d > 0 ? `+${fmt2(d)}` : c > 0 ? `−${fmt2(c)}` : '0.00'}</span>
    } },
    { key: 'balance', label: 'Balance', align: 'right', mobile: 'trailingSub', render: (entry) => {
      const bal = Number(entry.balance) || 0
      return <span className="text-[13px] tabular-nums text-neutral-500 md:text-[14px] md:font-semibold md:text-text-primary"><span className="md:hidden">bal </span>{bal === 0 ? '0.00' : `${bal < 0 ? '-' : ''}${fmt2(Math.abs(bal))}`}</span>
    } },
  ]

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <StatStrip
        items={[
          { label: 'Total billed', value: <Money value={Number(totalDebit) || 0} /> },
          { label: 'Total received', value: <Money value={Number(totalCredit) || 0} />, tone: Number(totalCredit) > 0.005 ? 'positive' : undefined },
          { label: 'Period net', value: <Money value={(Number(totalDebit) || 0) - (Number(totalCredit) || 0)} /> },
          { label: (Number(closingBalance) || 0) > 0 ? 'Closing balance · owes' : (Number(closingBalance) || 0) < 0 ? 'Closing balance · we owe' : 'Closing balance', value: <Money value={Math.abs(Number(closingBalance) || 0)} kind={(Number(closingBalance) || 0) < 0 ? 'credit' : 'due'} /> },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label="Filter by status"
          idleValue="all"
          value={safeFilters.statusFilterValue || 'all'}
          onChange={(v) => safeOnFilterChange('status', v)}
          options={[{ value: 'all', label: 'All status' }, { value: 'paid', label: 'Paid' }, { value: 'partial', label: 'Partial' }, { value: 'unpaid', label: 'Unpaid' }]}
        />
        <FilterSelect
          label="Filter by type"
          idleValue="all"
          value={safeFilters.typeFilterValue || 'all'}
          onChange={(v) => safeOnFilterChange('type', v)}
          options={[{ value: 'all', label: 'All types' }, { value: 'Invoice', label: 'Invoices' }, { value: 'Payment', label: 'Payments' }, { value: 'Sale Return', label: 'Returns' }]}
        />
        <span className="ms-auto hidden text-[13px] text-neutral-500 sm:inline">{displayedEntries.length} of {ledgerEntries.length} entries</span>
        <OverflowMenu
          label="Statement actions"
          items={[
            { label: 'Print preview', icon: Eye, onClick: onPrintPreview },
            { label: 'Export to Excel', icon: FileText, onClick: onExportExcel },
            { label: 'Download PDF statement', icon: Printer, onClick: onGeneratePDF },
            { label: 'Share on WhatsApp', icon: Send, onClick: onShareWhatsApp },
          ]}
        />
      </div>

      <ModernTable
        mobileCards
        caption="Ledger statement"
        data={rows}
        rowKey="__key"
        columns={columns}
        actions={(entry) => (hasMenu(entry) ? <RowMenu label={`Actions for ${entry.type} ${entry.reference || ''}`} items={entryMenu(entry)} /> : null)}
        mobileActions={(entry) => (hasMenu(entry) ? <RowMenu label={`Actions for ${entry.type} ${entry.reference || ''}`} items={entryMenu(entry)} /> : <span className="inline-block w-10" aria-hidden />)}
        emptyTitle="No transactions found"
        footer={ledgerEntries.length > 0 ? (
          <span className="flex flex-wrap justify-between gap-2"><span>Closing / totals</span><span className="tabular-nums">Debit {fmt2(totalDebit || 0)} · Credit {fmt2(totalCredit || 0)} · Balance {Number(closingBalance || 0) === 0 ? '0.00' : `${closingBalance < 0 ? '-' : ''}${fmt2(Math.abs(Number(closingBalance)))}`}</span></span>
        ) : null}
      />

      {hasMore && (
        <div className="flex flex-col items-center gap-1">
          <button type="button" onClick={handleLoadMore} className="btn btn-secondary">Load more ({ledgerEntries.length - displayLimit} remaining)</button>
          <p className="text-[13px] text-neutral-500">Showing {displayLimit} of {ledgerEntries.length} entries</p>
        </div>
      )}
    </div>
  )
}


// Invoices Tab Component
const InvoicesTab = ({ invoices, outstandingInvoices, dateRange, onShowAllDates, user, onViewInvoice, onViewPDF, onEditInvoice, onPayInvoice, onUnlockInvoice, onDeleteInvoice, onReturnInvoice }) => {
  const [currentPage, setCurrentPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(20)

  React.useEffect(() => {
    setCurrentPage(1)
  }, [invoices?.length, dateRange?.from, dateRange?.to])
  const isAdmin = user?.role?.toLowerCase() === 'admin' || user?.role?.toLowerCase() === 'owner'
  const canEdit = user?.role?.toLowerCase() === 'admin' || user?.role?.toLowerCase() === 'owner' // Admin and Owner can edit

  // Sort by date descending (latest first), then by id descending for stable order
  const sortedInvoices = React.useMemo(() => {
    return [...(invoices || [])].sort((a, b) => {
      const dA = new Date(a.invoiceDate || a.date || 0).getTime()
      const dB = new Date(b.invoiceDate || b.date || 0).getTime()
      if (dB !== dA) return dB - dA
      return (b.id ?? 0) - (a.id ?? 0)
    })
  }, [invoices])

  const totalCount = sortedInvoices.length
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const paginatedInvoices = React.useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return sortedInvoices.slice(start, start + pageSize)
  }, [sortedInvoices, currentPage, pageSize])

  const getStatusColor = (status) => statusTone(status, 'invoice')

  const getStatusIcon = (status) => {
    switch (status?.toLowerCase()) {
      case 'paid': return <CheckCircle className="h-3.5 w-3.5 text-success-fg inline-block mr-1" aria-hidden />
      case 'partial': return <Clock className="h-3.5 w-3.5 text-yellow-600 inline-block mr-1" aria-hidden />
      case 'pending': return <XCircle className="h-3.5 w-3.5 text-error-fg inline-block mr-1" aria-hidden />
      default: return <Clock className="h-3.5 w-3.5 text-neutral-500 inline-block mr-1" aria-hidden />
    }
  }

  // Calculate days overdue for unpaid invoices
  const getDaysOverdue = (invoice) => {
    if (!invoice || invoice.paymentStatus === 'Paid') return null
    const paidAmount = invoice.paidAmount ?? 0
    const grandTotal = invoice.grandTotal || invoice.total || 0
    if (paidAmount >= grandTotal) return null // Fully paid
    
    const invoiceDate = new Date(invoice.invoiceDate || invoice.date || invoice.dueDate)
    const dueDate = invoice.dueDate ? new Date(invoice.dueDate) : new Date(invoiceDate.getTime() + (30 * 24 * 60 * 60 * 1000)) // Default 30 days
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    dueDate.setHours(0, 0, 0, 0)
    const daysDiff = Math.floor((today - dueDate) / (1000 * 60 * 60 * 24))
    return daysDiff > 0 ? daysDiff : null
  }

  const getAgingBadge = (daysOverdue) => {
    if (!daysOverdue || daysOverdue <= 0) return null
    let color = 'bg-yellow-100 text-yellow-800'
    let text = `${daysOverdue} days overdue`
    if (daysOverdue >= 90) {
      color = 'bg-red-100 text-red-800'
      text = `${daysOverdue} days overdue (Critical)`
    } else if (daysOverdue >= 60) {
      color = 'bg-slate-50 text-slate-700'
      text = `${daysOverdue} days overdue`
    } else if (daysOverdue >= 30) {
      color = 'bg-yellow-100 text-yellow-800'
      text = `${daysOverdue} days overdue`
    }
    return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${color} ml-2`} title={text}>{text}</span>
  }

  const { totalInvoices, totalPaid, totalPending } = invoiceBillTotals(sortedInvoices)

  const shape = (invoice) => {
    const paidAmount = invoice.paidAmount ?? 0
    const grandTotal = invoice.grandTotal || invoice.total || 0
    const returnedAmount = Number(invoice.returnedAmount) || 0
    const balance = Math.max(0, grandTotal - paidAmount - returnedAmount)
    const invoiceStatus = invoice.paymentStatus || (balance === 0 ? 'Paid' : paidAmount > 0 ? 'Partial' : 'Pending')
    const no = invoice.invoiceNo || invoice.invoiceNumber || invoice.legacyInvoiceNumber || `#${invoice.id}`
    return { paidAmount, grandTotal, balance, invoiceStatus, no }
  }
  const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
  const menu = (invoice) => [
    { label: 'View invoice', icon: Eye, onClick: () => onViewInvoice(invoice.id, invoice) },
    { label: 'Print / PDF', icon: FileText, onClick: () => onViewPDF(invoice.id, invoice) },
    { label: 'Edit bill', icon: Edit, hidden: !(canEdit && onEditInvoice && !invoice.isLegacy && !invoice.isLocked), onClick: () => onEditInvoice(invoice.id) },
    { label: 'Create return', icon: RotateCcw, hidden: !(onReturnInvoice && !invoice.isLegacy), onClick: () => onReturnInvoice(invoice.id) },
    { label: 'Unlock (admin)', icon: Unlock, hidden: !(isAdmin && invoice.isLocked && onUnlockInvoice), onClick: () => onUnlockInvoice(invoice.id) },
    { label: 'Delete (admin)', icon: Trash2, danger: true, separatorBefore: true, hidden: !(isAdmin && onDeleteInvoice && !invoice.isLegacy), onClick: () => onDeleteInvoice(invoice.id) },
  ]
  const statusBadge = (invoice) => {
    const { invoiceStatus } = shape(invoice)
    const days = getDaysOverdue(invoice)
    if (days) return <Badge plain variant="error">{days} days overdue</Badge>
    const kind = statusTone(invoiceStatus, 'invoice')
    const variant = /success/.test(kind) ? 'success' : /error/.test(kind) ? 'error' : /warning/.test(kind) ? 'warning' : 'neutral'
    return <Badge plain variant={variant}>{statusLabel(invoiceStatus)}</Badge>
  }
  const columns = [
    { key: 'no', label: 'Invoice', mobile: 'title', render: (invoice) => (
      <span className="inline-flex items-center gap-1.5">
        <span className="font-medium text-text-primary">{shape(invoice).no}</span>
        {invoice.isLegacy ? <span className="rounded-full bg-neutral-100 px-1.5 py-px text-[11px] font-semibold text-neutral-600" title="Starplus historical bill">S</span> : null}
        {invoice.isLocked ? <span className="rounded-full bg-neutral-100 px-1.5 py-px text-[11px] text-neutral-600" title="Invoice locked after 48 hours">Locked</span> : null}
      </span>
    ) },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (invoice) => <>{fmt(invoice.invoiceDate || invoice.date)}{shape(invoice).balance > 0 ? <span className="text-error-fg"> · due {formatCurrency(shape(invoice).balance)}</span> : null}</> },
    { key: 'date', label: 'Date', mobile: 'hidden', render: (invoice) => <span className="whitespace-nowrap text-neutral-600">{fmt(invoice.invoiceDate || invoice.date)}</span> },
    { key: 'amount', label: 'Amount', align: 'right', mobile: 'trailing', render: (invoice) => <Money value={shape(invoice).grandTotal} className="font-semibold md:font-normal" /> },
    { key: 'paid', label: 'Paid', align: 'right', mobile: 'hidden', hideBelow: 'lg', render: (invoice) => <Money value={shape(invoice).paidAmount} kind="paid" /> },
    { key: 'balance', label: 'Balance', align: 'right', mobile: 'hidden', render: (invoice) => <Money value={shape(invoice).balance} kind="due" className={shape(invoice).balance > 0 ? 'font-semibold' : ''} /> },
    { key: 'status', label: 'Status', mobile: 'trailingSub', render: statusBadge },
  ]
  const payButton = (invoice, small) => (shape(invoice).balance > 0 && onPayInvoice ? (
    <button type="button" onClick={() => onPayInvoice(invoice.isLegacy ? -invoice.id : invoice.id)} className={`btn btn-primary px-3.5 text-[13px] ${small ? '!min-h-[36px]' : 'min-h-[32px] max-xl:min-h-[40px]'}`} aria-label={`Pay invoice ${shape(invoice).no}`}>Pay</button>
  ) : null)

  return (
    <div className="flex w-full flex-col gap-3">
      {sortedInvoices.length > 0 && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-2xl bg-white px-4 py-3 shadow-card sm:px-5">
          <p className="text-[14px] text-neutral-500">{totalInvoices} invoice{totalInvoices === 1 ? '' : 's'} · paid <span className="font-semibold tabular-nums text-success-fg">{formatCurrency(totalPaid)}</span></p>
          <p className="text-[14px] text-neutral-500">Pending <span className={`ms-1 text-[20px] font-semibold tabular-nums tracking-[-0.02em]`}><Money value={totalPending} kind="due" /></span></p>
        </div>
      )}
      <ModernTable
        mobileCards
        caption="All bills"
        data={paginatedInvoices}
        columns={columns}
        actions={(invoice) => (
          <div className="flex items-center justify-end gap-1">
            {payButton(invoice)}
            <RowMenu label={`More actions for invoice ${shape(invoice).no}`} items={menu(invoice)} />
          </div>
        )}
        mobileActions={(invoice) => (
          <div className="flex items-center gap-1">
            {payButton(invoice, true)}
            <RowMenu label={`More actions for invoice ${shape(invoice).no}`} items={menu(invoice)} />
          </div>
        )}
        currentPage={currentPage}
        totalPages={totalPages}
        onPageChange={setCurrentPage}
        totalCount={totalCount}
        pageSize={pageSize}
        pageSizeOptions={[20, 50, 100]}
        onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1) }}
        emptyTitle={dateRange?.from || dateRange?.to ? 'No invoices in this period' : 'No invoices yet'}
        emptyDescription={outstandingInvoices && outstandingInvoices.length > 0 && onShowAllDates ? `${outstandingInvoices.length} outstanding invoice${outstandingInvoices.length > 1 ? 's' : ''} sit outside the dates you picked.` : undefined}
        emptyAction={outstandingInvoices && outstandingInvoices.length > 0 && onShowAllDates ? { label: 'Show all dates', onClick: onShowAllDates } : undefined}
      />
    </div>
  )
}

// Payments Tab Component
const PaymentsTab = ({ payments, user, onViewReceipt, onViewLegacyReceipt, onEditPayment, onDeletePayment, onRestorePayment, onGenerateReceiptBatch }) => {
  const [selectedPaymentIds, setSelectedPaymentIds] = useState([])
  const [modeFilter, setModeFilter] = useState('ALL')
  const userRole = user?.role?.toLowerCase()
  const canEditDelete = userRole === 'admin' || userRole === 'owner' || userRole === 'manager'
  const canAdminRecover = isAdminOrOwner(user) && !user?.supportReadOnly

  const isVoided = (payment) => String(payment.status ?? payment.Status ?? '').toUpperCase() === 'VOID'
  const isLegacy = (payment) => Boolean(payment.isLegacy ?? payment.IsLegacy)
  const modeOf = (payment) => String(payment.mode ?? payment.Mode ?? 'UNSPECIFIED').toUpperCase()
  const invoiceLabel = (payment) => {
    const legacyNo = payment.legacyInvoiceNumber || payment.legacyInvoiceNo
    if ((isLegacy(payment) || payment.legacyInvoiceId) && (legacyNo || payment.invoiceNo)) {
      return `Invoice #${legacyNo || payment.invoiceNo} (Starplus)`
    }
    return payment.invoiceNo || '—'
  }
  const referenceLabel = (payment) => {
    const reference = String(payment.ref || payment.reference || '').trim()
    if (!reference) return ''
    if (/^Starplus invoice\s+#?\d+$/i.test(reference)) return ''
    return reference.replace(/Starplus invoice\s+#?(\d+)/gi, 'Invoice #$1 (Starplus)')
  }
  const availableModes = [...new Set(payments.map(modeOf))].sort()
  const visiblePayments = modeFilter === 'ALL' ? payments : payments.filter(payment => modeOf(payment) === modeFilter)
  const eligiblePayments = canEditDelete && !user?.supportReadOnly ? payments.filter(canReceivePaymentReceipt) : []
  const visibleEligiblePayments = visiblePayments.filter(canReceivePaymentReceipt)
  const currentSelectedIds = currentReceiptSelection(eligiblePayments, selectedPaymentIds)
  const togglePaymentSelection = (id) => {
    if (!eligiblePayments.some(payment => payment.id === id)) return
    if (!currentSelectedIds.includes(id) && currentSelectedIds.length >= 500) {
      toast.error('Select up to 500 payments per receipt.')
      return
    }
    setSelectedPaymentIds(currentSelectedIds.includes(id) ? currentSelectedIds.filter(value => value !== id) : [...currentSelectedIds, id])
  }
  const toggleSelectAllPayments = () => {
    if (visibleEligiblePayments.length > 500) {
      toast.error('Select up to 500 eligible payments at a time.')
      return
    }
    const visibleIds = visibleEligiblePayments.map(payment => payment.id)
    const allVisibleSelected = visibleIds.every(id => currentSelectedIds.includes(id))
    if (allVisibleSelected) setSelectedPaymentIds(selectedPaymentIds.filter(id => !visibleIds.includes(id)))
    else {
      const nextIds = [...new Set([...currentSelectedIds, ...visibleIds])]
      if (nextIds.length > 500) {
        toast.error('Select up to 500 payments per receipt.')
        return
      }
      setSelectedPaymentIds(nextIds)
    }
  }
  const selectedTotal = eligiblePayments.filter(p => currentSelectedIds.includes(p.id)).reduce((sum, p) => sum + Number(p.amount || 0), 0)

  const canReceipt = (payment) => canEditDelete && !user?.supportReadOnly && canReceivePaymentReceipt(payment)
  const openReceipt = (payment) => {
    if (isLegacy(payment)) { if (canReceiveLegacyReceipt(payment) && onViewLegacyReceipt) onViewLegacyReceipt(payment.id); return }
    if (!canEditDelete || user?.supportReadOnly) return
    if (!canReceivePaymentReceipt(payment)) { toast.error(receiptIneligibilityReason(payment)); return }
    onViewReceipt(payment.id)
  }
  const receiptAvailable = (payment) => (isLegacy(payment) ? Boolean(canReceiveLegacyReceipt(payment) && onViewLegacyReceipt) : canReceipt(payment))
  const menu = (payment) => {
    if (isLegacy(payment)) return [{ label: 'Print Starplus receipt', icon: Printer, hidden: !receiptAvailable(payment), onClick: () => openReceipt(payment) }]
    if (isVoided(payment)) {
      return [
        { label: 'Restore payment', icon: RotateCcw, hidden: !(canAdminRecover && onRestorePayment), onClick: () => onRestorePayment(payment) },
        { label: 'Edit cancelled payment', icon: Edit, hidden: !(canAdminRecover && onEditPayment), onClick: () => onEditPayment(payment) },
      ]
    }
    return [
      { label: 'Receipt', icon: Printer, disabled: !receiptAvailable(payment), onClick: () => openReceipt(payment) },
      { label: 'Edit payment', icon: Edit, hidden: !(canEditDelete && !user?.supportReadOnly && onEditPayment), onClick: () => onEditPayment(payment) },
      { label: 'Cancel payment', icon: Trash2, danger: true, separatorBefore: true, hidden: !(canEditDelete && !user?.supportReadOnly && onDeletePayment), onClick: () => onDeletePayment(payment) },
    ]
  }
  const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  const columns = [
    ...(onGenerateReceiptBatch ? [{
      key: 'select', label: 'Select', mobile: 'leading', width: '3rem', render: (payment) => (
        <input
          type="checkbox"
          checked={currentSelectedIds.includes(payment.id)}
          disabled={!canReceipt(payment)}
          aria-label={isLegacy(payment) ? `Starplus payment ${payment.id} prints from its own receipt button` : `Select payment ${payment.id} for receipt`}
          title={isLegacy(payment) ? 'Starplus legacy receipt, use the row menu' : undefined}
          onChange={() => togglePaymentSelection(payment.id)}
          onClick={(e) => e.stopPropagation()}
          className="h-[18px] w-[18px] rounded border-neutral-300"
        />
      ),
    }] : []),
    { key: 'invoice', label: 'Invoice', mobile: 'title', render: (payment) => (
      <div className="min-w-0">
        <div className="truncate text-text-primary">{invoiceLabel(payment)}</div>
        {referenceLabel(payment) && <div className="hidden truncate text-[13px] text-neutral-500 md:block">{referenceLabel(payment)}</div>}
      </div>
    ) },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (payment) => [fmtDate(payment.paymentDate), String(payment.method || payment.mode || '').replace(/_/g, ' ')].filter(Boolean).join(' · ') },
    { key: 'date', label: 'Date', mobile: 'hidden', render: (payment) => <span className="whitespace-nowrap text-neutral-600">{fmtDate(payment.paymentDate)}</span> },
    { key: 'mode', label: 'Mode', mobile: 'trailingSub', render: (payment) => (isVoided(payment)
      ? <Badge plain variant="neutral">Cancelled</Badge>
      : <span className="text-[13px] text-neutral-600 md:text-[14px]">{String(payment.method || payment.mode || '—').replace(/_/g, ' ')}</span>) },
    { key: 'amount', label: 'Amount', align: 'right', mobile: 'trailing', render: (payment) => <Money value={Number(payment.amount || 0)} kind={isVoided(payment) ? undefined : 'paid'} signed={!isVoided(payment)} className={`font-semibold ${isVoided(payment) ? 'text-neutral-500 line-through' : ''}`} /> },
  ]

  return (
    <div className={`flex w-full flex-col gap-3 ${currentSelectedIds.length > 0 ? 'pb-24' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        {visibleEligiblePayments.length > 0 && (
          <FilterChip active={visibleEligiblePayments.every((payment) => currentSelectedIds.includes(payment.id))} onClick={toggleSelectAllPayments}>
            {visibleEligiblePayments.every((payment) => currentSelectedIds.includes(payment.id)) ? 'Clear selection' : `Select all shown (${visibleEligiblePayments.length})`}
          </FilterChip>
        )}
        {availableModes.length > 1 && (
          <FilterSelect
            label="Filter payments by mode"
            idleValue="ALL"
            value={modeFilter}
            onChange={setModeFilter}
            options={[{ value: 'ALL', label: 'All modes' }, ...availableModes.map((mode) => ({ value: mode, label: String(mode).replace(/_/g, ' ') }))]}
          />
        )}
        <p className="text-[13px] text-neutral-500">Tick payments to print one combined receipt (up to 500). Older Starplus payments print on their own.</p>
      </div>

      <ModernTable
        mobileCards
        caption="Payments received"
        data={visiblePayments}
        rowKey={(payment) => `${isLegacy(payment) ? 'legacy' : 'payment'}:${payment.id}`}
        columns={columns}
        actions={(payment) => (
          <div className="flex items-center justify-end gap-1">
            {!isVoided(payment) && receiptAvailable(payment) && (
              <button type="button" onClick={() => openReceipt(payment)} className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" title={isLegacy(payment) ? 'Print the preserved Starplus receipt' : 'Preview payment receipt'}>Receipt</button>
            )}
            {menu(payment).some((i) => !i.hidden) && <RowMenu label={`More actions for payment ${payment.id}`} items={menu(payment)} />}
          </div>
        )}
        mobileActions={(payment) => (menu(payment).some((i) => !i.hidden) ? <RowMenu label={`Actions for payment ${payment.id}`} items={menu(payment)} /> : null)}
        emptyTitle={payments.length === 0 ? 'No payments yet' : 'No payments match this mode'}
      />

      {onGenerateReceiptBatch && currentSelectedIds.length > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(var(--hb-bottom-nav-h)+0.75rem)] z-40 rounded-2xl bg-white/80 px-4 py-3 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.35)] backdrop-blur-xl md:left-[calc(var(--hb-nav-w)+1.5rem)] md:right-6 md:bottom-5">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <span className="text-[14px] font-semibold text-text-primary">
              {currentSelectedIds.length} payment{currentSelectedIds.length === 1 ? '' : 's'} selected · {formatCurrency(selectedTotal)}
            </span>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setSelectedPaymentIds([])} className="btn btn-secondary">Cancel</button>
              <button type="button" onClick={() => onGenerateReceiptBatch(currentSelectedIds)} className="btn btn-primary">
                <Printer className="h-4 w-4" aria-hidden /> Combined receipt ({currentSelectedIds.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}


// Pending & Partial Tab — every unpaid / partially-paid invoice (current + historical) front-and-center,
// with large 1-tap Pay, Partial Pay, View and Print actions.
const PendingPartialTab = ({ outstandingInvoices, onPayInvoice, onViewInvoice, onViewPDF, onEditInvoice, canEdit = false }) => {
  const fmtDate = (d) => {
    if (!d) return '–'
    const n = new Date(d)
    return isNaN(n.getTime()) ? String(d).slice(0, 10) : n.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  }
  const daysDueOf = (inv) => {
    const explicit = Number(inv.daysOverdue)
    if (Number.isFinite(explicit)) return explicit
    const due = inv.dueDate || inv.invoiceDate || inv.date
    if (!due) return 0
    return Math.max(0, Math.round((new Date(localDateString()).getTime() - new Date(String(due).slice(0, 10)).getTime()) / 86400000))
  }
  const rows = [...(outstandingInvoices || [])].sort((a, b) => daysDueOf(b) - daysDueOf(a))
  const totalDue = rows.reduce((s, inv) => s + (Number(inv.balanceAmount) || 0), 0)

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl bg-white px-6 py-10 text-center shadow-card">
        <p className="text-[15px] font-semibold text-success-fg">All paid</p>
        <p className="mt-1 text-[14px] text-neutral-500">This customer has no unpaid or partially paid invoices.</p>
      </div>
    )
  }

  const shape = (inv) => {
    const paid = Number(inv.paidAmount) || 0
    const total = Number(inv.grandTotal || inv.total) || 0
    const balance = Number(inv.balanceAmount) || Math.max(0, total - paid)
    const daysOverdue = daysDueOf(inv)
    const no = inv.invoiceNo || inv.invoiceNumber || inv.legacyInvoiceNumber || `#${inv.id}`
    return { paid, total, balance, daysOverdue, no }
  }
  const menu = (inv) => {
    const { no } = shape(inv)
    return [
      { label: 'View invoice', icon: Eye, onClick: () => onViewInvoice(inv.id, inv) },
      { label: 'Print / PDF', icon: Printer, onClick: () => onViewPDF(inv.id, inv) },
      { label: `Edit ${no}`, icon: Edit, hidden: !(canEdit && onEditInvoice && !inv.isLegacy && !inv.isLocked), onClick: () => onEditInvoice(inv.id) },
    ]
  }
  const statusOf = (inv) => {
    const { paid, daysOverdue } = shape(inv)
    if (daysOverdue > 0) return <Badge plain variant="error">{daysOverdue} days overdue</Badge>
    return <Badge plain variant="warning">{paid > 0 ? 'Partial' : 'Unpaid'}</Badge>
  }
  const columns = [
    { key: 'no', label: 'Invoice', mobile: 'title', render: (inv) => (
      <span className="inline-flex items-center gap-2">
        <span className="font-medium text-text-primary">{shape(inv).no}</span>
        {inv.isLegacy ? <span className="rounded-full bg-neutral-100 px-2 py-px text-[12px] text-neutral-600">Historical</span> : null}
        {shape(inv).paid > 0 ? <span className="hidden rounded-full bg-warning-bg px-2 py-px text-[12px] font-medium text-warning-fg md:inline">Partial</span> : null}
      </span>
    ) },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (inv) => <>{fmtDate(inv.invoiceDate || inv.date)}{shape(inv).paid > 0 ? <span className="text-success-fg"> · paid {formatCurrency(shape(inv).paid)}</span> : null}</> },
    { key: 'date', label: 'Date', mobile: 'hidden', render: (inv) => <span className="whitespace-nowrap text-neutral-600">{fmtDate(inv.invoiceDate || inv.date)}</span> },
    { key: 'total', label: 'Total', align: 'right', mobile: 'hidden', hideBelow: 'lg', render: (inv) => <Money value={shape(inv).total} className="text-neutral-600" /> },
    { key: 'paid', label: 'Paid', align: 'right', mobile: 'hidden', hideBelow: 'lg', render: (inv) => <Money value={shape(inv).paid} kind="paid" /> },
    { key: 'balance', label: 'Balance due', align: 'right', mobile: 'trailing', render: (inv) => <Money value={shape(inv).balance} kind="due" className="font-semibold" /> },
    { key: 'status', label: 'Status', mobile: 'trailingSub', render: statusOf },
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-2xl bg-white px-4 py-3 shadow-card sm:px-5">
        <p className="text-[14px] text-neutral-500">{rows.length} unpaid invoice{rows.length === 1 ? '' : 's'}, oldest first</p>
        <p className="text-[14px] text-neutral-500">Total due <span className="ms-1 text-[20px] font-semibold tabular-nums tracking-[-0.02em]"><Money value={totalDue} kind="due" /></span></p>
      </div>
      <ModernTable
        mobileCards
        caption="Unpaid and partly paid invoices"
        data={rows}
        columns={columns}
        actions={(inv) => (
          <div className="flex items-center justify-end gap-1">
            {!inv.isLegacy ? (
              <button type="button" onClick={() => onPayInvoice(inv.id)} className="btn btn-primary min-h-[32px] px-3.5 text-[13px] max-xl:min-h-[40px]" aria-label={`Pay invoice ${shape(inv).no}`}>Pay</button>
            ) : null}
            <RowMenu label={`More actions for invoice ${shape(inv).no}`} items={menu(inv)} />
          </div>
        )}
        mobileActions={(inv) => (
          <div className="flex items-center gap-1">
            {!inv.isLegacy ? (
              <button type="button" onClick={() => onPayInvoice(inv.id)} className="btn btn-primary !min-h-[36px] px-3.5 text-[13px]" aria-label={`Pay invoice ${shape(inv).no}`}>Pay</button>
            ) : null}
            <RowMenu label={`More actions for invoice ${shape(inv).no}`} items={menu(inv)} />
          </div>
        )}
      />
    </div>
  )
}

// Reports Tab Component
const ReportsTab = ({ customer, summary, invoices, payments, outstandingInvoices, dateRange, onPay, onViewPDF, onView }) => {
  // The value in summary.totalSales is computed from the ledger entries within the APPLIED date range,
  // so the label must never claim it is specifically "this month" when it is actually all-time or a
  // custom/selected period. Derive an honest label from dateRange.
  const rangeActive = Boolean(dateRange?.from || dateRange?.to)
  const salesLabel = rangeActive
    ? `Total Billed (Selected Period)`
    : 'Total Billed (All Time)'
  const salesHint = rangeActive
    ? `From ${dateRange.from || '…'} to ${dateRange.to || '…'}`
    : 'All recorded invoice/sale debits'
  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-6 rounded-lg border border-neutral-200">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-neutral-600">{salesLabel}</p>
              <p className="text-lg sm:text-2xl font-bold text-primary-600 mt-2">
                {formatCurrency(summary?.totalSales || 0)}
              </p>
              <p className="mt-1 text-xs text-neutral-500">{salesHint}</p>
            </div>
            <DollarSign className="h-6 w-6 sm:h-8 sm:w-8 text-primary-600" />
          </div>
        </div>

        <div className="bg-white p-4 sm:p-6 rounded-lg border border-neutral-200">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs sm:text-sm font-medium text-neutral-600">Payments Received</p>
              <p className="text-lg sm:text-2xl font-bold text-success-fg mt-2">
                {formatCurrency(summary?.totalPayments || 0)}
              </p>
            </div>
            <CreditCard className="h-6 w-6 sm:h-8 sm:w-8 text-success-fg" />
          </div>
        </div>

        <div className="bg-white p-4 sm:p-6 rounded-lg border border-neutral-200">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs sm:text-sm font-medium text-neutral-600">Overdue Invoices</p>
              <p className="text-lg sm:text-2xl font-bold text-error-fg mt-2">
                {outstandingInvoices.filter(inv => inv.daysOverdue > 0).length}
              </p>
            </div>
            <Clock className="h-6 w-6 sm:h-8 sm:w-8 text-error-fg" />
          </div>
        </div>
      </div>

      {/* Pending Bills List */}
      <div className="bg-white rounded-lg border border-neutral-200 p-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-4">Pending Bills List</h3>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200">
            <thead className="bg-neutral-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Invoice No</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-neutral-700 ">Date</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-neutral-700 ">Amount</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-neutral-700 ">Paid</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-neutral-700 ">Balance</th>
                <th className="px-4 py-3 text-center text-xs font-medium text-neutral-700 ">Days Overdue</th>
                <th className="px-4 py-3 text-center text-xs font-medium text-neutral-700 ">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-neutral-200">
              {outstandingInvoices.length === 0 ? (
                <tr>
                  <td colSpan="7" className="px-4 py-8 text-center text-neutral-500">
                    No pending bills
                  </td>
                </tr>
              ) : (
                outstandingInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 whitespace-nowrap text-sm font-medium text-neutral-900">
                      {inv.invoiceNo}
                      {inv.isLegacy ? <span className="ml-2 rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-semibold text-neutral-700">Historical</span> : null}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-600">
                      {new Date(inv.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-neutral-900">
                      {formatCurrency(Number(inv.grandTotal) || 0)}
                    </td>
                    <td className={`px-4 py-3 whitespace-nowrap text-sm text-right ${moneyTone('paid', inv.paidAmount)}`}>
                      {formatCurrency(Number(inv.paidAmount) || 0)}
                    </td>
                    <td className={`px-4 py-3 whitespace-nowrap text-sm text-right font-medium ${moneyTone('due', inv.balanceAmount)}`}>
                      {formatCurrency(Number(inv.balanceAmount) || 0)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-center">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${inv.daysOverdue > 30 ? 'bg-red-100 text-red-800' :
 inv.daysOverdue > 0 ? 'bg-yellow-100 text-yellow-800' :
 'bg-green-100 text-green-800'
                        }`}>
                        {(Number(inv.daysOverdue) || 0)} days
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {!inv.isLegacy && onPay ? (
                          <button type="button" onClick={() => onPay(inv.id)}
                            className="inline-flex items-center justify-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white min-h-[36px]">
                            Pay
                          </button>
                        ) : null}
                        {onViewPDF ? (
                          <button type="button" onClick={() => onViewPDF(inv.id, inv)}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold text-neutral-700 min-h-[36px]">
                            <Printer className="h-3.5 w-3.5" /> PDF
                          </button>
                        ) : null}
                        {onView ? (
                          <button type="button" onClick={() => onView(inv.id, inv)}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold text-neutral-700 min-h-[36px]">
                            <Eye className="h-3.5 w-3.5" /> View
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// Payment Entry Modal Component
const PaymentEntryModal = ({
  isOpen,
  onClose,
  customer,
  invoiceId, // Pre-selected invoice ID (from Pay button)
  outstandingInvoices,
  allInvoices = [], // All customer invoices (not just outstanding)
  payAllOutstandingMode = false,
  unconfirmedPayment = null,
  onRetryPayment,
  onSubmit,
  register,
  handleSubmit,
  errors,
  setValue,
  watch,
  loading = false,
  settlementAdjustmentsEnabled = false
}) => {
  const selectedSaleId = watch('saleId')
  const watchedAmount = watch('amount')
  const watchedMethod = watch('method')

  // Combine outstanding and all invoices, prioritizing outstanding ones
  const allAvailableInvoices = useMemo(() => {
    // Add all invoices, but use outstanding invoice data if available (has balance info)
    const invoiceMap = new Map()

    // First add outstanding invoices
    outstandingInvoices.forEach(inv => {
      invoiceMap.set(inv.id, {
        ...inv,
        isOutstanding: true,
        balanceAmount: inv.balanceAmount || 0
      })
    })

    // Then add all other invoices that aren't outstanding
    allInvoices.forEach(inv => {
      if (!invoiceMap.has(inv.id)) {
        const paidAmount = inv.paidAmount || 0
        const grandTotal = inv.grandTotal || inv.total || 0
        const returnedAmount = Number(inv.returnedAmount) || 0
        const balanceAmount = Math.max(0, grandTotal - paidAmount - returnedAmount)

        invoiceMap.set(inv.id, {
          id: inv.id,
          invoiceNo: inv.invoiceNo || `INV-${inv.id}`,
          invoiceDate: inv.invoiceDate || inv.date,
          grandTotal: grandTotal,
          paidAmount: paidAmount,
          balanceAmount: balanceAmount,
          isOutstanding: balanceAmount > 0,
          paymentStatus: inv.paymentStatus || (balanceAmount > 0 ? 'Pending' : 'Paid')
        })
      }
    })

    // Sort: outstanding first, then by date
    return Array.from(invoiceMap.values()).sort((a, b) => {
      if (a.isOutstanding !== b.isOutstanding) {
        return a.isOutstanding ? -1 : 1
      }
      return new Date(b.invoiceDate) - new Date(a.invoiceDate)
    })
  }, [outstandingInvoices, allInvoices])

  const selectedInvoiceForSettlement = selectedSaleId
    ? allAvailableInvoices.find((inv) => inv.id === parseInt(selectedSaleId, 10))
    : null
  const settlementShortfall = settlementAdjustmentsEnabled
    && !payAllOutstandingMode
    && selectedInvoiceForSettlement
    && (watchedMethod || 'CASH').toUpperCase() === 'CASH'
    ? computeInvoiceSettlementShortfall(selectedInvoiceForSettlement.balanceAmount, watchedAmount)
    : 0

  // Load invoice amount when modal opens with pre-selected invoice
  useEffect(() => {
    if (isOpen && invoiceId && !payAllOutstandingMode) {
      setValue('saleId', invoiceId.toString())
      // Find invoice and auto-fill amount
      const selectedInv = allAvailableInvoices.find(inv => inv.id === invoiceId)
      if (selectedInv) {
        setValue('amount', selectedInv.balanceAmount || selectedInv.outstandingAmount || 0)
      } else {
        // Try to fetch from API if not in list
        paymentsAPI.getInvoiceAmount(invoiceId).then(response => {
          if (response?.data?.success && response.data.data) {
            const inv = response.data.data
            setValue('amount', inv.outstandingAmount || 0)
          }
        }).catch(err => console.error('Failed to load invoice amount:', err))
      }
    } else if (isOpen && !invoiceId && !payAllOutstandingMode) {
      // Reset when modal opens without pre-selected invoice - use default values
      setValue('saleId', '')
      setValue('amount', '')
      setValue('paymentDate', localDateString(new Date()))
      setValue('method', 'CASH')
    } else if (isOpen && payAllOutstandingMode) {
      setValue('saleId', '')
      const total = outstandingInvoices.reduce((s, inv) => s + (Number(inv.balanceAmount) || 0), 0)
      setValue('amount', total)
      setValue('paymentDate', localDateString(new Date()))
      setValue('method', 'CASH')
    }
  }, [isOpen, invoiceId, payAllOutstandingMode, allAvailableInvoices, outstandingInvoices, setValue])

  // Auto-fill amount when invoice selection changes
  useEffect(() => {
    if (customer && selectedSaleId && isOpen) {
      const selectedInv = allAvailableInvoices.find(inv => inv.id === parseInt(selectedSaleId))
      if (selectedInv && selectedInv.balanceAmount > 0) {
        setValue('amount', selectedInv.balanceAmount)
      }
    }
  }, [selectedSaleId, customer, allAvailableInvoices, setValue, isOpen])

  const selectedInv = selectedSaleId
    ? allAvailableInvoices.find((inv) => inv.id === parseInt(selectedSaleId, 10))
    : null
  const amountNumber = Number(watchedAmount)
  const validAmount = Number.isFinite(amountNumber) && amountNumber > 0
  const methodKey = String(watchedMethod || 'CASH').toUpperCase()
  const refPlaceholder = methodKey === 'CHEQUE'
    ? 'Cheque number and bank'
    : methodKey === 'ONLINE'
      ? 'Transfer reference or transaction ID'
      : 'Optional note'
  const totalOutstanding = outstandingInvoices.reduce((s, inv) => s + (Number(inv.balanceAmount) || 0), 0)
  const invoiceRemaining = selectedInv && selectedInv.balanceAmount > 0 && validAmount
    ? Math.round((Number(selectedInv.balanceAmount) - amountNumber) * 100) / 100
    : null

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={payAllOutstandingMode ? 'Pay all outstanding' : 'Record payment'}
      subtitle={customer?.name || 'Customer'}
      size="md"
    >
      {unconfirmedPayment && (
        <div role="alert" className="mb-4 rounded-[14px] bg-warning-bg p-3.5 text-[13.5px] leading-[1.45] text-neutral-800 ring-1 ring-inset ring-warning-border">
          <p>
            {loading
              ? `Waiting for confirmation of ${formatCurrency(unconfirmedPayment.request.amount)}.`
              : `Confirmation was not received for ${formatCurrency(unconfirmedPayment.request.amount)}. Retry it before recording another payment.`}
          </p>
          <button
            type="button"
            disabled={loading}
            onClick={onRetryPayment}
            className="mt-2.5 inline-flex min-h-[38px] items-center rounded-full bg-warning-fg px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#964300] disabled:opacity-50"
          >
            Retry previous payment
          </button>
        </div>
      )}
      <form onSubmit={handleSubmit((data) => {
        onSubmit(data)
      }, (errors) => {
        const errorMessages = Object.values(errors).map(e => e?.message).filter(Boolean)
        if (errorMessages.length > 0) {
          toast.error(errorMessages[0] || 'Please fix the form errors before submitting')
        }
      })} className="space-y-4">
        {payAllOutstandingMode && (
          <div className="flex items-center justify-between gap-3 rounded-[14px] bg-[#F5F5F7] px-4 py-3.5 ring-1 ring-inset ring-black/[0.04]">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-neutral-900">
                <Wallet className="h-4 w-4 text-primary-600" aria-hidden />
                {outstandingInvoices.length} unpaid invoice{outstandingInvoices.length === 1 ? '' : 's'}
              </p>
              <p className="mt-0.5 text-[13px] text-neutral-500">Applied oldest first</p>
            </div>
            <span className={`shrink-0 text-[17px] font-semibold tracking-[-0.015em] tabular-nums ${moneyTone('due', totalOutstanding)}`}>
              {formatCurrency(totalOutstanding)}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {!payAllOutstandingMode && (
            <div className="sm:col-span-2">
              <Select
                label="Invoice (optional)"
                options={[
                  { value: '', label: 'Unallocated (general payment)' },
                  ...allAvailableInvoices.map(inv => ({
                    value: inv.id,
                    label: inv.balanceAmount > 0
                      ? `Invoice ${inv.invoiceNo} · ${formatCurrency(inv.balanceAmount)} due`
                      : `Invoice ${inv.invoiceNo} · Paid`
                  }))
                ]}
                error={errors.saleId?.message}
                {...register('saleId')}
              />
            </div>
          )}

          <div>
            <Input
              label="Amount"
              type="number"
              step="0.01"
              inputMode="decimal"
              placeholder="0.00"
              required
              className="font-semibold tabular-nums"
              error={errors.amount?.message}
              {...register('amount', {
                required: 'Enter an amount received',
                min: { value: 0.01, message: 'Amount must be greater than 0' }
              })}
            />
            {!payAllOutstandingMode && selectedInv && selectedInv.balanceAmount > 0 && Math.abs((amountNumber || 0) - Number(selectedInv.balanceAmount)) > 0.005 && (
              <button
                type="button"
                onClick={() => setValue('amount', selectedInv.balanceAmount, { shouldValidate: true })}
                className="mt-1 text-[12.5px] font-medium text-primary-600 hover:underline"
              >
                Fill full balance ({formatCurrency(selectedInv.balanceAmount)})
              </button>
            )}
          </div>

          <Select
            label="Method"
            options={[
              { value: 'CASH', label: 'Cash' },
              { value: 'CHEQUE', label: 'Cheque' },
              { value: 'ONLINE', label: 'Bank transfer' },
              { value: 'CREDIT', label: 'Credit' }
            ]}
            required
            error={errors.method?.message || errors.mode?.message}
            {...register('method', { required: 'Select a payment method' })}
          />

          <Input
            label="Date"
            type="date"
            defaultValue={localDateString(new Date())}
            required
            error={errors.paymentDate?.message}
            {...register('paymentDate', { required: 'Date is required' })}
          />

          <Input
            label={methodKey === 'CHEQUE' || methodKey === 'ONLINE' ? 'Reference' : 'Reference or note'}
            placeholder={refPlaceholder}
            error={errors.ref?.message}
            {...register('ref')}
          />

          {settlementShortfall > 0 && (
            <div className="rounded-[14px] bg-warning-bg/70 p-3.5 ring-1 ring-inset ring-warning-border sm:col-span-2 space-y-2.5">
              <p className="text-[13.5px] leading-[1.45] text-neutral-800">
                Cash is <strong className="font-semibold tabular-nums">{formatCurrency(settlementShortfall)}</strong> short of closing this invoice. You can record an authorized adjustment instead of counting it as cash.
              </p>
              <label className="flex cursor-pointer items-start gap-2 text-[13.5px] font-medium text-neutral-900">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  {...register('applySettlementAdjustment')}
                  disabled={loading}
                />
                <span>Close invoice with {formatCurrency(settlementShortfall)} adjustment</span>
              </label>
              <Input
                label="Adjustment reason"
                placeholder="Short reason (min 3 characters)"
                error={errors.settlementAdjustmentReason?.message}
                {...register('settlementAdjustmentReason', {
                  validate: (value, formValues) => {
                    if (!formValues.applySettlementAdjustment) return true
                    const t = (value || '').trim()
                    if (t.length < 3) return 'Reason must be at least 3 characters'
                    return true
                  }
                })}
              />
            </div>
          )}
        </div>

        {!payAllOutstandingMode && selectedInv && (
          <div className="rounded-[16px] bg-[#F5F5F7] p-4 ring-1 ring-inset ring-black/[0.04]">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-black/[0.06]">
              <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-neutral-900">
                <FileText className="h-4 w-4 text-neutral-500" aria-hidden />
                Invoice {selectedInv.invoiceNo}
              </p>
              <span className="text-[13px] text-neutral-500">
                {selectedInv.invoiceDate ? new Date(selectedInv.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
              </span>
            </div>
            <div className="mt-2.5 space-y-1.5 text-[13.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-500">Total</span>
                <span className="font-medium text-neutral-900 tabular-nums">{formatCurrency(selectedInv.grandTotal)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-500">Paid</span>
                <span className={`font-medium tabular-nums ${Number(selectedInv.paidAmount) > 0 ? 'text-success-fg' : 'text-neutral-500'}`}>
                  {formatCurrency(selectedInv.paidAmount)}
                </span>
              </div>
            </div>
            {selectedInv.balanceAmount > 0 ? (
              <div className="mt-3 pt-2.5 border-t border-black/[0.06]">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13.5px] font-medium text-neutral-600">Balance due</span>
                  <span className={`text-[17px] font-semibold tracking-[-0.015em] tabular-nums ${moneyTone('due', selectedInv.balanceAmount)}`}>
                    {formatCurrency(selectedInv.balanceAmount)}
                  </span>
                </div>
                <p className={`mt-1 text-[13px] font-medium ${
                  invoiceRemaining === 0
                    ? 'text-success-fg'
                    : invoiceRemaining != null && invoiceRemaining < 0
                      ? 'text-warning-fg'
                      : 'text-neutral-500'
                }`}>
                  {invoiceRemaining === 0
                    ? 'Clears this invoice in full'
                    : invoiceRemaining != null && invoiceRemaining > 0
                      ? `Remaining after payment: ${formatCurrency(invoiceRemaining)}`
                      : invoiceRemaining != null && invoiceRemaining < 0
                        ? `${formatCurrency(Math.abs(invoiceRemaining))} excess will be added as customer credit`
                        : 'Applied directly to this invoice'}
                </p>
              </div>
            ) : (
              <div className="mt-3 pt-2.5 border-t border-black/[0.06]">
                <p className="text-[13.5px] font-semibold text-success-fg">Already paid in full</p>
                <p className="mt-0.5 text-[13px] text-neutral-500">
                  Any new payment will be saved as unallocated customer credit.
                </p>
              </div>
            )}
          </div>
        )}

        {!payAllOutstandingMode && !selectedSaleId && (
          <div className="rounded-[14px] bg-[#F5F5F7] px-4 py-3 text-[13px] leading-[1.45] text-neutral-600 ring-1 ring-inset ring-black/[0.04]">
            <span className="font-semibold text-neutral-900">Unallocated payment.</span>{' '}
            Not linked to a specific invoice — pick an invoice above to apply it directly.
          </div>
        )}

        <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[44px] items-center justify-center rounded-full bg-primary-600 px-6 text-[15px] font-semibold tracking-[-0.01em] text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
                Saving…
              </span>
            ) : validAmount ? (
              `Record ${formatCurrency(amountNumber)}`
            ) : (
              'Record payment'
            )}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default CustomerLedgerPage


