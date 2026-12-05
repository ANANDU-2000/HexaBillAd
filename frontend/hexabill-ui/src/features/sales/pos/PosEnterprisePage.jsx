import { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react'
import { createSaleSubmitKeys } from './saleSubmitKey'
import { flushSync } from 'react-dom'
import ProductDrawer from './ProductDrawer'
import PosShell from './PosShell'
import PosContinuousScanPanel from './PosContinuousScanPanel'
import { PosSelectionProvider, usePosSelection } from './managers/SelectionManager'
import { createBarcodeEngine } from './barcode/BarcodeEngine'
import { usePosUndo } from './hooks/usePosUndo'
import { usePosDraft } from './hooks/usePosDraft'
import { useConfirmDialog } from '../../../hooks/useConfirmDialog'
import { useProductCatalog } from './hooks/useProductCatalog'
import {
  usePosInteraction,
  ensureCartRowIds,
  createEmptyLine,
  findLineIndexByRowId,
  ensureAtMostOneTrailingEmptyRow,
  usePosInteractionStore,
  Cmd,
} from './engine/index'
import { buildPriceMap, catalogPriceOf, customerKeyOf, priceLabel, repriceCart, repriceLine, resolvePrice } from './engine/lastPrice'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import {
  Search,
  Plus,
  Minus,
  Trash2,
  Save,
  Printer,
  User,
  Calculator,
  AlertTriangle,
  X,
  ChevronDown,
  MessageCircle,
  Mail,
  Download,
  CheckCircle,
  Lock,
  Bookmark,
  RotateCcw,
  Package,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ScanBarcode,
  Banknote,
  CalendarDays,
  Receipt,
  Percent,
  Wallet,
  StickyNote
} from 'lucide-react'
import { productsAPI, salesAPI, customersAPI, settingsAPI } from '../../../services/index'
import { formatCurrency, formatBalance, formatBalanceWithColor } from '../../../utils/currency'
import { useBranding } from '../../../tenant/TenantBrandingContext'
import { useAuth } from '../../../hooks/useAuth'
import { isAdminOrOwner } from '../../../utils/roles'
import { useBranchesRoutes } from '../../../contexts/BranchesRoutesContext'
import toast from 'react-hot-toast'
import { saveOutcomeIsUncertain, uncertainSaveMessage } from '../../../utils/apiError'
import { showToast } from '../../../utils/toast'
import ConfirmDangerModal from '../../../components/ConfirmDangerModal'
import PrintOptionsModal from '../../../components/PrintOptionsModal'

import { getApiBaseUrl } from '../../../services/apiConfig'
import { SETTLEMENT_TOLERANCE_AED, isInvoiceFullySettled, getInvoicePaymentBadge } from '../../../utils/salePaymentSettlement'
import { buildCustomerLedgerHref } from '../../../utils/customerLedgerUrl'
import { getReturnLabel } from '../../../utils/returnNavigation'
import { localDateString } from '../../../utils/dateFormat'
import { loadAllProductPages } from '../../../utils/loadAllProductPages'
import {
  buildSearchIndex, searchIndex, isCatalogFresh, shouldBackgroundRefresh,
  readProductCatalog, writeProductCatalog, readCustomerCache, writeCustomerCache,
} from '../../../utils/posCatalog'
import { useDebounce } from '../../../hooks/useDebounce'
import { findPricelessCartRows } from '../../../utils/posCartRows'
const API_BASE_URL = getApiBaseUrl()

/** Product picker list page size (client-side only). */
const PRODUCT_PICKER_PAGE_SIZE = 10

/** Map API PaymentMode (e.g. CASH) to POS payment dropdown values (Cash, Debit, …). */
function normalizeApiPaymentMethodToUi(method) {
  if (!method) return 'Cash'
  const u = String(method).toUpperCase()
  const map = { CASH: 'Cash', CHEQUE: 'Cheque', ONLINE: 'Online', CREDIT: 'Credit', DEBIT: 'Debit' }
  return map[u] || (String(method).charAt(0).toUpperCase() + String(method).slice(1).toLowerCase())
}

const PosEnterprisePage = () => {
  const [askConfirm, confirmDialog] = useConfirmDialog()
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const { currency = 'AED' } = useBranding()
  const tenantId = user?.tenantId ?? user?.companyId ?? 'default'
  const selection = usePosSelection()
  const undoApi = usePosUndo()
  const tableScrollRef = useRef(null)
  const saleSubmitKeysRef = useRef(createSaleSubmitKeys())
  const [selectionTick, setSelectionTick] = useState(0)
  const { branches, routes, staffHasNoAssignments, loading: branchesRoutesLoading, refresh: refreshBranchesRoutes } = useBranchesRoutes()
  const [searchParams, setSearchParams] = useSearchParams()
  const returnTo = location.state?.returnTo
  const [products, setProducts] = useState([])
  const [customers, setCustomers] = useState([])
  const [cart, setCart] = useState([])
  // Track if customer was intentionally changed by user during edit mode
  const [customerChangedDuringEdit, setCustomerChangedDuringEdit] = useState(false)
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  /** P1-03: map `${productId}|${UNIT}` -> { price, invoiceNo, date } for the selected customer (engine/lastPrice.js) */
  const [customerItemPrices, setCustomerItemPrices] = useState({})
  const customerItemPricesRef = useRef({})
  customerItemPricesRef.current = customerItemPrices
  const [lastPricesUnavailable, setLastPricesUnavailable] = useState(false)
  const customerKeyRef = useRef('cash')
  customerKeyRef.current = customerKeyOf(selectedCustomer)
  const [customerSearchTerm, setCustomerSearchTerm] = useState('')
  const [showCustomerSearch, setShowCustomerSearch] = useState(false)
  const [showQuickCustomerDropdown, setShowQuickCustomerDropdown] = useState(false)
  const [showProductDropdown, setShowProductDropdown] = useState({})
  /** Active cart row for product picker sidebar/sheet (null = closed). Preferred over per-row fixed dropdowns. */
  const [productPickerRowIndex, setProductPickerRowIndex] = useState(null)
  const [productPickerPage, setProductPickerPage] = useState(0)
  const [productSearchTerms, setProductSearchTerms] = useState({}) // Search term for each row
  const [productSearchTermsByRowId, setProductSearchTermsByRowId] = useState({})
  const [paymentMethod, setPaymentMethod] = useState('Cash')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [notes, setNotes] = useState('')
  const [discount, setDiscount] = useState(0)
  const [discountInput, setDiscountInput] = useState('')
  const [roundOff, setRoundOff] = useState(0)
  const [roundOffInput, setRoundOffInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingProducts, setLoadingProducts] = useState(true)
  const [showInvoiceOptionsModal, setShowInvoiceOptionsModal] = useState(false)
  const [showPrintFormatModal, setShowPrintFormatModal] = useState(false)
  const [lastCreatedInvoice, setLastCreatedInvoice] = useState(null)
  const [isEditMode, setIsEditMode] = useState(false)
  const [editingSaleId, setEditingSaleId] = useState(null)
  const [editingSale, setEditingSale] = useState(null)
  const [loadingSale, setLoadingSale] = useState(false)
  const [editReason, setEditReason] = useState('')
  const [showEditReasonModal, setShowEditReasonModal] = useState(false)
  const [showEditConfirmModal, setShowEditConfirmModal] = useState(false) // Confirm dialog for editing paid invoices
  const [pendingSaveData, setPendingSaveData] = useState(null) // Store data when awaiting confirmation
  const [invoiceDate, setInvoiceDate] = useState(() => {
    const today = new Date()
    return localDateString(today) // YYYY-MM-DD format
  })
  const [showPaymentSheet, setShowPaymentSheet] = useState(false) // Mobile: payment in bottom sheet
  const [showMetaSheet, setShowMetaSheet] = useState(false) // Mobile: branch, route and date live in one sheet
  const [paymentPanelOpen, setPaymentPanelOpen] = useState(true) // Desktop: payment panel open by default
  const [posMenu, setPosMenu] = useState(null) // 'hold' | 'more' | null (tablet and desktop header menus)
  const [tabletSheetOpen, setTabletSheetOpen] = useState(false) // Tablet: Payment & discount bottom sheet
  const [showDiscountPopup, setShowDiscountPopup] = useState(false)
  const [discountMode, setDiscountMode] = useState('flat') // 'flat' | 'percent'
  const [discountPercentInput, setDiscountPercentInput] = useState('')
  const [selectedBranchId, setSelectedBranchId] = useState('')
  const [selectedRouteId, setSelectedRouteId] = useState('')
  const [nextInvoiceNumberPreview, setNextInvoiceNumberPreview] = useState('')
  const [customInvoiceNo, setCustomInvoiceNo] = useState('')
  const [scanModeOn, setScanModeOn] = useState(false)
  const [isZeroInvoice, setIsZeroInvoice] = useState(false) // Free sample / zero value invoice (FTA)
  // VAT from company settings; fallback only when settings unavailable (PRODUCTION_MASTER_TODO #4)
  const FALLBACK_VAT_PERCENT = 5
  const [vatPercent, setVatPercent] = useState(FALLBACK_VAT_PERCENT)
  const vatPercentRef = useRef(FALLBACK_VAT_PERCENT)
  vatPercentRef.current = vatPercent
  const isEditModeRef = useRef(false)
  isEditModeRef.current = isEditMode

  // Hold/Resume invoice — saved to server
  const [heldInvoices, setHeldInvoices] = useState([])
  const [loadingHeldInvoices, setLoadingHeldInvoices] = useState(false)
  const [showHoldModal, setShowHoldModal] = useState(false)
  const [showResumeModal, setShowResumeModal] = useState(false)
  const [holdNameInput, setHoldNameInput] = useState('')

  const [dangerModal, setDangerModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    showInput: false,
    inputPlaceholder: '',
    defaultValue: '',
    onConfirm: () => { }
  })

  const customerInputRef = useRef(null)
  const productSearchRefs = useRef({})
  const productPickerSearchDesktopRef = useRef(null)
  const productPickerSearchMobileRef = useRef(null)
  const drawerSearchRef = useRef(null)
  const catalogForDrawerRef = useRef(null)
  const qtyInputRefsByRowId = useRef({})
  const unitPriceInputRefsByRowId = useRef({})
  const discountInputRefsByRowId = useRef({})
  const rowElRefsByRowId = useRef({})
  const focusedCartRowRef = useRef(null)
  const handleSaveRef = useRef(null)
  const handleHoldRef = useRef(null)
  const handleNewInvoiceRef = useRef(null)
  const removeFromCartRef = useRef(null)
  const barcodeEngineRef = useRef(null)
  const interactionRef = useRef(null)
  const cartRef = useRef(cart)
  cartRef.current = cart
  const productsRef = useRef(products)
  productsRef.current = products
  const handleCameraProductMatchedRef = useRef(null)
  /** Highlight index inside open product dropdown */
  const [productHighlight, setProductHighlight] = useState(0)
  const [productHighlightByRow, setProductHighlightByRow] = useState({})

  // Auto-check Free sample when all cart items with qty>0 have unitPrice 0
  useEffect(() => {
    const itemsWithQty = cart.filter(item => item.productId && (Number(item.qty) || 0) > 0)
    const hasPricedItem = itemsWithQty.some(item => (Number(item.unitPrice) || 0) > 0)
    const allZeroPrice = itemsWithQty.length > 0 && itemsWithQty.every(item => (Number(item.unitPrice) || 0) === 0)
    if (hasPricedItem) setIsZeroInvoice(false)
    else if (allZeroPrice) setIsZeroInvoice(true)
  }, [cart])

  // P-03: the catalog is loaded once per session (memory + IndexedDB keyed by tenant). Network reloads happen on
  // explicit actions (sale saved, Refresh) and, in the background, only when the data is >10 min old and the cart is idle.
  const catalogTenantId = user?.tenantId ?? null
  const customerCacheScope = `${user?.id ?? 'u'}:${selectedBranchId || ''}:${selectedRouteId || ''}`
  const catalogLoadedAtRef = useRef(0)
  const customersLoadedAtRef = useRef(0)
  const lastCartEditAtRef = useRef(0)
  const productsLoadingRef = useRef(false)
  useEffect(() => { lastCartEditAtRef.current = Date.now() }, [cart])

  // Define loadProducts before useEffect
  const loadProducts = useCallback(async () => {
    try {
      productsLoadingRef.current = true
      setLoadingProducts(true)
      // Every active product, not just the first 200 by name: picker search and barcode scan read only this list.
      const { items, complete, totalCount } = await loadAllProductPages((params) => productsAPI.getProducts(params))
      setProducts(items)
      catalogLoadedAtRef.current = Date.now()
      writeProductCatalog(catalogTenantId, items)
      if (!complete) {
        toast(`POS loaded ${items.length} of ${totalCount} products. Search cannot reach the rest.`, { icon: '⚠️' })
      }
    } catch (error) {
      if (!error?._handledByInterceptor) toast.error('Failed to load products')
    } finally {
      productsLoadingRef.current = false
      setLoadingProducts(false)
    }
  }, [catalogTenantId])

  /** Mount path: show the cached catalog instantly; only hit the network when there is none or it is >10 min old. */
  const ensureProducts = useCallback(async () => {
    const cached = await readProductCatalog(catalogTenantId)
    if (cached) {
      setProducts(cached.items)
      setLoadingProducts(false)
      catalogLoadedAtRef.current = cached.loadedAt
      if (isCatalogFresh(cached.loadedAt)) return
    }
    await loadProducts()
  }, [catalogTenantId, loadProducts])

  const loadCustomers = useCallback(async () => {
    try {
      const params = { pageSize: 100 }
      if (selectedBranchId) params.branchId = parseInt(selectedBranchId, 10)
      if (selectedRouteId) params.routeId = parseInt(selectedRouteId, 10)
      const response = await customersAPI.getCustomers(params)
      if (response.success && response.data?.items) {
        // Dedupe by id so the same customer never appears twice (e.g. after invoice or refetch)
        const byId = new Map()
        response.data.items.forEach(c => { if (c?.id != null && !byId.has(c.id)) byId.set(c.id, c) })
        const list = Array.from(byId.values())
        setCustomers(list)
        customersLoadedAtRef.current = Date.now()
        writeCustomerCache(catalogTenantId, customerCacheScope, list)
      }
    } catch (error) {
      if (!error?._handledByInterceptor) toast.error('Failed to load customers')
    }
  }, [selectedBranchId, selectedRouteId, catalogTenantId, customerCacheScope])

  const ensureCustomers = useCallback(async () => {
    const cached = readCustomerCache(catalogTenantId, customerCacheScope)
    if (cached) {
      setCustomers(cached.items)
      customersLoadedAtRef.current = cached.loadedAt
      if (isCatalogFresh(cached.loadedAt)) return
    }
    await loadCustomers()
  }, [catalogTenantId, customerCacheScope, loadCustomers])

  // Auto-select branch and route when only one option (all users: Owner, Admin, Staff)
  useEffect(() => {
    if (!user) return

    // Auto-select Branch if only 1 is available
    if (branches.length === 1 && !selectedBranchId) {
      setSelectedBranchId(String(branches[0].id))
    }

    // Auto-select Route if only 1 is available (considering branch filter)
    const availableRoutes = selectedBranchId
      ? routes.filter(r => r.branchId === parseInt(selectedBranchId, 10))
      : routes

    if (availableRoutes.length === 1 && !selectedRouteId) {
      setSelectedRouteId(String(availableRoutes[0].id))
    }
  }, [branches, routes, user, selectedBranchId, selectedRouteId])

  // Auto-fill Branch and Route from selected customer (Owner/Staff see customer's assigned branch/route)
  // BUG #4 FIX: Wait for branches/routes to load before setting (prevents race condition)
  useEffect(() => {
    if (!selectedCustomer?.id) return
    // Wait for branches and routes to be loaded before auto-selecting
    if (branches.length === 0 || routes.length === 0) return
    
    const bid = selectedCustomer.branchId != null ? Number(selectedCustomer.branchId) : null
    const rid = selectedCustomer.routeId != null ? Number(selectedCustomer.routeId) : null
    if (bid != null && branches.some(b => b.id === bid)) {
      setSelectedBranchId(String(bid))
    }
    if (rid != null && routes.some(r => r.id === rid)) {
      setSelectedRouteId(String(rid))
    }
  }, [selectedCustomer?.id, selectedCustomer?.branchId, selectedCustomer?.routeId, branches, routes])

  // If customer was selected but has no branchId/routeId (e.g. stale list or temp object), fetch full customer and set branch/route
  useEffect(() => {
    if (!selectedCustomer?.id || selectedCustomer.id === 'cash') return
    const hasBranchOrRoute = selectedCustomer.branchId != null || selectedCustomer.routeId != null
    if (hasBranchOrRoute) return
    let cancelled = false
    customersAPI.getCustomer(selectedCustomer.id)
      .then(res => {
        if (cancelled) return
        const data = res?.data ?? res
        if (!data?.id) return
        const bid = data.branchId != null ? Number(data.branchId) : null
        const rid = data.routeId != null ? Number(data.routeId) : null
        if (bid != null && branches.some(b => b.id === bid)) setSelectedBranchId(String(bid))
        if (rid != null && routes.some(r => r.id === rid)) setSelectedRouteId(String(rid))
        setSelectedCustomer(prev => prev && prev.id === data.id ? { ...prev, branchId: data.branchId, routeId: data.routeId } : prev)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [selectedCustomer?.id])

  // P1-03: load the customer's last prices (per product AND unit) when the customer changes.
  // The previous customer's prices are dropped at once, and lines the POS priced for someone else are repriced
  // (typed prices and lines loaded from saved/held invoices are never touched — see engine/lastPrice.js).
  useEffect(() => {
    const cid = selectedCustomer?.id
    const key = customerKeyOf(selectedCustomer)
    setCustomerItemPrices({})
    customerItemPricesRef.current = {}
    setLastPricesUnavailable(false)
    const applyMap = (map) => {
      if (isEditModeRef.current) return
      setCart(prev => repriceCart(prev, map, vatPercentRef.current, key))
    }
    if (!cid || cid === 'cash') {
      applyMap({})
      return
    }
    let cancelled = false
    customersAPI.getCustomerItemPrices(cid)
      .then((res) => {
        if (cancelled) return
        const map = buildPriceMap(res?.data || res || [])
        customerItemPricesRef.current = map
        setCustomerItemPrices(map)
        applyMap(map)
      })
      .catch(() => {
        if (cancelled) return
        setLastPricesUnavailable(true)
        applyMap({})
      })
    return () => { cancelled = true }
  }, [selectedCustomer?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Price for a product in a unit for the selected customer: last price for that exact unit, else catalog. */
  const getLastUnitPrice = useCallback((product, unitType) => ({
    ...resolvePrice(product?.id, unitType || product?.unitType || 'CRTN', catalogPriceOf(product), customerItemPricesRef.current),
    pricedFor: customerKeyRef.current,
  }), [])

  // Fetch VAT percentage from company settings (no hardcoded business rule)
  useEffect(() => {
    const fetchVatPercent = async () => {
      try {
        const response = await settingsAPI.getCompanySettings()
        if (response?.success && response?.data?.vatPercent != null) {
          const fromSettings = parseFloat(response.data.vatPercent)
          if (!Number.isNaN(fromSettings) && fromSettings >= 0) setVatPercent(fromSettings)
        }
      } catch (error) {
        if (!error?.isConnectionBlocked) console.error('Failed to fetch VAT percentage:', error)
        // Keep FALLBACK_VAT_PERCENT on error (display only; backend uses company settings for sale creation)
      }
    }
    fetchVatPercent()
  }, [])

  // Fetch next invoice number for display (real number instead of "Auto-generated")
  useEffect(() => {
    if (!user) return
    let cancelled = false
    salesAPI.getNextInvoiceNumber()
      .then(res => {
        if (cancelled) return
        const num = res?.data ?? res?.invoiceNo ?? res
        if (typeof num === 'string' && num) {
          setNextInvoiceNumberPreview(num)
          setCustomInvoiceNo(num)
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [user])

  // Load sale for editing
  const loadSaleForEdit = useCallback(async (saleId) => {
    try {
      setLoadingSale(true)
      const response = await salesAPI.getSale(saleId)
      if (response.success && response.data) {
        const sale = response.data
        setIsEditMode(true)
        setEditingSaleId(saleId)
        setEditingSale(sale) // Store the full sale object

        // Set customer - try to find in customers array, or create temporary customer object
        if (sale.customerId) {
          if (customers.length > 0) {
            const customer = customers.find(c => c.id === sale.customerId)
            if (customer) {
              setSelectedCustomer(customer)
            } else {
              // Customer not found in list, create temporary customer object
              setSelectedCustomer({
                id: sale.customerId,
                name: sale.customerName || 'Unknown Customer',
                phone: '',
                email: '',
                address: ''
              })
            }
          } else {
            // Customers not loaded yet, create temporary customer object
            // Will be updated when customers load
            setSelectedCustomer({
              id: sale.customerId,
              name: sale.customerName || 'Unknown Customer',
              phone: '',
              email: '',
              address: ''
            })
          }
        }

        // Set discount, notes, zero invoice
        setIsZeroInvoice(!!sale.isZeroInvoice)
        if (sale.discount) {
          setDiscount(sale.discount)
          setDiscountInput(sale.discount.toString())
        } else {
          setDiscountInput('')
        }
        const ro = sale.roundOff != null ? Number(sale.roundOff) : 0
        setRoundOff(ro)
        setRoundOffInput(ro === 0 ? '' : ro.toString())
        if (sale.notes) setNotes(sale.notes)

        if (sale.branchId != null && branches?.some(b => b.id === sale.branchId)) {
          setSelectedBranchId(String(sale.branchId))
        }
        if (sale.routeId != null && routes?.some(r => r.id === sale.routeId)) {
          setSelectedRouteId(String(sale.routeId))
        }

        // Load cart items from sale
        if (sale.items && sale.items.length > 0) {
          const cartItems = ensureCartRowIds(sale.items.map(item => ({
            productId: item.productId,
            productName: item.productName || '',
            unitType: item.unitType || '',
            qty: item.qty || 0,
            unitPrice: item.unitPrice || 0,
            discount: item.discount || 0, // Per-item discount
            vatAmount: item.vatAmount || 0,
            lineTotal: item.lineTotal || 0
          })))
          setCart(cartItems)
        }

        // Payment method / amount (API returns PaymentMode like CASH; map to UI labels)
        const gtLoad = Number(sale.grandTotal) || 0
        const paidLoad = Number(sale.paidAmount) || 0
        const outstandingLoad = Math.max(0, gtLoad - paidLoad)
        const stLoad = (sale.paymentStatus || '').toLowerCase()
        const settledLoad = isInvoiceFullySettled({
          grandTotal: gtLoad,
          paidAmount: paidLoad,
          paymentStatus: sale.paymentStatus
        })

        if (sale.payments && sale.payments.length > 0) {
          const clearedFirst = sale.payments.find(
            (p) => String(p.status || '').toUpperCase() === 'CLEARED'
          )
          const payment = clearedFirst || sale.payments[0]
          setPaymentMethod(normalizeApiPaymentMethodToUi(payment.method))
          if (!settledLoad && outstandingLoad > SETTLEMENT_TOLERANCE_AED) {
            setPaymentAmount(String(outstandingLoad))
          } else {
            setPaymentAmount('')
          }
        } else {
          // No payment rows in payload: never treat "partial" as Credit Invoice — only true unpaid (pending) is credit.
          if (settledLoad) {
            setPaymentMethod(
              sale.primaryPaymentMode
                ? normalizeApiPaymentMethodToUi(sale.primaryPaymentMode)
                : 'Cash'
            )
            setPaymentAmount('')
          } else if (sale.customerId && stLoad === 'pending') {
            setPaymentMethod('Pending')
            setPaymentAmount(outstandingLoad > 0 ? String(outstandingLoad) : '')
          } else {
            setPaymentMethod(
              sale.primaryPaymentMode
                ? normalizeApiPaymentMethodToUi(sale.primaryPaymentMode)
                : 'Cash'
            )
            setPaymentAmount(outstandingLoad > 0 ? String(outstandingLoad) : '')
          }
        }

        // Load invoice date from sale
        if (sale.invoiceDate) {
          const date = new Date(sale.invoiceDate)
          setInvoiceDate(localDateString(date))
        }

        toast.success(`Invoice ${sale.invoiceNo || saleId} loaded for editing`, { id: 'invoice-load', duration: 3000 })
      } else {
        toast.error(response.message || 'Failed to load invoice')
        // Clear edit mode if failed
        setIsEditMode(false)
        setEditingSaleId(null)
        setSearchParams({}) // Clear URL param
      }
    } catch (error) {
      console.error('Failed to load sale for edit:', error)
      if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to load invoice for editing')
      setIsEditMode(false)
      setEditingSaleId(null)
      setSearchParams({}) // Clear URL param
    } finally {
      setLoadingSale(false)
    }
  }, [customers, branches, routes, setSearchParams])

  // When branches/routes load after opening edit, apply sale branch/route if not yet selected
  useEffect(() => {
    if (!isEditMode || !editingSale) return
    const bid = editingSale.branchId
    const rid = editingSale.routeId
    if (bid != null && branches?.length && branches.some(b => b.id === bid)) {
      setSelectedBranchId(String(bid))
    }
    if (rid != null && routes?.length && routes.some(r => r.id === rid)) {
      setSelectedRouteId(String(rid))
    }
  }, [isEditMode, editingSale, branches, routes])

  useEffect(() => { ensureProducts() }, [ensureProducts])
  useEffect(() => { ensureCustomers() }, [ensureCustomers])

  // Background refresh (P-03): checked every 30 s but only hits the network when the catalog is >10 min old and the
  // cart has been idle for 30 s. Latest values are read through refs so this effect registers once.
  const backgroundRefreshRef = useRef(() => {})
  backgroundRefreshRef.current = () => {
    const now = Date.now()
    const base = { now, lastCartEditAt: lastCartEditAtRef.current, hidden: document.visibilityState !== 'visible', editMode: isEditMode, busy: loading }
    if (!productsLoadingRef.current && shouldBackgroundRefresh({ ...base, loadedAt: catalogLoadedAtRef.current })) loadProducts()
    if (shouldBackgroundRefresh({ ...base, loadedAt: customersLoadedAtRef.current })) loadCustomers()
  }

  useEffect(() => {
    const refreshInterval = setInterval(() => backgroundRefreshRef.current(), 30000)

    // Click outside handler for product dropdowns - use mousedown to prevent conflicts
    const handleClickOutside = (e) => {
      const insideDropdown = e.target.closest('.product-dropdown-container')
      const insideDrawer = e.target.closest('[data-product-picker]')
      if (!insideDropdown && !insideDrawer) {
        setShowProductDropdown({})
        setProductSearchTerms({})
      }
    }

    // Auto-refresh when page becomes visible (user returns from other tab/window)
    const handleVisibilityChange = () => {
      if (!document.hidden) backgroundRefreshRef.current()
    }

    // Use mousedown instead of click to avoid conflicts with onClick handlers
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      clearInterval(refreshInterval)
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  // Held invoices are now stored server-side - no localStorage needed

  // Check for editId in URL - load sale even if customers aren't loaded yet
  useEffect(() => {
    const editIdParam = searchParams.get('editId')
    if (editIdParam && !isEditMode && !loadingSale) {
      const saleId = parseInt(editIdParam)
      if (saleId && !isNaN(saleId)) {
        loadSaleForEdit(saleId)
      }
    }
  }, [searchParams, isEditMode, loadingSale, loadSaleForEdit])

  // Explicit refresh for Phase 3: refetch products, customers, branches/routes (Staff: only assigned)
  const [refreshingData, setRefreshingData] = useState(false)
  const handleRefreshData = async () => {
    if (refreshingData) return
    setRefreshingData(true)
    try {
      await Promise.all([loadProducts(), loadCustomers(), refreshBranchesRoutes()])
      toast.success('Data refreshed')
    } catch (_) {
      toast.error('Refresh failed')
    } finally {
      setRefreshingData(false)
    }
  }

  // Listen for data update events to refresh when payments are made
  useEffect(() => {
    const handleDataUpdate = () => {
      // Only refresh products and customers, not the current edit mode
      loadProducts()
      loadCustomers()
    }

    window.addEventListener('dataUpdated', handleDataUpdate)

    return () => {
      window.removeEventListener('dataUpdated', handleDataUpdate)
    }
  }, [loadProducts, loadCustomers])

  // Update customer when customers are loaded and we're in edit mode
  // CRITICAL: Only set customer on INITIAL load, not when user changes it
  useEffect(() => {
    // Skip if user has intentionally changed the customer during edit
    if (customerChangedDuringEdit) {
      return
    }

    if (isEditMode && editingSale && editingSale.customerId && customers.length > 0) {
      const customer = customers.find(c => c.id === editingSale.customerId)
      // Only set if customer found and current selection doesn't match
      if (customer && (!selectedCustomer || selectedCustomer.id !== customer.id)) {
        setSelectedCustomer(customer)
      }
    }
  }, [customers, isEditMode, editingSale, customerChangedDuringEdit])

  // P-03: the cached customers match instantly; a debounced (250 ms) server search, limit 20, reaches the rest.
  const debouncedCustomerSearch = useDebounce(customerSearchTerm, 250)
  const [serverCustomerMatches, setServerCustomerMatches] = useState([])
  useEffect(() => {
    const q = debouncedCustomerSearch.trim()
    if (!q) { setServerCustomerMatches([]); return undefined }
    let cancelled = false
    const params = { search: q, pageSize: 20 }
    if (selectedBranchId) params.branchId = parseInt(selectedBranchId, 10)
    if (selectedRouteId) params.routeId = parseInt(selectedRouteId, 10)
    customersAPI.getCustomers(params)
      .then((res) => { if (!cancelled) setServerCustomerMatches(res?.success && res.data?.items ? res.data.items : []) })
      .catch(() => { if (!cancelled) setServerCustomerMatches([]) })
    return () => { cancelled = true }
  }, [debouncedCustomerSearch, selectedBranchId, selectedRouteId])
  const filteredCustomers = (() => {
    const local = customers.filter(customer =>
      customer.name?.toLowerCase().includes(customerSearchTerm.toLowerCase()) || customer.phone?.includes(customerSearchTerm))
    const merged = customerSearchTerm.trim() ? [...local, ...serverCustomerMatches] : local
    return merged.filter((c, i, arr) => arr.findIndex(x => String(x.id) === String(c.id)) === i)
  })()

  // Filter products based on search term for each row
  // P-03: pre-normalized lowercase index, rebuilt only when the catalog changes (not per keystroke).
  const productSearchIndex = useMemo(() => buildSearchIndex(products), [products])
  const getFilteredProducts = (rowIndex) => {
    const searchTerm = productSearchTerms[rowIndex] || ''
    // No search: first 50 products; otherwise up to 50 matches on name, Arabic name, SKU or barcode.
    return searchIndex(productSearchIndex, searchTerm, 50)
  }

  /** Unique products already in this cart session (most recently added first). Client-side only. */
  const getSessionRecentProducts = () => {
    const seen = new Set()
    const recent = []
    for (let i = cart.length - 1; i >= 0; i--) {
      const id = cart[i]?.productId
      if (id == null || seen.has(String(id))) continue
      seen.add(String(id))
      const product = products.find(p => String(p.id) === String(id))
      if (product) recent.push(product)
    }
    return recent
  }

  /** Flat list for keyboard ↑↓/Enter; when search empty, Recent then browse (deduped). */
  const getPickerProductList = (rowIndex) => {
    const searchTerm = (productSearchTerms[rowIndex] || '').trim()
    if (searchTerm) {
      const browse = getFilteredProducts(rowIndex)
      return { recent: [], browse, flat: browse }
    }
    const recent = getSessionRecentProducts()
    const recentIds = new Set(recent.map(p => String(p.id)))
    const browse = getFilteredProducts(rowIndex).filter(p => !recentIds.has(String(p.id)))
    return { recent, browse, flat: [...recent, ...browse] }
  }

  /** Paginate picker flat list (10 per page). Prefer enterprise catalog when drawer open. */
  const getPickerPagination = (rowIndex) => {
    if (
      rowIndex === productPickerRowIndex &&
      catalogForDrawerRef?.current
    ) {
      const c = catalogForDrawerRef.current
      return {
        recent: c.recent,
        browse: c.all,
        flat: c.flat,
        page: c.page,
        totalPages: c.totalPages,
        pageItems: c.pageItems,
        start: c.start,
      }
    }
    const { recent, browse, flat } = getPickerProductList(rowIndex)
    const totalPages = Math.max(1, Math.ceil(flat.length / PRODUCT_PICKER_PAGE_SIZE) || 1)
    const page = Math.min(Math.max(0, productPickerPage), totalPages - 1)
    const start = page * PRODUCT_PICKER_PAGE_SIZE
    const pageItems = flat.slice(start, start + PRODUCT_PICKER_PAGE_SIZE)
    return { recent, browse, flat, page, totalPages, pageItems, start }
  }

  const addToCart = (product, rowIndex = null) => {
    const unit = product.unitType || 'CRTN'
    const resolved = getLastUnitPrice(product, unit)
    const unitPrice = resolved.unitPrice
    const priceMeta = {
      priceSource: resolved.priceSource,
      priceInvoiceNo: resolved.priceInvoiceNo,
      priceDate: resolved.priceDate,
      catalogPrice: catalogPriceOf(product),
      pricedFor: resolved.pricedFor,
    }

    // OPTIMISTIC UI: Instant update - React state updates are already synchronous and instant
    const qty = 1
    const itemDiscount = 0 // Default discount per item
    const rowTotal = (qty * unitPrice) - itemDiscount
    const vatAmount = Math.round((rowTotal * (vatPercent / 100)) * 100) / 100
    const lineTotal = rowTotal + vatAmount

    // If rowIndex is provided, replace that specific row
    if (rowIndex !== null && rowIndex >= 0 && rowIndex < cart.length) {
      const newCart = [...cart]
      newCart[rowIndex] = {
        ...newCart[rowIndex],
        rowId: newCart[rowIndex]?.rowId || createEmptyLine().rowId,
        productId: product.id,
        productName: product.nameEn,
        sku: product.sku,
        unitType: product.unitType || 'CRTN', // Fallback to CRTN if null
        qty: qty,
        unitPrice: unitPrice,
        discount: itemDiscount,
        vatAmount: vatAmount,
        lineTotal: lineTotal,
        ...priceMeta,
      }
      setCart(newCart)

      // Close dropdown IMMEDIATELY for this row
      setShowProductDropdown(prev => ({ ...prev, [rowIndex]: false }))
      setProductPickerRowIndex(null)
      setProductSearchTerms(prev => {
        const newTerms = { ...prev }
        delete newTerms[rowIndex]
        return newTerms
      })

      // Silent - cart update is visual feedback
    } else {
      // Otherwise, check if product already exists in cart
      const existingItemIndex = cart.findIndex(item => item.productId === product.id)

      if (existingItemIndex !== -1) {
        // Increment quantity of existing item
        setCart(cart.map((item, idx) => {
          if (idx === existingItemIndex) {
            const newQty = (typeof item.qty === 'number' ? item.qty : 0) + 1
            const itemDiscount = typeof item.discount === 'number' ? item.discount : 0
            const rowTotal = (newQty * item.unitPrice) - itemDiscount
            const vatAmount = Math.round((rowTotal * (vatPercent / 100)) * 100) / 100
            const lineTotal = rowTotal + vatAmount
            return { ...item, qty: newQty, discount: itemDiscount, vatAmount, lineTotal }
          }
          return item
        }))
        // Silent - quantity update is visual feedback
      } else {
        // Add new item to cart
        setCart(ensureCartRowIds([...cart, {
          productId: product.id,
          productName: product.nameEn,
          sku: product.sku,
          unitType: product.unitType || 'CRTN', // Fallback to CRTN if null
          qty: qty,
          unitPrice: unitPrice,
          discount: itemDiscount,
          vatAmount: vatAmount,
          lineTotal: lineTotal,
          ...priceMeta,
        }]))
        // Silent - cart update is visual feedback
      }

      // Close all dropdowns
      setShowProductDropdown({})
      setProductPickerRowIndex(null)
    }
  }

  /** Single selection path — always writes to drawerOwnerRowId via engine when available */
  const selectProduct = (product, rowIndex = null) => {
    if (!product) return
    if (interactionRef.current?.selectProductForOwner) {
      interactionRef.current.selectProductForOwner(product)
      return
    }
    // Fallback by index (edit load paths)
    const cartNow = cart
    let idx = rowIndex
    if (idx == null || idx < 0) idx = cartNow.findIndex((l) => !l.productId)
    if (idx < 0) return
    addToCart(product, idx)
    catalogForDrawer.recordProductBilled(product.id)
    setProductPickerRowIndex(null)
    const rowId = cartNow[idx]?.rowId
    if (rowId) {
      usePosInteractionStore.getState().setPointers({
        activeInvoiceRowId: rowId,
        editingRowId: rowId,
        focusedControl: 'qty',
      })
      usePosInteractionStore.getState().closeDrawer()
    }
  }

  /** Camera / gun scan: same product → qty+1; else fill row. Never stack blank rows. */
  const handleCameraProductMatched = useCallback((product) => {
    if (!product?.id) return { name: 'Unknown', qty: 1 }
    const name = product.nameEn || product.name || 'Product'
    const cartNow = cartRef.current || []
    const existingIdx = cartNow.findIndex((item) => item.productId === product.id)
    if (existingIdx >= 0) {
      const item = cartNow[existingIdx]
      const newQty = (typeof item.qty === 'number' ? item.qty : 0) + 1
      const unitPrice = typeof item.unitPrice === 'number' ? item.unitPrice : 0
      const itemDiscount = typeof item.discount === 'number' ? item.discount : 0
      const rowTotal = (newQty * unitPrice) - itemDiscount
      const vatAmount = Math.round((rowTotal * (vatPercent / 100)) * 100) / 100
      const lineTotal = rowTotal + vatAmount
      const next = [...cartNow]
      next[existingIdx] = { ...item, qty: newQty, vatAmount, lineTotal }
      const pruned = ensureAtMostOneTrailingEmptyRow(next, { ensureOne: false })
      flushSync(() => setCart(pruned))
      const s = usePosInteractionStore.getState()
      s.closeDrawer()
      const rowId = item.rowId
      if (rowId) {
        s.setPointers({
          activeInvoiceRowId: rowId,
          editingRowId: rowId,
          drawerOwnerRowId: null,
          focusedControl: 'qty',
        })
        interactionRef.current?.dispatch?.(Cmd.FOCUS_CELL, { rowId, control: 'qty' })
      }
      toast.success(`Qty ${newQty} · ${name}`, { id: 'pos-scan', duration: 1800 })
      return { name, qty: newQty }
    }
    interactionRef.current?.selectProductForOwner?.(product)
    const after = cartRef.current || []
    const ensured = ensureAtMostOneTrailingEmptyRow(after, { ensureOne: true })
    const afterEmptyCount = after.filter((l) => !l?.productId).length
    const ensuredEmptyCount = ensured.filter((l) => !l?.productId).length
    if (after.length !== ensured.length || afterEmptyCount !== ensuredEmptyCount) {
      flushSync(() => setCart(ensured))
    }
    toast.success(`Added ${name} · qty 1`, { id: 'pos-scan', duration: 1800 })
    return { name, qty: 1 }
  }, [vatPercent])
  handleCameraProductMatchedRef.current = handleCameraProductMatched

  const openProductPicker = (rowIndexOrId) => {
    if (isFormDisabled) return
    let cartNow = cart
    let rowId = typeof rowIndexOrId === 'string' ? rowIndexOrId : cartNow[rowIndexOrId]?.rowId
    if (!rowId && typeof rowIndexOrId === 'number') {
      const ensured = ensureCartRowIds(cartNow)
      const needs = ensured.some((l, i) => l.rowId !== cartNow[i]?.rowId)
      if (needs) {
        flushSync(() => setCart(ensured))
        cartNow = ensured
      }
      rowId = ensured[rowIndexOrId]?.rowId
    }
    if (!rowId) {
      interactionRef.current?.addRow?.()
      return
    }
    const idx = findLineIndexByRowId(cartNow, rowId)
    if (idx >= 0) {
      setProductPickerRowIndex(idx)
      setProductPickerPage(0)
      setProductHighlight(0)
      focusedCartRowRef.current = idx
    }
    interactionRef.current?.openDrawerForRow?.(rowId)
  }

  const closeProductPicker = () => {
    setProductPickerRowIndex(null)
    setProductPickerPage(0)
    usePosInteractionStore.getState().closeDrawer()
  }

  const addEmptyRow = () => {
    interactionRef.current?.addRow?.()
  }

  // Removed cart.length effect — drawer open is synchronous via COMMIT_ROW_AND_NEXT / ADD_ROW

  /** Cart Tab order: product → qty → unitPrice → discount → next row product */
  const focusCartField = (rowIndex, field) => {
    const line = cart[rowIndex]
    const rowId = line?.rowId
    if (!rowId) return
    if (field === 'product') {
      openProductPicker(rowId)
      return
    }
    interactionRef.current?.dispatch?.(Cmd.FOCUS_CELL, { rowId, control: field === 'unitPrice' ? 'unitPrice' : field })
  }

  const focusNextCartField = (rowIndex, field) => {
    const line = cart[rowIndex]
    if (!line?.rowId) return
    usePosInteractionStore.getState().setPointers({
      activeInvoiceRowId: line.rowId,
      editingRowId: line.rowId,
      focusedControl: field === 'unitPrice' ? 'unitPrice' : field,
    })
    interactionRef.current?.dispatch?.(Cmd.MOVE_NEXT_FIELD)
  }

  const trySelectProductFromSearch = (rowIndex) => {
    const term = (productSearchTerms[rowIndex] || '').trim()
    if (!term) {
      addEmptyRow()
      return
    }
    const lower = term.toLowerCase()
    const exact = products.find(p =>
      p.barcode?.toLowerCase() === lower ||
      p.sku?.toLowerCase() === lower ||
      p.nameEn?.toLowerCase() === lower
    )
    if (exact) {
      selectProduct(exact, rowIndex)
      return
    }
    const filtered = getFilteredProducts(rowIndex)
    if (filtered.length === 1) {
      selectProduct(filtered[0], rowIndex)
      return
    }
    if (filtered.length > 1) {
      openProductPicker(rowIndex)
      setProductHighlightByRow(prev => ({ ...prev, [rowIndex]: 0 }))
      return
    }
    addEmptyRow()
  }

  const handleProductSearchKeyDown = (e, rowIndex) => {
    // Arrow / Enter / Esc handled by KeyboardEngine (capture). Keep Tab passthrough.
    if (['Enter', 'Escape', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    void rowIndex
  }

  const handleCartNumericKeyDown = (e, rowIndex, field) => {
    // Enter / Tab handled by KeyboardEngine via data-pos-control.
    void e
    void rowIndex
    void field
  }

  const updateCartItem = (index, field, value) => {
    const newCart = [...cart]

    // Handle empty string for number fields
    const numValue = value === '' ? '' : (field === 'qty' || field === 'unitPrice' ? Number(value) : value)
    newCart[index] = { ...newCart[index], [field]: numValue }
    if (field === 'unitPrice') newCart[index].priceSource = 'manual'
    // P1-03: a different unit never keeps the old unit's price (auto-priced lines only; typed prices stay).
    if (field === 'unitType' && !isEditMode) {
      newCart[index] = repriceLine(newCart[index], customerItemPricesRef.current, vatPercent, customerKeyRef.current)
    }

    // Calculate: Total = (Qty × Price) - Discount, VAT = Total × vatPercent%, Amount = Total + VAT
    const qty = typeof newCart[index].qty === 'number' ? newCart[index].qty : 0
    const unitPrice = typeof newCart[index].unitPrice === 'number' ? newCart[index].unitPrice : 0
    const itemDiscount = typeof newCart[index].discount === 'number' ? newCart[index].discount : 0

    if (unitPrice > 0 && qty > 0) {
      const rowTotal = (qty * unitPrice) - itemDiscount
      const vatAmount = Math.round((rowTotal * (vatPercent / 100)) * 100) / 100
      const lineTotal = rowTotal + vatAmount

      newCart[index].vatAmount = vatAmount
      newCart[index].lineTotal = lineTotal
    } else {
      newCart[index].vatAmount = 0
      newCart[index].lineTotal = 0
    }

    setCart(newCart)
  }

  const removeFromCart = (index) => {
    undoApi.push({ cart, discount, discountInput })
    const next = cart.filter((_, i) => i !== index)
    setCart(next)
    const s = usePosInteractionStore.getState()
    s.closeDrawer()
    s.resetInteraction()
    setProductPickerRowIndex(null)
    // Avoid focus landing on empty "Click to search…" (which opens Products sidebar)
    requestAnimationFrame(() => {
      const remaining = next.find((l) => l?.productId)
      if (remaining?.rowId) {
        const qtyEl = qtyInputRefsByRowId.current[remaining.rowId]
        if (qtyEl && typeof qtyEl.focus === 'function') {
          try { qtyEl.focus({ preventScroll: true }) } catch { /* ignore */ }
          return
        }
      }
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur()
      }
    })
  }

  const calculateTotals = () => {
    if (isZeroInvoice) return { subtotal: 0, vatTotal: 0, grandTotal: 0 }
    const subtotal = cart.reduce((sum, item) => {
      const qty = typeof item.qty === 'number' ? item.qty : 0
      const unitPrice = typeof item.unitPrice === 'number' ? item.unitPrice : 0
      const itemDiscount = typeof item.discount === 'number' ? item.discount : 0
      const rowTotal = (qty * unitPrice) - itemDiscount
      return sum + rowTotal
    }, 0)

    const vatTotal = cart.reduce((sum, item) => sum + (item.vatAmount || 0), 0)
    const discountValue = typeof discount === 'number' ? discount : 0
    const roundOffValue = typeof roundOff === 'number' ? roundOff : 0
    const grandTotal = subtotal + vatTotal - discountValue + roundOffValue

    return { subtotal, vatTotal, grandTotal }
  }

  const handleAutoRoundOff = () => {
    if (isZeroInvoice) return
    const subtotal = cart.reduce((sum, item) => {
      const qty = typeof item.qty === 'number' ? item.qty : 0
      const unitPrice = typeof item.unitPrice === 'number' ? item.unitPrice : 0
      const itemDiscount = typeof item.discount === 'number' ? item.discount : 0
      return sum + (qty * unitPrice) - itemDiscount
    }, 0)
    const vatTotal = cart.reduce((sum, item) => sum + (item.vatAmount || 0), 0)
    const discountValue = typeof discount === 'number' ? discount : 0
    const calcTotal = subtotal + vatTotal - discountValue
    const rounded = Math.round(calcTotal)
    const diff = rounded - calcTotal
    if (Math.abs(diff) <= 1) {
      const v = parseFloat(diff.toFixed(2))
      setRoundOff(v)
      setRoundOffInput(v === 0 ? '0' : v.toString())
    }
  }

  const handleDownloadPdf = async (saleId, invoiceNo) => {
    try {
      const response = await salesAPI.getInvoicePdf(saleId, { layout: 'full' })
      const blob = response instanceof Blob ? response : new Blob([response], { type: 'application/pdf' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${invoiceNo || 'invoice'}.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
      toast.success('Invoice PDF downloaded', { id: 'invoice-pdf-download', duration: 3000 })
    } catch (error) {
      console.error('Failed to download PDF:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to download PDF')
    }
  }

  /** Hidden-iframe print — avoids pop-up blockers (do not window.open before fetch). */
  const printBlobViaIframe = (blob, downloadName, toastId) => {
    let settled = false
    const pdfUrl = URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob], { type: 'application/pdf' }))
    const iframe = document.createElement('iframe')
    iframe.setAttribute('title', 'Print document')
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:none;opacity:0;pointer-events:none'
    iframe.src = pdfUrl
    document.body.appendChild(iframe)

    const cleanup = () => {
      setTimeout(() => {
        if (iframe.parentNode) document.body.removeChild(iframe)
        URL.revokeObjectURL(pdfUrl)
      }, 10000)
    }

    const finish = (mode) => {
      if (settled) return
      settled = true
      toast.dismiss(toastId)
      if (mode === 'print') toast.success('Print dialog opened')
      cleanup()
    }

    const downloadFallback = () => {
      if (settled) return
      const a = document.createElement('a')
      a.href = pdfUrl
      a.download = downloadName
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      toast.dismiss(toastId)
      toast.success('PDF downloaded. Open it to print.')
      settled = true
      cleanup()
    }

    const trigger = () => {
      if (settled) return
      try {
        const win = iframe.contentWindow
        if (!win) {
          downloadFallback()
          return
        }
        win.focus()
        win.print()
        finish('print')
      } catch {
        downloadFallback()
      }
    }

    iframe.onload = () => setTimeout(trigger, 600)
    setTimeout(() => { if (!settled) trigger() }, 2500)
  }

  /** One-click print for specified format (A4, A5, 80mm, 58mm). */
  const handlePrintFormat = async (format, saleIdOverride) => {
    const saleId = saleIdOverride ?? lastCreatedInvoice?.id ?? (isEditMode ? editingSaleId : null)
    if (!saleId) {
      toast.error('No invoice to print. Save the invoice first.')
      return
    }
    const toastId = `print-${format}-toast`
    try {
      toast.loading(`Preparing ${format}...`, { id: toastId })
      const blob = await salesAPI.getInvoicePdf(saleId, { format, layout: 'auto' })
      if (!blob || (blob instanceof Blob && blob.size === 0)) {
        toast.dismiss(toastId)
        toast.error('PDF could not be generated')
        return
      }
      printBlobViaIframe(blob, `invoice_${saleId}_${format}.pdf`, toastId)
    } catch (error) {
      toast.dismiss(toastId)
      console.error('Print error:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to prepare PDF')
    }
  }

  /** Packing-list delivery note (no prices). */
  const handleDeliveryNotePrint = async (format = 'A4', saleIdOverride) => {
    const saleId = saleIdOverride ?? lastCreatedInvoice?.id ?? (isEditMode ? editingSaleId : null)
    if (!saleId) {
      toast.error('No invoice to print. Save the invoice first.')
      return
    }
    const toastId = 'delivery-note-print'
    try {
      toast.loading('Preparing delivery note...', { id: toastId })
      const blob = await salesAPI.getDeliveryNotePdf(saleId, { format, layout: 'auto' })
      if (!blob || (blob instanceof Blob && blob.size === 0)) {
        toast.dismiss(toastId)
        toast.error('Delivery note could not be generated')
        return
      }
      printBlobViaIframe(blob, `delivery_note_${saleId}.pdf`, toastId)
    } catch (error) {
      toast.dismiss(toastId)
      console.error('Delivery note print error:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to prepare delivery note')
    }
  }

  const handlePrintReceipt = async () => {
    console.log('Print Receipt Called')
    console.log('  - lastCreatedInvoice:', lastCreatedInvoice)

    if (!lastCreatedInvoice) {
      toast.error('No invoice to print. Please create an invoice first.')
      console.error('lastCreatedInvoice is null or undefined')
      return
    }

    const saleId = lastCreatedInvoice.id
    const invoiceNo = lastCreatedInvoice.invoiceNo

    console.log(`  - Sale ID: ${saleId}, Invoice No: ${invoiceNo}`)

    if (!saleId) {
      toast.error('Invalid sale ID. Cannot print invoice.')
      console.error('Sale ID is missing from lastCreatedInvoice')
      return
    }

    try {
      toast.loading('Generating PDF for printing...', { id: 'print-toast' })

      // Get the PDF blob - ensure it's a proper PDF file, not a link
      let pdfBlob
      try {
        pdfBlob = await salesAPI.getInvoicePdf(saleId, { layout: 'auto' })
      } catch (apiError) {
        console.error('PDF API Error:', apiError)
        toast.dismiss('print-toast')
        if (!apiError?._handledByInterceptor) toast.error(apiError.message || 'Failed to generate PDF. Please try again.')
        return
      }

      if (!pdfBlob) {
        toast.dismiss('print-toast')
        throw new Error('No PDF data received from server')
      }

      // Ensure it's a proper Blob (PDF file), not a string/link
      let blob
      if (pdfBlob instanceof Blob) {
        blob = pdfBlob
      } else if (typeof pdfBlob === 'string') {
        // If it's a string (link), that's an error
        toast.dismiss('print-toast')
        throw new Error('Received link instead of PDF file. PDF generation may have failed.')
      } else {
        blob = new Blob([pdfBlob], { type: 'application/pdf' })
      }

      // Validate blob is actually a PDF
      if (blob.size === 0) {
        toast.dismiss('print-toast')
        throw new Error('PDF is empty - invoice may not exist or PDF generation failed')
      }

      // Verify it's actually a PDF by checking type
      if (blob.type && !blob.type.includes('pdf')) {
        toast.dismiss('print-toast')
        throw new Error('Invalid file type received. Expected PDF file.')
      }

      // Create object URL from blob (PDF file, not a link)
      const pdfUrl = URL.createObjectURL(blob)

      // Use iframe approach to avoid pop-up blockers (works on mobile and desktop)
      const iframe = document.createElement('iframe')
      iframe.style.position = 'fixed'
      iframe.style.right = '0'
      iframe.style.bottom = '0'
      iframe.style.width = '0'
      iframe.style.height = '0'
      iframe.style.border = 'none'
      iframe.style.display = 'none'
      iframe.src = pdfUrl

      document.body.appendChild(iframe)

      // Function to trigger print from iframe
      const triggerPrint = () => {
        try {
          // Wait a bit for PDF to load in iframe
          setTimeout(() => {
            try {
              const iframeWindow = iframe.contentWindow
              if (iframeWindow) {
                iframeWindow.focus()
                iframeWindow.print()
                toast.dismiss('print-toast')
                toast.success('Print dialog opened')
              } else {
                // Fallback: try direct print
                window.print()
                toast.dismiss('print-toast')
                toast.success('Print dialog opened')
              }
            } catch (printErr) {
              console.error('Print trigger error:', printErr)
              // Fallback: download PDF and let user print manually
              const a = document.createElement('a')
              a.href = pdfUrl
              a.download = `invoice_${invoiceNo}.pdf`
              a.style.display = 'none'
              document.body.appendChild(a)
              a.click()
              document.body.removeChild(a)

              toast.dismiss('print-toast')
              showToast.info('PDF downloaded. Please open it and print manually.')
            }

            // Clean up iframe and URL after delay
            setTimeout(() => {
              if (iframe.parentNode) {
                document.body.removeChild(iframe)
              }
              URL.revokeObjectURL(pdfUrl)
            }, 10000)
          }, 1000) // Wait 1 second for PDF to load
        } catch (err) {
          console.error('Print setup error:', err)
          toast.dismiss('print-toast')
          if (!err?._handledByInterceptor) toast.error('Failed to open print dialog. PDF downloaded instead.')

          // Fallback: download PDF
          const a = document.createElement('a')
          a.href = pdfUrl
          a.download = `invoice_${invoiceNo}.pdf`
          a.style.display = 'none'
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)

          setTimeout(() => {
            if (iframe.parentNode) {
              document.body.removeChild(iframe)
            }
            URL.revokeObjectURL(pdfUrl)
          }, 1000)
        }
      }

      // Wait for iframe to load PDF
      iframe.onload = () => {
        triggerPrint()
      }

      // Fallback: trigger print after timeout even if onload doesn't fire
      setTimeout(() => {
        if (iframe.parentNode) {
          triggerPrint()
        }
      }, 2000)

    } catch (error) {
      console.error('Print error:', error)
      console.error('Error details:', {
        message: error?.message,
        response: error?.response?.data,
        status: error?.response?.status
      })

      toast.dismiss('print-toast')

      // Extract error message
      let errorMessage = 'Failed to prepare invoice for printing'

      if (error?.response?.status === 401) {
        errorMessage = 'Authentication required. Please login again.'
      } else if (error?.response?.status === 404) {
        errorMessage = 'Invoice not found. The invoice may have been deleted.'
      } else if (error?.response?.status >= 500) {
        errorMessage = 'Server error. Please try again later.'
      } else if (error?.response?.data?.message) {
        errorMessage = error.response.data.message
      } else if (error?.message) {
        errorMessage = error.message
      }

      toast.error(errorMessage)

      // Automatically try to download as fallback
      setTimeout(async () => {
        try {
          toast.loading('Downloading PDF as alternative...', { id: 'download-toast' })
          await handleDownloadPdf(saleId, invoiceNo)
          toast.dismiss('download-toast')
          toast.success('PDF downloaded. Open it and print manually.')
        } catch (downloadErr) {
          console.error('Download fallback also failed:', downloadErr)
          toast.dismiss('download-toast')
          if (!downloadErr?._handledByInterceptor) toast.error('Failed to download PDF. Please try again later.')
        }
      }, 1000)
    }
  }

  const handleWhatsAppShare = async () => {
    if (!lastCreatedInvoice) return

    try {
      const saleId = lastCreatedInvoice.id
      const invoiceNo = lastCreatedInvoice.invoiceNo || `INV-${saleId}`
      const customerName = selectedCustomer?.name || 'Cash Customer'
      const totals = calculateTotals()
      const date = new Date().toLocaleDateString()

      const message = `*Invoice ${invoiceNo}*\n\n` +
        `Customer: ${customerName}\n` +
        `Date: ${date}\n` +
        `Total: ${formatCurrency(totals.grandTotal)}\n\n` +
        `Please find the invoice attached.`

      const encodedMessage = encodeURIComponent(message)

      // Generate PDF blob first - ensure it's a PDF file, not a link
      toast.loading('Generating PDF for sharing...', { id: 'whatsapp-share' })

      let pdfBlob
      try {
        pdfBlob = await salesAPI.getInvoicePdf(saleId, { layout: 'full' })
      } catch (apiError) {
        console.error('PDF API Error:', apiError)
        toast.dismiss('whatsapp-share')
        if (!apiError?._handledByInterceptor) toast.error(apiError.message || 'Failed to generate PDF. Please try again.')
        return
      }

      // Validate it's a proper PDF blob, not a string/link
      if (!pdfBlob) {
        toast.dismiss('whatsapp-share')
        toast.error('No PDF data received from server')
        return
      }

      let blob
      if (pdfBlob instanceof Blob) {
        blob = pdfBlob
      } else if (typeof pdfBlob === 'string') {
        // If it's a string (link), that's an error - we need the PDF file
        toast.dismiss('whatsapp-share')
        toast.error('Received link instead of PDF file. PDF generation may have failed.')
        return
      } else {
        blob = new Blob([pdfBlob], { type: 'application/pdf' })
      }

      // Validate blob is actually a PDF file
      if (blob.size === 0) {
        toast.dismiss('whatsapp-share')
        toast.error('PDF is empty - invoice may not exist or PDF generation failed')
        return
      }

      // Verify it's actually a PDF by checking type
      if (blob.type && !blob.type.includes('pdf')) {
        toast.dismiss('whatsapp-share')
        toast.error('Invalid file type received. Expected PDF file.')
        return
      }

      // Download PDF file (not a link) so user can attach it
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.style.display = 'none'
      a.download = `invoice_${invoiceNo}.pdf`
      document.body.appendChild(a)
      a.click()

      // Clean up download link
      setTimeout(() => {
        window.URL.revokeObjectURL(url)
        document.body.removeChild(a)
      }, 100)

      // Open WhatsApp to customer when phone available (#56)
      const { getWhatsAppShareUrl } = await import('../../../utils/whatsapp')
      const whatsappUrl = getWhatsAppShareUrl(message, selectedCustomer?.phone)
      window.open(whatsappUrl, '_blank')

      toast.dismiss('whatsapp-share')
      toast.success('PDF downloaded. WhatsApp opened. Please attach the downloaded PDF file.')
    } catch (error) {
      console.error('WhatsApp share error:', error)
      toast.dismiss('whatsapp-share')
      if (!error?._handledByInterceptor) toast.error('Failed to share via WhatsApp')
    }
  }

  const handleEmailShare = async () => {
    if (!lastCreatedInvoice) return

    const saleId = lastCreatedInvoice.id
    const invoiceNo = lastCreatedInvoice.invoiceNo || `INV-${saleId}`
    let customerEmail = selectedCustomer?.email

    const sendEmail = async (email) => {
      try {
        toast.loading('Sending email...', { id: 'email-share' })
        const response = await salesAPI.sendInvoiceEmail(saleId, email)
        if (response.success) {
          toast.success(`Invoice sent to ${email}`, { id: 'email-share' })
        } else {
          toast.error(response.message || 'Failed to send email', { id: 'email-share' })
        }
      } catch (emailError) {
        console.error('Email send error:', emailError)
        toast.dismiss('email-share')
        // Fallback: Create mailto link
        const subject = encodeURIComponent(`Invoice ${invoiceNo}`)
        const body = encodeURIComponent(`Please find invoice ${invoiceNo} attached.\n\nThank you for your business!`)
        window.location.href = `mailto:${email}?subject=${subject}&body=${body}`
        showToast.info('Email client opened. Please attach the PDF manually if needed.')
      }
    }

    if (!customerEmail) {
      setDangerModal({
        isOpen: true,
        title: 'Send Invoice to Email',
        message: 'Enter the customer email address:',
        confirmLabel: 'Send Email',
        showInput: true,
        inputPlaceholder: 'customer@example.com',
        onConfirm: (val) => {
          if (!val?.trim()) {
            toast.error('Email address required')
            return
          }
          sendEmail(val.trim())
        }
      })
      return
    }

    await sendEmail(customerEmail)
  }

  const posReturnPath = location.pathname + location.search

  const handleCollectInLedger = () => {
    const sale = lastCreatedInvoice?.data
    const saleId = lastCreatedInvoice?.id
    const customerId = sale?.customerId ?? sale?.CustomerId ?? selectedCustomer?.id
    if (!customerId) {
      toast.error('Assign a customer to collect the balance in Customer Ledger.')
      return
    }
    if (isInvoiceFullySettled(sale)) {
      toast.error('This invoice has no outstanding balance.')
      return
    }
    setShowInvoiceOptionsModal(false)
    navigate(
      buildCustomerLedgerHref({
        customerId,
        recordPaymentSaleId: saleId,
        tab: 'payments'
      }),
      { state: { returnTo: returnTo || posReturnPath } }
    )
  }

  const handleCloseInvoiceOptions = async () => {
    setShowInvoiceOptionsModal(false)
    setLastCreatedInvoice(null)
    // Refresh all data after billing
    await Promise.all([
      loadProducts(),
      loadCustomers()
    ])
    // Clear cart and reset for new invoice
    handleNewInvoice()
  }

  const handleSave = async () => {
    // Prevent multiple clicks
    if (loading || loadingSale) {
      toast.error('Please wait, operation in progress...')
      return
    }

    if (cart.length === 0) {
      toast.error('Cart is empty')
      return
    }

    // A row with a product and qty but no price must not be dropped silently: the sale would save without it.
    const pricelessRows = findPricelessCartRows(cart, isZeroInvoice)
    if (pricelessRows.length > 0) {
      const names = pricelessRows.slice(0, 3).map(row => row.productName || `product ${row.productId}`).join(', ')
      toast.error(`${names} ${pricelessRows.length === 1 ? 'has' : 'have'} no selling price. Enter a price, or check "Free sample / Zero invoice".`)
      return
    }

    // Filter out empty rows. Allow unitPrice 0 when Free sample / Zero invoice is checked.
    const validCart = cart.filter(item => item.productId && item.qty > 0 && (isZeroInvoice ? true : (item.unitPrice > 0)))
    if (validCart.length === 0) {
      toast.error(isZeroInvoice ? 'Please add at least one product (qty > 0) for free sample.' : 'Please add at least one valid product with price > 0, or check "Free sample / Zero invoice" for zero-cost items.')
      return
    }

    // Validate quantities and prices (allow 0 price when Free sample)
    for (const item of validCart) {
      if (item.qty <= 0 || item.qty > 100000) {
        toast.error(`Invalid quantity for ${item.productName || 'product'}. Must be between 1 and 100,000.`)
        return
      }
      if (!isZeroInvoice && (item.unitPrice <= 0 || item.unitPrice > 1000000)) {
        toast.error(`Invalid price for ${item.productName || 'product'}. Must be between 0.01 and 1,000,000, or check "Free sample / Zero invoice" for zero-cost.`)
        return
      }
    }

    // CRITICAL: Show confirmation dialog for editing PAID or PARTIAL invoices
    if (isEditMode && editingSale) {
      const paymentStatus = editingSale.paymentStatus?.toLowerCase() || ''
      if (paymentStatus === 'paid' || paymentStatus === 'partial') {
        // Store data and show confirmation modal
        const totals = calculateTotals()
        const routeIdNumConfirm = selectedRouteId ? parseInt(selectedRouteId, 10) : null
        const selectedRouteConfirm = routeIdNumConfirm && routes?.length ? routes.find(r => Number(r.id) === routeIdNumConfirm) : null
        const branchIdNumConfirm = selectedRouteConfirm?.branchId != null ? Number(selectedRouteConfirm.branchId) : (selectedBranchId ? parseInt(selectedBranchId, 10) : null)

        // Validate payment amount before showing confirmation
        if (paymentMethod !== 'Pending' && paymentAmount) {
          const paymentAmountNum = parseFloat(paymentAmount)
          if (!isNaN(paymentAmountNum) && paymentAmountNum > totals.grandTotal) {
            toast.error(`Payment amount (${formatCurrency(paymentAmountNum)}) cannot exceed invoice total (${formatCurrency(totals.grandTotal)})`)
            return
          }
        }
        if (paymentMethod !== 'Pending' && totals.grandTotal > 0) {
          const effectiveAmount = (paymentAmount && !isNaN(parseFloat(paymentAmount))) ? parseFloat(paymentAmount) : totals.grandTotal
          if (effectiveAmount <= 0) {
            toast.error('Payment amount must be greater than zero. Enter the amount received or leave blank to use the invoice total.')
            return
          }
        }
        const saleData = {
          customerId: selectedCustomer?.id || null,
          items: validCart.map(item => ({
            productId: item.productId,
            unitType: item.unitType || 'CRTN',
            qty: Number(item.qty) || 0,
            unitPrice: isZeroInvoice ? 0 : (Number(item.unitPrice) || 0),
            discount: Number(item.discount) || 0
          })).filter(item => item.productId && item.qty > 0 && (isZeroInvoice || item.unitPrice > 0)),
          discount: isZeroInvoice ? 0 : (discount || 0),
          roundOff: isZeroInvoice ? 0 : (roundOff ?? 0),
          isZeroInvoice: !!isZeroInvoice,
          payments: (paymentMethod !== 'Pending' && totals.grandTotal > 0)
            ? [{
                method: paymentMethod,
                amount: (paymentAmount && !isNaN(parseFloat(paymentAmount)) && parseFloat(paymentAmount) > 0)
                  ? parseFloat(paymentAmount)
                  : totals.grandTotal
              }]
            : [],
          notes: notes || null,
          editReason: editReason || undefined,
          invoiceDate: invoiceDate ? `${invoiceDate}T12:00:00.000Z` : undefined,
          branchId: branchIdNumConfirm || undefined,
          routeId: routeIdNumConfirm || undefined
        }
        setPendingSaveData(saleData)
        setShowEditConfirmModal(true)
        return
      }
    }

    setLoading(true)
    try {
      const totals = calculateTotals()

      // Validate items before creating sale data
      if (!validCart || validCart.length === 0) {
        toast.error('Please add at least one product to the invoice')
        setLoading(false)
        return
      }

      // CRITICAL: Validate payment amount does not exceed grand total
      if (paymentMethod !== 'Pending' && paymentAmount) {
        const paymentAmountNum = parseFloat(paymentAmount)
        if (!isNaN(paymentAmountNum) && paymentAmountNum > totals.grandTotal) {
          toast.error(`Payment amount (${formatCurrency(paymentAmountNum)}) cannot exceed invoice total (${formatCurrency(totals.grandTotal)})`)
          setLoading(false)
          return
        }
      }
      // Payment amount must be greater than zero when recording a payment (non–zero invoice)
      if (paymentMethod !== 'Pending' && totals.grandTotal > 0) {
        const effectiveAmount = (paymentAmount && !isNaN(parseFloat(paymentAmount))) ? parseFloat(paymentAmount) : totals.grandTotal
        if (effectiveAmount <= 0) {
          toast.error('Payment amount must be greater than zero. Enter the amount received or leave blank to use the invoice total.')
          setLoading(false)
          return
        }
      }

      // Use the route's branch so backend never gets branch/route mismatch (backend validates route.BranchId === request.BranchId)
      const routeIdNum = selectedRouteId ? parseInt(selectedRouteId, 10) : null
      const selectedRoute = routeIdNum && routes?.length ? routes.find(r => Number(r.id) === routeIdNum) : null
      const branchIdNum = selectedRoute?.branchId != null ? Number(selectedRoute.branchId) : (selectedBranchId ? parseInt(selectedBranchId, 10) : null)

      const saleData = {
        customerId: selectedCustomer?.id || null,
        items: validCart.map(item => ({
          productId: item.productId,
          unitType: item.unitType || 'CRTN',
          qty: Number(item.qty) || 0,
          unitPrice: isZeroInvoice ? 0 : (Number(item.unitPrice) || 0),
          discount: Number(item.discount) || 0
        })).filter(item => item.productId && item.qty > 0 && (isZeroInvoice || item.unitPrice > 0)),
        discount: isZeroInvoice ? 0 : (discount || 0),
        roundOff: isZeroInvoice ? 0 : (roundOff ?? 0),
        isZeroInvoice: !!isZeroInvoice,
        // Only send payments with amount > 0 (zero invoice = no payment record; backend also skips amount <= 0)
        payments: (paymentMethod !== 'Pending' && totals.grandTotal > 0)
          ? [{
              method: paymentMethod,
              amount: (paymentAmount && !isNaN(parseFloat(paymentAmount)) && parseFloat(paymentAmount) > 0)
                ? parseFloat(paymentAmount)
                : totals.grandTotal
            }]
          : [],
        notes: notes || null,
        editReason: isEditMode ? editReason : undefined,
        invoiceDate: invoiceDate ? `${invoiceDate}T12:00:00.000Z` : undefined,
        branchId: branchIdNum || undefined,
        routeId: routeIdNum || undefined,
        ...(!isEditMode && customInvoiceNo?.trim() ? { invoiceNo: customInvoiceNo.trim() } : {})
      }

      // Final validation
      if (!saleData.items || saleData.items.length === 0) {
        toast.error('Please add at least one valid product to the invoice')
        setLoading(false)
        return
      }

      // Credit sales (Pending payment) require a customer for ledger and balance tracking
      if (paymentMethod === 'Pending' && !selectedCustomer?.id) {
        toast.error('Please select a customer for credit sales. Credit invoices must be linked to a customer.')
        setLoading(false)
        return
      }

      // Require branch and route only when the tenant has branches/routes configured (so revenue attribution is possible)
      const hasBranchesOrRoutes = (branches?.length ?? 0) > 0 || (routes?.length ?? 0) > 0
      if (hasBranchesOrRoutes && (!selectedBranchId || !selectedRouteId)) {
        toast.error('Please select Branch and Route before checkout. This ensures proper revenue attribution.', {
          duration: 6000,
          id: 'branch-route-required'
        })
        setLoading(false)
        return
      }

      // Only admins and owners can edit invoices
      if (isEditMode && user?.role?.toLowerCase() !== 'admin' && user?.role?.toLowerCase() !== 'owner') {
        toast.error('Only Administrators and Owners can edit invoices')
        setLoading(false)
        return
      }

      let response
      if (isEditMode && editingSaleId) {
        // Update existing sale - include RowVersion for concurrency control
        const updateData = {
          customerId: saleData.customerId,
          items: saleData.items,
          discount: saleData.discount,
          roundOff: saleData.roundOff ?? 0,
          payments: saleData.payments || [],
          notes: saleData.notes || null,
          isZeroInvoice: !!saleData.isZeroInvoice,
          ...(saleData.branchId != null && { branchId: saleData.branchId }),
          ...(saleData.routeId != null && { routeId: saleData.routeId }),
          ...(saleData.editReason && { editReason: saleData.editReason }),
          ...(editingSale?.rowVersion && { rowVersion: editingSale.rowVersion }),
          ...(saleData.invoiceDate && { invoiceDate: saleData.invoiceDate })
        }

        // Log the update request for debugging
        console.log('Updating invoice:', {
          saleId: editingSaleId,
          updateData,
          hasRowVersion: !!editingSale?.rowVersion,
          itemsCount: updateData.items?.length
        })

        response = await salesAPI.updateSale(editingSaleId, updateData)
        if (response?.success !== false && (response?.success || response?.data?.id)) {
          const invoiceNo = response.data?.invoiceNo
          const saleId = response.data?.id
          toast.success(`Invoice ${invoiceNo || editingSaleId} updated successfully!`, { id: 'invoice-update', duration: 4000 })

          window.dispatchEvent(new CustomEvent('dataUpdated'))

          // Refresh products and customers after update (non-blocking for better UX)
          Promise.all([
            loadProducts(),
            loadCustomers(),
          ]).catch(err => console.error('Error refreshing data:', err))

          // Clear edit mode and URL param
          setIsEditMode(false)
          setEditingSaleId(null)
          setEditingSale(null)
          setEditReason('')
          setCustomerChangedDuringEdit(false) // Reset customer change tracking
          setSearchParams({})

          // Store invoice data and show options modal
          if (saleId) {
            setLastCreatedInvoice({
              id: saleId,
              invoiceNo: invoiceNo,
              data: response.data
            })
            setScanModeOn(false)
            setShowInvoiceOptionsModal(true)

            // If we came from another page, offer to go back (with filters preserved in URL)
            if (returnTo) {
              setTimeout(() => {
                setDangerModal({
                  isOpen: true,
                  title: 'Update Successful',
                  message: `Invoice updated successfully! Return to ${getReturnLabel(returnTo)}?`,
                  confirmLabel: `Go to ${getReturnLabel(returnTo)}`,
                  onConfirm: () => navigate(returnTo)
                })
              }, 1000)
            }
          } else {
            // Clear cart and reset for new invoice
            handleNewInvoice()
          }
        } else {
          const errorMsg = response.message || response.errors?.[0] || 'Failed to update invoice'
          toast.error(errorMsg)
        }
      } else {
        // Create new sale
        console.log('📤 Sending Create Sale Request:')
        console.log('  - Full saleData:', JSON.stringify(saleData, null, 2))
        console.log('  - Items count:', saleData.items?.length)
        console.log('  - Items detail:', saleData.items)
        console.log('  - Customer ID:', saleData.customerId)
        console.log('  - Grand Total:', totals.grandTotal)
        console.log('  - Discount:', saleData.discount)
        console.log('  - Payments:', saleData.payments)

        response = await salesAPI.createSale({ ...saleData, externalReference: saleSubmitKeysRef.current.keyFor(saleData) })

        console.log('Create Sale Response:', response)

        if (response?.success !== false && (response?.success || response?.data?.id)) {
          // The invoice exists now; the next sale (even if identical) must get a new key.
          saleSubmitKeysRef.current.reset()
          const invoiceNo = response.data?.invoiceNo
          const saleId = response.data?.id

          if (!saleId) {
            console.error('Sale created but no ID returned:', response.data)
            toast.error('Invoice created but ID missing. Please refresh and check Sales list.')
            setLoading(false)
            return
          }

          toast.success(invoiceNo ? `Invoice #${invoiceNo} created successfully` : 'Invoice created successfully', { id: 'invoice-save', duration: 5000 })

          // Notify all pages (Sales Ledger, Customer Ledger, Dashboard) to refresh
          window.dispatchEvent(new CustomEvent('dataUpdated'))

          // Refresh products and customers after billing (non-blocking for better UX)
          Promise.all([
            loadProducts(),
            loadCustomers()
          ]).catch(err => console.error('Error refreshing data:', err))

          // Store invoice data and show options modal
          if (saleId) {
            setLastCreatedInvoice({
              id: saleId,
              invoiceNo: invoiceNo,
              data: response.data
            })
            setScanModeOn(false)
            setShowInvoiceOptionsModal(true)
          } else {
            // Clear cart and reset for new invoice if no saleId
            handleNewInvoice()
          }
        } else {
          toast.error(response.message || 'Failed to save sale')
        }
      }
    } catch (error) {
      if (error?._handledByInterceptor && !saveOutcomeIsUncertain(error)) return
      console.error('Error saving/updating invoice:', error)
      console.error('Error details:', {
        message: error?.message,
        response: error?.response?.data,
        status: error?.response?.status,
        statusText: error?.response?.statusText,
        isEditMode,
        url: error?.config?.url,
        method: error?.config?.method
      })

      if (isEditMode) {
        // Update-specific error handling
        let errorMsg = 'Failed to update invoice. Please try again.'

        if (error?.response) {
          // Server responded with error
          const responseData = error.response.data
          if (responseData?.message) {
            errorMsg = responseData.message
          } else if (responseData?.errors && Array.isArray(responseData.errors) && responseData.errors.length > 0) {
            errorMsg = responseData.errors[0]
          } else if (responseData?.error) {
            errorMsg = responseData.error
          } else if (error.response.status === 500) {
            errorMsg = 'Server error occurred. Please check backend logs for details.'
          } else if (error.response.status === 401) {
            errorMsg = 'Unauthorized. Please log in again.'
          } else if (error.response.status === 403) {
            errorMsg = 'You do not have permission to update invoices.'
          }
          if (error.response.status === 409 && editingSaleId) {
            toast.error(`Conflict: ${errorMsg}`, { duration: 8000 })
            loadSaleForEdit(editingSaleId).catch(() => {})
            return
          }
        } else if (error?.message) {
          // Network or other error
          errorMsg = error.message
        }

        toast.error(errorMsg, { duration: 6000 })
      } else {
        // Create-specific error handling
        let errorMsg = 'Failed to save sale'

        if (error.response?.status === 400) {
          // Extract detailed error message (support both camelCase and PascalCase from backend)
          const responseData = error.response.data || {}
          const msg = responseData.message ?? responseData.Message
          const errs = responseData.errors ?? responseData.Errors
          const responseJson = JSON.stringify(responseData, null, 2)
          console.log('400 Bad Request - Full Response:', responseJson)

          if (msg) {
            errorMsg = msg
          } else if (errs) {
            if (Array.isArray(errs)) {
              errorMsg = errs.join('\n')
            } else if (typeof errs === 'object') {
              const errorMessages = Object.entries(errs)
                .map(([field, msgs]) => `${field}: ${Array.isArray(msgs) ? msgs.join(', ') : msgs}`)
                .join('\n')
              errorMsg = errorMessages || 'Validation failed'
            }
          } else if (responseData?.title) {
            errorMsg = responseData.title
          } else {
            errorMsg = 'Bad request - check product/stock, branch-route match, and try again.'
          }
        } else if (error.response?.status === 403) {
          const apiMsg = error.response?.data?.message || ''
          const noRouteCase = (Array.isArray(error.response?.data?.errors) && error.response.data.errors.includes('NO_ROUTE_ASSIGNED')) || staffHasNoAssignments || (user?.role?.toLowerCase() === 'staff' && !selectedRouteId)
          errorMsg = apiMsg || (noRouteCase ? 'You have no route assigned. Ask your admin to assign you to a route before creating invoices.' : 'Access denied. You do not have permission to create this invoice.')
        } else if (error.response?.status === 500) {
          errorMsg = error.response?.data?.message || 'Server error. Check backend logs or try again.'
        } else if (error.response?.data?.message) {
          errorMsg = error.response.data.message
        } else if (error.message) {
          errorMsg = error.message
        }

        if (saveOutcomeIsUncertain(error)) {
          toast.error(uncertainSaveMessage('sales'), { duration: 10000, id: 'invoice-save' })
        } else {
          toast.error(errorMsg, { duration: 8000 })
        }

        // Log detailed error for debugging (stringify so "Object" shows actual content)
        console.log('Error occurred during save')
        console.log('Backend Error Response:', error.response?.data != null ? JSON.stringify(error.response.data, null, 2) : error.response?.data)
      }
    } finally {
      setLoading(false)
    }
  }

  const handleNewInvoice = () => {
    try { clearDraft?.() } catch (_) {}
    saleSubmitKeysRef.current.reset()
    undoApi.clear()
    usePosInteractionStore.getState().resetInteraction()
    setCart([])
    setSelectedCustomer(null)
    setPaymentMethod('Pending') // Default to credit invoice
    setPaymentAmount('')
    setNotes('')
    setDiscount(0)
    setDiscountInput('')
    setRoundOff(0)
    setRoundOffInput('')
    setIsZeroInvoice(false)
    setProductSearchTerms({}) // Clear all search terms
    setIsEditMode(false)
    setEditingSaleId(null)
    setEditingSale(null)
    setEditReason('')
    setCustomerChangedDuringEdit(false) // Reset customer change tracking
    setSearchParams({}) // Clear URL params
    setShowProductDropdown({}) // Close all dropdowns
    setLastCreatedInvoice(null)
    setCustomInvoiceNo('')
    setScanModeOn(false)
    salesAPI.getNextInvoiceNumber().then(res => {
      const num = res?.data ?? res?.invoiceNo ?? res
      if (typeof num === 'string' && num) {
        setNextInvoiceNumberPreview(num)
        setCustomInvoiceNo(num)
      }
    }).catch(() => {})
    // Reset invoice date to today
    const today = new Date()
    setInvoiceDate(localDateString(today))
  }

  const handleRepeatLastInvoice = async () => {
    try {
      setLoadingSale(true)
      const response = await salesAPI.getLastInvoice()
      if (response.success && response.data) {
        const lastSale = response.data
        // Load the sale for editing (reuse existing edit logic)
        const saleId = lastSale.id
        setSearchParams({ edit: saleId.toString() })
      } else {
        toast.error('No previous invoice found')
      }
    } catch (error) {
      toast.error('Failed to load last invoice: ' + (error.response?.data?.message || error.message))
    } finally {
      setLoadingSale(false)
    }
  }

  const handleHold = () => {
    const validItems = cart.filter(item => item.productId && (item.qty > 0 || item.qty === ''))
    if (validItems.length === 0) {
      toast.error('Add at least one item before holding')
      return
    }
    setHoldNameInput('')
    setShowHoldModal(true)
  }

  const handleHoldConfirm = async () => {
    const name = (holdNameInput || 'Held Invoice').trim()
    const validCart = cart.filter(item => item.productId && (Number(item.qty) > 0) && (Number(item.unitPrice) >= 0))
    if (validCart.length === 0) {
      toast.error('No valid items to hold')
      setShowHoldModal(false)
      return
    }
    try {
      const invoiceData = {
        cart: validCart,
        selectedCustomer: selectedCustomer ? { id: selectedCustomer.id, name: selectedCustomer.name } : null,
        invoiceDate,
        notes,
        discount,
        discountInput,
        roundOff: roundOff ?? 0,
        roundOffInput: roundOffInput ?? '',
        selectedBranchId,
        selectedRouteId
      }
      const response = await salesAPI.holdInvoice(name, invoiceData, roundOff ?? 0)
      if (response.success) {
        setHeldInvoices(prev => [{
          id: response.data.id,
          name: response.data.name,
          ...response.data.invoiceData,
          roundOff: response.data.roundOff != null ? response.data.roundOff : (roundOff ?? 0),
          createdAt: response.data.createdAt
        }, ...prev])
        handleNewInvoice()
        setShowHoldModal(false)
        toast.success(`Invoice held as "${name}"`)
      }
    } catch (error) {
      toast.error('Failed to hold invoice: ' + (error.response?.data?.message || error.message))
    }
  }

  const handleResume = (held) => {
    setCart(ensureCartRowIds(held.cart || []))
    const cust = held.selectedCustomer
    setSelectedCustomer(cust ? customers.find(c => c.id === cust.id) || cust : null)
    setInvoiceDate(held.invoiceDate || localDateString(new Date()))
    setNotes(held.notes || '')
    setDiscount(held.discount ?? 0)
    setDiscountInput(String(held.discountInput ?? ''))
    const ro = held.roundOff != null ? Number(held.roundOff) : 0
    setRoundOff(ro)
    setRoundOffInput(held.roundOffInput != null ? String(held.roundOffInput) : (ro === 0 ? '' : ro.toString()))
    setSelectedBranchId(held.selectedBranchId || '')
    setSelectedRouteId(held.selectedRouteId || '')
    setIsEditMode(false)
    setEditingSaleId(null)
    setEditingSale(null)
    setHeldInvoices(prev => prev.filter(h => h.id !== held.id))
    setShowResumeModal(false)
    toast.success(`Resumed "${held.name}"`)
  }

  const handleRemoveHeld = async (held) => {
    try {
      await salesAPI.deleteHeldInvoice(held.id)
      setHeldInvoices(prev => prev.filter(h => h.id !== held.id))
      toast.success('Held invoice removed')
    } catch (error) {
      toast.error('Failed to remove held invoice: ' + (error.response?.data?.message || error.message))
    }
  }

  // Disable form inputs while saving or loading a sale for edit (fixes ReferenceError: isFormDisabled is not defined)
  const isFormDisabled = loading || loadingSale
  handleSaveRef.current = handleSave
  handleHoldRef.current = handleHold
  handleNewInvoiceRef.current = handleNewInvoice
  removeFromCartRef.current = removeFromCart

  if (!barcodeEngineRef.current) {
    barcodeEngineRef.current = createBarcodeEngine({
      getProducts: () => productsRef.current || [],
      idleMs: 70,
      onMatch: (product) => {
        // Same path as camera scan: sell price from product, qty+1 if already on bill
        handleCameraProductMatchedRef.current?.(product)
      },
      onMiss: (code) => {
        toast.error(`No product for ${code}`, { id: 'pos-scan', duration: 2500 })
      },
    })
  }

  const getDraftSnapshot = useCallback(() => ({
    cart,
    discount,
    discountInput,
    selectedCustomer,
    paymentMethod,
    paymentAmount,
    notes,
    invoiceDate,
    selectedBranchId,
    selectedRouteId,
    roundOff,
    roundOffInput,
  }), [cart, discount, discountInput, selectedCustomer, paymentMethod, paymentAmount, notes, invoiceDate, selectedBranchId, selectedRouteId, roundOff, roundOffInput])

  const applyDraftRestore = useCallback(async (parsed) => {
    if (!parsed || isEditMode) return
    const ok = await askConfirm({
      title: 'Restore unsaved draft?',
      message: 'An unsaved POS draft from this browser was found. Restoring it replaces what is on the screen now.',
      confirmLabel: 'Restore draft',
    })
    if (!ok) return
    if (Array.isArray(parsed.cart)) setCart(ensureCartRowIds(parsed.cart))
    if (parsed.discount != null) setDiscount(parsed.discount)
    if (parsed.discountInput != null) setDiscountInput(parsed.discountInput)
    if (parsed.selectedCustomer) setSelectedCustomer(parsed.selectedCustomer)
    if (parsed.paymentMethod) setPaymentMethod(parsed.paymentMethod)
    if (parsed.paymentAmount != null) setPaymentAmount(parsed.paymentAmount)
    if (parsed.notes != null) setNotes(parsed.notes)
    if (parsed.invoiceDate) setInvoiceDate(parsed.invoiceDate)
    if (parsed.selectedBranchId != null) setSelectedBranchId(parsed.selectedBranchId)
    if (parsed.selectedRouteId != null) setSelectedRouteId(parsed.selectedRouteId)
    toast.success('Draft restored')
  }, [isEditMode, askConfirm])

  const { clearDraft } = usePosDraft({
    tenantId,
    userId: user?.id,
    readOnly: !!user?.supportReadOnly,
    enabled: !lastCreatedInvoice && !loadingSale && !user?.supportReadOnly,
    getSnapshot: getDraftSnapshot,
    onRestore: applyDraftRestore,
    isEditMode: isEditMode || !!searchParams.get('editId'),
  })

  const drawerOwnerRowId = usePosInteractionStore((s) => s.drawerOwnerRowId)
  const drawerOpen = usePosInteractionStore((s) => s.drawerOpen)
  const activeInvoiceRowId = usePosInteractionStore((s) => s.activeInvoiceRowId)

  const catalogSearchTerm = drawerOwnerRowId
    ? (productSearchTermsByRowId[drawerOwnerRowId] || '')
    : (productPickerRowIndex != null ? (productSearchTerms[productPickerRowIndex] || '') : '')

  const ownerSearchTerm = drawerOwnerRowId
    ? (productSearchTermsByRowId[drawerOwnerRowId] || '')
    : ''

  const catalogForDrawer = useProductCatalog({
    tenantId,
    userId: user?.id,
    readOnly: !!user?.supportReadOnly,
    products,
    cart,
    searchTerm: catalogSearchTerm,
    pageSize: PRODUCT_PICKER_PAGE_SIZE,
    page: productPickerPage,
  })
  catalogForDrawerRef.current = catalogForDrawer

  const getPickerPageItems = useCallback(() => catalogForDrawer.pageItems || [], [catalogForDrawer.pageItems])

  const interaction = usePosInteraction({
    cart,
    setCart,
    vatPercent,
    isFormDisabled,
    drawerSearchRef,
    rowElRefs: rowElRefsByRowId,
    qtyInputRefsByRowId,
    unitPriceInputRefsByRowId,
    discountInputRefsByRowId,
    getPickerPageItems,
    productHighlight,
    setProductHighlight,
    bumpPickerPage: (delta) => {
      setProductPickerPage((p) => Math.max(0, p + delta))
      setProductHighlight(delta > 0 ? 0 : Math.max(0, PRODUCT_PICKER_PAGE_SIZE - 1))
    },
    onRecordProductBilled: catalogForDrawer.recordProductBilled,
    getLastUnitPrice,
    onFocusCustomer: () => setShowCustomerSearch(true),
    onFocusPayment: () => { setPaymentPanelOpen(true); setShowPaymentSheet(true) },
    onOpenDiscountPopup: () => { if (!isZeroInvoice) setShowDiscountPopup(true) },
    onHold: () => handleHoldRef.current?.(),
    onSave: () => { if (!loading && !loadingSale) handleSaveRef.current?.() },
    onNewInvoice: () => handleNewInvoiceRef.current?.(),
    onUndo: () => {
      const snap = undoApi.undo()
      if (!snap) return
      setCart(ensureCartRowIds(snap.cart))
      setDiscount(snap.discount)
      setDiscountInput(snap.discountInput)
      toast.success('Undone')
    },
  })
  interactionRef.current = interaction

  // Prefer stable drawerOwnerRowId for picker index (no delayed effect for open)
  const pickerRowIndex = drawerOwnerRowId
    ? findLineIndexByRowId(cart, drawerOwnerRowId)
    : (productPickerRowIndex ?? -1)

  useEffect(() => {
    if (!drawerOwnerRowId) {
      if (productPickerRowIndex != null) setProductPickerRowIndex(null)
      return
    }
    if (pickerRowIndex >= 0 && pickerRowIndex !== productPickerRowIndex) {
      setProductPickerRowIndex(pickerRowIndex)
    }
  }, [drawerOwnerRowId, pickerRowIndex, productPickerRowIndex])

  useEffect(() => {
    if (!drawerOpen) return undefined
    const onPointerDown = (e) => {
      const t = e.target
      if (!(t instanceof Element)) return
      if (t.closest('[data-product-picker]')) return
      if (t.closest('.product-dropdown-container')) return
      closeProductPicker()
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [drawerOpen])

  void activeInvoiceRowId
  void selectionTick

  const totals = calculateTotals()
  const printableSaleId = lastCreatedInvoice?.id ?? (isEditMode ? editingSaleId : null)
  const printableInvoiceNo = lastCreatedInvoice?.invoiceNo
    ?? (isEditMode && editingSale ? editingSale.invoiceNo : null)
    ?? customInvoiceNo
    ?? nextInvoiceNumberPreview
    ?? ''
  const invoiceNoDisplay = isEditMode && editingSale
    ? editingSale.invoiceNo
    : (lastCreatedInvoice?.invoiceNo || customInvoiceNo || nextInvoiceNumberPreview || '(Auto)')

  const posHeader = (
      <>
      {/* Compact cashier header max 56px */}
      <div className="bg-primary-900 text-white px-2 sm:px-3 min-h-14 py-1.5 flex flex-wrap items-center justify-between gap-2 flex-shrink-0 md:flex-nowrap md:px-2.5">
        <div className="min-w-0 flex items-center gap-1.5 sm:gap-3 md:flex-1 md:gap-1.5 shrink">
          <button type="button" onClick={() => navigate('/dashboard')} className="hidden md:inline-flex xl:hidden h-touch w-touch items-center justify-center rounded-lg border border-white/30 bg-white/10 hover:bg-white/20 xl:h-9 xl:w-9" title="Back to Dashboard" aria-label="Back to Dashboard"><ArrowLeft className="h-5 w-5" /></button>
          <span className="hidden sm:inline md:hidden xl:inline text-sm sm:text-base font-bold tracking-wide whitespace-nowrap">Tax Invoice</span>
          <span className="hidden md:inline xl:hidden text-sm font-bold whitespace-nowrap">Invoice</span>
          <span className="md:hidden text-micro font-bold uppercase tracking-wide text-primary-200/70">INV</span>
          {isEditMode ? (
            <span
              className="font-mono text-xs sm:text-sm truncate text-amber-200 max-w-[6rem] sm:max-w-[8rem]"
              title="Invoice number is fixed after creation"
            >
              {invoiceNoDisplay}
            </span>
          ) : (
            <input
              type="text"
              value={customInvoiceNo}
              onChange={(e) => setCustomInvoiceNo(e.target.value)}
              className="font-mono text-xs sm:text-sm bg-white/10 border border-white/30 rounded px-2 py-1 w-16 min-w-0 sm:w-20 md:h-touch xl:h-9 lg:w-24 text-primary-100 placeholder:text-primary-200/60 focus:outline-none focus:ring-1 focus:ring-white/50"
              title="Invoice # (editable before save). Tab to continue · Enter to move to next field."
              placeholder={nextInvoiceNumberPreview || 'Auto'}
              maxLength={32}
              aria-label="Invoice number"
            />
          )}
          {printableSaleId && (
            <button
              type="button"
              onClick={() => handlePrintFormat('A4', printableSaleId)}
              title="Quick print invoice (A4)"
              className="md:hidden min-h-11 min-w-11 p-1.5 rounded flex items-center justify-center hover:bg-white/10 text-white"
              aria-label="Quick print invoice"
            >
              <Printer className="h-4 w-4" />
            </button>
          )}
          {printableSaleId && (
            <button
              type="button"
              onClick={() => handleDeliveryNotePrint('A4', printableSaleId)}
              title="Print delivery note (packing list, no prices)"
              className="md:hidden min-h-11 min-w-11 p-1.5 rounded flex items-center justify-center hover:bg-white/10 text-white"
              aria-label="Print delivery note"
            >
              <Package className="h-4 w-4" />
            </button>
          )}
          {printableSaleId && (
            <button
              type="button"
              onClick={() => handleDownloadPdf(printableSaleId, printableInvoiceNo)}
              title="Download invoice PDF"
              className="md:hidden min-h-11 min-w-11 lg:min-h-9 lg:min-w-9 p-1.5 rounded flex items-center justify-center hover:bg-white/10 text-white"
              aria-label="Download invoice PDF"
            >
              <Download className="h-4 w-4" />
            </button>
          )}
          {!staffHasNoAssignments && (
            <div className="hidden md:flex items-center gap-1.5">
              <div className="relative inline-flex min-w-0 w-[9rem] xl:w-[10rem] items-center">
                <select
                  aria-label="Branch"
                  value={selectedBranchId}
                  onChange={(e) => {
                    setSelectedBranchId(e.target.value)
                    setSelectedRouteId('')
                  }}
                  disabled={branchesRoutesLoading || branches.length === 0 || (!isAdminOrOwner(user) && branches.length === 1)}
                  className="h-touch w-full min-w-0 pl-2 pr-6 rounded-lg border-0 bg-white text-xs font-bold text-primary-900 disabled:opacity-60 appearance-none truncate xl:h-9"
                  title="Branch"
                >
                  <option value="">{branchesRoutesLoading ? '…' : 'Branch'}</option>
                  {branches.map(b => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-primary-700" aria-hidden />
              </div>
              <div className="relative inline-flex min-w-0 w-[9rem] xl:w-[10rem] items-center">
                <select
                  value={selectedRouteId}
                  aria-label="Route"
                  onChange={(e) => setSelectedRouteId(e.target.value)}
                  disabled={branchesRoutesLoading || routes.length === 0 || !selectedBranchId || (!isAdminOrOwner(user) && (selectedBranchId ? routes.filter(r => r.branchId === parseInt(selectedBranchId, 10)) : routes).length <= 1)}
                  className="h-touch w-full min-w-0 pl-2 pr-6 rounded-lg border-0 bg-white text-xs font-bold text-primary-900 disabled:opacity-60 appearance-none truncate xl:h-9"
                  title="Route"
                >
                  <option value="">Route</option>
                  {routes
                    .filter(r => !selectedBranchId || r.branchId === parseInt(selectedBranchId))
                    .map(r => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-primary-700" aria-hidden />
              </div>
            </div>
          )}
          <label className="relative hidden md:inline-flex h-touch shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-white px-2 text-xs font-bold text-primary-900 hover:bg-primary-50 xl:h-9 xl:gap-1.5 xl:px-2.5" title="Invoice date">
            <CalendarDays className="h-4 w-4 text-primary-700" aria-hidden />
            <span className="xl:hidden">{invoiceDate ? new Date(`${invoiceDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'Date'}</span>
            <span className="hidden xl:inline">{invoiceDate ? new Date(`${invoiceDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) : 'Date'}</span>
            <input
              type="date"
              aria-label="Invoice date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              onClick={(e) => { try { e.currentTarget.showPicker?.() } catch { /* native picker unavailable */ } }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
        </div>
        <div className="hidden md:flex items-center gap-1.5 flex-shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setPosMenu((m) => (m === 'hold' ? null : 'hold'))}
              aria-haspopup="menu"
              aria-expanded={posMenu === 'hold'}
              className="relative inline-flex h-touch items-center gap-1 rounded-lg border border-white/40 bg-white/15 px-2.5 text-sm font-bold text-white hover:bg-white/25 xl:h-9"
              title="Hold (F6), resume a held bill, or repeat the last bill"
            >
              Hold
              <ChevronDown className="h-4 w-4" aria-hidden />
              {heldInvoices.length > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white">{heldInvoices.length}</span>
              )}
            </button>
            {posMenu === 'hold' && (
              <div role="menu" className="absolute right-0 top-11 z-[80] w-60 rounded-xl border border-neutral-200 bg-white p-1.5 text-neutral-900 shadow-xl">
                <button role="menuitem" type="button" disabled={isFormDisabled || cart.filter(i => i.productId && (Number(i.qty) > 0)).length === 0} onClick={() => { setPosMenu(null); handleHold() }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <Bookmark className="h-4 w-4 text-neutral-500" aria-hidden /> Hold this bill <span className="ml-auto text-xs font-normal text-neutral-500">F6</span>
                </button>
                <button role="menuitem" type="button" disabled={isFormDisabled || heldInvoices.length === 0 || loadingHeldInvoices} onClick={() => { setPosMenu(null); setShowResumeModal(true) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <RotateCcw className="h-4 w-4 text-neutral-500" aria-hidden /> Resume held bill {heldInvoices.length > 0 && <span className="ml-auto rounded-full bg-red-500 px-2 text-xs font-bold text-white">{heldInvoices.length}</span>}
                </button>
                <button role="menuitem" type="button" disabled={isFormDisabled || loadingSale} onClick={() => { setPosMenu(null); handleRepeatLastInvoice() }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <RefreshCw className="h-4 w-4 text-neutral-500" aria-hidden /> Repeat last bill
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleNewInvoice}
            className="inline-flex h-touch items-center gap-1 rounded-lg bg-white px-3 text-sm font-extrabold text-primary-900 hover:bg-primary-50 xl:h-9"
            title="New invoice (F10)"
          >
            <Plus className="h-4 w-4" aria-hidden /> New
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setPosMenu((m) => (m === 'more' ? null : 'more'))}
              aria-haspopup="menu"
              aria-expanded={posMenu === 'more'}
              aria-label="More actions"
              className="inline-flex h-touch w-touch items-center justify-center rounded-lg border border-white/40 bg-white/15 text-lg font-bold leading-none text-white hover:bg-white/25 xl:h-9 xl:w-9"
              title="Print, delivery note, refresh"
            >
              ⋯
            </button>
            {posMenu === 'more' && (
              <div role="menu" className="absolute right-0 top-11 z-[80] w-64 rounded-xl border border-neutral-200 bg-white p-1.5 text-neutral-900 shadow-xl">
                <button role="menuitem" type="button" disabled={!printableSaleId} onClick={() => { setPosMenu(null); handlePrintFormat('A4', printableSaleId) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <Printer className="h-4 w-4 text-neutral-500" aria-hidden /> Print invoice {!printableSaleId && <span className="ml-auto text-xs font-normal text-neutral-500">save first</span>}
                </button>
                <button role="menuitem" type="button" disabled={!printableSaleId} onClick={() => { setPosMenu(null); handleDeliveryNotePrint('A4', printableSaleId) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <Package className="h-4 w-4 text-neutral-500" aria-hidden /> Delivery note {!printableSaleId && <span className="ml-auto text-xs font-normal text-neutral-500">save first</span>}
                </button>
                {printableSaleId && (
                  <button role="menuitem" type="button" onClick={() => { setPosMenu(null); handleDownloadPdf(printableSaleId, printableInvoiceNo) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100">
                    <Download className="h-4 w-4 text-neutral-500" aria-hidden /> Download PDF
                  </button>
                )}
                <button role="menuitem" type="button" disabled={refreshingData} onClick={() => { setPosMenu(null); handleRefreshData() }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <RefreshCw className={`h-4 w-4 text-neutral-500 ${refreshingData ? 'animate-spin' : ''}`} aria-hidden /> Refresh products
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="flex md:hidden items-center gap-1.5 flex-shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setPosMenu((m) => (m === 'hold' ? null : 'hold'))}
              aria-haspopup="menu"
              aria-expanded={posMenu === 'hold'}
              aria-label="Hold, resume or repeat a bill"
              className="relative inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-lg border border-white/30 bg-white/15 px-2.5 text-white transition-colors active:bg-white/25"
            >
              <Bookmark className="h-4 w-4" aria-hidden />
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              {heldInvoices.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-micro font-bold text-white">{heldInvoices.length}</span>
              )}
            </button>
            {posMenu === 'hold' && (
              <div role="menu" className="absolute right-0 top-12 z-[80] w-56 rounded-xl border border-neutral-200 bg-white p-1.5 text-neutral-900 shadow-xl">
                <button role="menuitem" type="button" disabled={isFormDisabled || cart.filter(i => i.productId && (Number(i.qty) > 0)).length === 0} onClick={() => { setPosMenu(null); handleHold() }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <Bookmark className="h-4 w-4 text-neutral-500" aria-hidden /> Hold this bill <span className="ml-auto text-xs font-normal text-neutral-500">F6</span>
                </button>
                <button role="menuitem" type="button" disabled={isFormDisabled || heldInvoices.length === 0 || loadingHeldInvoices} onClick={() => { setPosMenu(null); setShowResumeModal(true) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <RotateCcw className="h-4 w-4 text-neutral-500" aria-hidden /> Resume held bill {heldInvoices.length > 0 && <span className="ml-auto rounded-full bg-red-500 px-2 text-xs font-bold text-white">{heldInvoices.length}</span>}
                </button>
                <button role="menuitem" type="button" disabled={isFormDisabled || loadingSale} onClick={() => { setPosMenu(null); handleRepeatLastInvoice() }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-neutral-100 disabled:opacity-40">
                  <RefreshCw className="h-4 w-4 text-neutral-500" aria-hidden /> Repeat last bill
                </button>
              </div>
            )}
          </div>
          <button
            onClick={handleNewInvoice}
            aria-label="New invoice"
            className="inline-flex h-11 min-w-11 items-center justify-center rounded-lg bg-white px-3 text-xs font-bold text-primary-900 transition-colors active:bg-primary-50"
          >
            New
          </button>
        </div>
      </div>

      {posMenu && <div className="fixed inset-0 z-[75]" onClick={() => setPosMenu(null)} aria-hidden />}

      {/* Hold Invoice Modal */}
      {showHoldModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-sm w-full p-4">
            <h3 className="text-lg font-bold text-neutral-900 mb-2">Hold Invoice</h3>
            <p className="text-sm text-neutral-600 mb-3">Save this invoice to resume later. Enter a name (optional):</p>
            <input
              type="text"
              placeholder="e.g. Customer interrupted, Table 5"
              value={holdNameInput}
              onChange={(e) => setHoldNameInput(e.target.value)}
              className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleHoldConfirm()}
            />
            <div className="flex gap-2 mt-4">
              <button
                onClick={() => setShowHoldModal(false)}
                className="flex-1 px-3 py-2 text-sm font-medium text-neutral-700 bg-neutral-100 rounded-lg hover:bg-neutral-200"
              >
                Cancel
              </button>
              <button
                onClick={handleHoldConfirm}
                className="flex-1 px-3 py-2 text-sm font-medium text-white bg-warning rounded-lg hover:bg-amber-700"
              >
                Hold
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resume Held Invoice Modal */}
      {showResumeModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full max-h-[80vh] flex flex-col">
            <div className="p-4 border-b flex items-center justify-between">
              <h3 className="text-lg font-bold text-neutral-900">Resume Held Invoice</h3>
              <button onClick={() => setShowResumeModal(false)} className="p-1 rounded hover:bg-neutral-100">
                <X className="h-5 w-5 text-neutral-500" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {heldInvoices.length === 0 ? (
                <p className="text-sm text-neutral-500">No held invoices.</p>
              ) : (
                heldInvoices.map((held) => {
                  const itemCount = (held.cart || []).filter(i => i.productId).length
                  const subtotal = (held.cart || []).reduce((s, i) => s + (Number(i.lineTotal) || 0), 0)
                  return (
                    <div key={held.id} className="border border-neutral-200 rounded-lg p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-neutral-900 truncate">{held.name}</p>
                        <p className="text-xs text-neutral-500">
                          {itemCount} item(s) · {currency} {subtotal.toFixed(2)}
                          {held.selectedCustomer?.name && ` · ${held.selectedCustomer.name}`}
                        </p>
                      </div>
                      <div className="flex gap-1 flex-shrink-0">
                        <button
                          onClick={() => handleResume(held)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-success rounded hover:bg-emerald-700"
                        >
                          Resume
                        </button>
                        <button
                          onClick={() => handleRemoveHeld(held)}
                          className="px-2 py-1.5 text-xs font-medium text-neutral-600 hover:text-error hover:bg-error-bg rounded"
                          title="Discard"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Invoice discount popup (PO-style) */}
      {showDiscountPopup && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={() => setShowDiscountPopup(false)}>
          <div
            className="bg-white rounded-lg shadow-xl w-full max-w-sm border border-neutral-200"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Invoice discount"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
              <h3 className="text-sm font-bold text-neutral-900">Invoice Discount</h3>
              <button type="button" onClick={() => setShowDiscountPopup(false)} className="p-1 rounded hover:bg-neutral-100" aria-label="Close">
                <X className="h-4 w-4 text-neutral-500" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="flex gap-1 p-0.5 bg-neutral-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setDiscountMode('flat')}
                  className={`flex-1 h-9 text-xs font-medium rounded ${discountMode === 'flat' ? 'bg-white shadow text-neutral-900' : 'text-neutral-600'}`}
                >
                  Flat {currency}
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountMode('percent')}
                  className={`flex-1 h-9 text-xs font-medium rounded ${discountMode === 'percent' ? 'bg-white shadow text-neutral-900' : 'text-neutral-600'}`}
                >
                  Percent %
                </button>
              </div>
              {discountMode === 'flat' ? (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Discount ({currency})</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    disabled={isFormDisabled || isZeroInvoice}
                    className="w-full h-10 px-3 border border-neutral-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="0.00"
                    value={discountInput}
                    onChange={(e) => {
                      const value = e.target.value
                      if (value === '' || /^\d*\.?\d*$/.test(value)) {
                        undoApi.push({ cart, discount, discountInput })
                        setDiscountInput(value)
                        const numValue = value === '' ? 0 : parseFloat(value)
                        setDiscount(isNaN(numValue) ? 0 : numValue)
                      }
                    }}
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Discount (%)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    disabled={isFormDisabled || isZeroInvoice}
                    className="w-full h-10 px-3 border border-neutral-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="0"
                    value={discountPercentInput}
                    onChange={(e) => {
                      const value = e.target.value
                      if (value === '' || /^\d*\.?\d*$/.test(value)) {
                        setDiscountPercentInput(value)
                        const pct = value === '' ? 0 : parseFloat(value)
                        const amt = isNaN(pct) ? 0 : Math.round((totals.subtotal * (pct / 100)) * 100) / 100
                        setDiscount(amt)
                        setDiscountInput(amt === 0 ? '' : amt.toFixed(2))
                      }
                    }}
                  />
                </div>
              )}
              <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3 space-y-1.5 text-xs">
                <div className="flex justify-between"><span className="text-neutral-600">Gross</span><span className="font-semibold tabular-nums">{currency} {(totals.subtotal + totals.vatTotal).toFixed(2)}</span></div>
                <div className="flex justify-between"><span className="text-error">Discount</span><span className="font-semibold text-error tabular-nums">-{currency} {Number(discount || 0).toFixed(2)}</span></div>
                <div className="flex justify-between"><span className="text-neutral-600">VAT {vatPercent}%</span><span className="font-semibold tabular-nums">{currency} {totals.vatTotal.toFixed(2)}</span></div>
                <div className="flex justify-between border-t border-neutral-200 pt-1.5"><span className="font-bold text-neutral-900">Net</span><span className="font-bold tabular-nums">{currency} {totals.grandTotal.toFixed(2)}</span></div>
              </div>
              <button
                type="button"
                onClick={() => setShowDiscountPopup(false)}
                className="w-full h-10 text-sm font-semibold bg-primary-600 text-white rounded-md hover:bg-primary-700"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {returnTo && (
        <div className="bg-slate-700 text-white px-3 sm:px-6 py-1 flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => navigate(returnTo)}
            className="flex items-center gap-1.5 text-xs font-medium text-primary-200 hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to {getReturnLabel(returnTo)}
          </button>
        </div>
      )}

      {isEditMode && (
        <div className="bg-yellow-500 text-white px-3 py-1 flex items-center justify-center gap-2 flex-shrink-0">
          <AlertTriangle className="h-3.5 w-3.5" />
          <span className="text-xs font-semibold">EDIT MODE: Invoice #{editingSaleId}</span>
        </div>
      )}

      {loadingSale && (
        <div className="bg-primary-500 text-white px-3 py-1 flex items-center justify-center gap-2 flex-shrink-0">
          <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-white"></div>
          <span className="text-xs font-semibold">Loading invoice...</span>
        </div>
      )}

      </>
  )

  const branchSelectDisabled = branchesRoutesLoading || branches.length === 0 || (!isAdminOrOwner(user) && branches.length === 1)
  const routeSelectDisabled = branchesRoutesLoading || routes.length === 0 || !selectedBranchId || (!isAdminOrOwner(user) && (selectedBranchId ? routes.filter(r => r.branchId === parseInt(selectedBranchId, 10)) : routes).length <= 1)
  const routesForBranch = routes.filter(r => !selectedBranchId || r.branchId === parseInt(selectedBranchId))
  const metaSummary = [
    branches.find(b => String(b.id) === String(selectedBranchId))?.name || 'Branch',
    routes.find(r => String(r.id) === String(selectedRouteId))?.name || 'Route',
    /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate || '') ? `${invoiceDate.slice(8, 10)}-${invoiceDate.slice(5, 7)}` : 'Date'
  ].join(' · ')

  const posToolbar = (
      <>
      {/* Compact meta toolbar 48px */}
      <div className="bg-white border-b border-[#E5E7EB] px-2 sm:px-3 min-h-12 flex items-center flex-shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full py-1">
          <div className="relative min-w-[10rem] flex-1 sm:flex-none sm:w-52">
            {selectedCustomer ? (
              <button
                type="button"
                ref={customerInputRef}
                onClick={() => setShowCustomerSearch(true)}
                className="w-full h-11 lg:h-9 px-2 text-left text-xs font-semibold border border-neutral-300 rounded-md hover:bg-neutral-50 truncate"
                title="Change customer (F2)"
              >
                {selectedCustomer.name}
              </button>
            ) : (
              <div className="relative">
                <input
                  ref={customerInputRef}
                  type="text"
                  placeholder="Customer (F2)..."
                  value={customerSearchTerm}
                  onChange={(e) => {
                    setCustomerSearchTerm(e.target.value)
                    setShowQuickCustomerDropdown(true)
                  }}
                  onFocus={() => setShowQuickCustomerDropdown(true)}
                  onBlur={() => setTimeout(() => setShowQuickCustomerDropdown(false), 150)}
                  aria-label="Customer name or phone" className="w-full h-touch px-2 border border-neutral-300 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
                {showQuickCustomerDropdown && (
                  <div className="absolute left-0 right-0 mt-1 bg-white border border-neutral-200 rounded-lg shadow-lg z-50 max-h-48 overflow-y-auto">
                    <div
                      className="p-2 hover:bg-primary-50 cursor-pointer border-b border-neutral-100"
                      onMouseDown={(e) => { e.preventDefault(); setSelectedCustomer(null); setCustomerSearchTerm(''); setShowQuickCustomerDropdown(false); if (isEditMode) setCustomerChangedDuringEdit(true) }}
                    >
                      <p className="font-medium text-neutral-900 text-xs">Cash Customer</p>
                    </div>
                    {filteredCustomers.slice(0, 8).map((c) => (
                      <div
                        key={c.id}
                        className="p-2 hover:bg-primary-50 cursor-pointer"
                        onMouseDown={(e) => { e.preventDefault(); setSelectedCustomer(c); setCustomerSearchTerm(''); setShowQuickCustomerDropdown(false); if (isEditMode) setCustomerChangedDuringEdit(true) }}
                      >
                        <p className="font-medium text-neutral-900 text-xs">{c.name}</p>
                        {c.phone && <p className="text-micro text-neutral-500">{c.phone}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          {selectedCustomer && (
            <span className="hidden lg:inline text-micro text-neutral-500 truncate max-w-[12rem]" title={[selectedCustomer.phone, selectedCustomer.address, selectedCustomer.trn].filter(Boolean).join(' · ')}>
              {[selectedCustomer.phone, selectedCustomer.address, selectedCustomer.trn ? `TRN ${selectedCustomer.trn}` : null].filter(Boolean).join(' · ') || '—'}
            </span>
          )}
          {selectedCustomer && selectedCustomer.id !== 'cash' && (Number(selectedCustomer?.balance) || 0) !== 0 && (
            <span className={`md:hidden shrink-0 text-micro font-semibold tabular-nums ${selectedCustomer?.balance < 0 ? 'text-[#10B981]' : 'text-error-fg'}`}>
              {selectedCustomer?.balance < 0 ? 'Cr' : 'Due'} {formatCurrency(Math.abs(Number(selectedCustomer?.balance) || 0))}
            </span>
          )}
          {selectedCustomer && selectedCustomer.id !== 'cash' && (() => {
            const bal = Number(selectedCustomer?.balance) || 0
            return (
              <div
                className={`hidden md:block rounded-lg border px-3 py-1.5 leading-tight ${bal > 0 ? 'border-error-border bg-error-bg text-error-fg' : bal < 0 ? 'border-success-border bg-success-bg text-success-fg' : 'border-neutral-300 bg-white text-neutral-700'}`}
                title="Customer balance"
              >
                <span className="block text-xs font-bold">{bal > 0 ? 'Balance due' : bal < 0 ? 'Credit' : 'Balance'}</span>
                <span className="block text-base font-extrabold tabular-nums">{formatCurrency(Math.abs(bal))}</span>
              </div>
            )
          })()}
          <button
            type="button"
            onClick={() => setScanModeOn((v) => !v)}
            disabled={isFormDisabled}
            className={`hidden md:inline-flex h-touch items-center gap-1.5 rounded-lg border-2 px-3 text-sm font-bold disabled:opacity-50 xl:h-9 ${scanModeOn ? 'border-warning bg-amber-500 text-white' : 'border-primary-600 bg-primary-50 text-primary-700 hover:bg-primary-100'}`}
            title={scanModeOn ? 'Stop camera scan' : 'Start continuous camera scan'}
            aria-pressed={scanModeOn}
          >
            <ScanBarcode className="h-5 w-5" aria-hidden />
            Scan
          </button>
          {/* Phones: branch, route and date collapse into one line that opens a sheet, so the cart stays on screen. */}
          <button
            type="button"
            onClick={() => setShowMetaSheet(true)}
            disabled={isFormDisabled}
            className="md:hidden flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-neutral-300 bg-white px-3 text-left text-sm disabled:opacity-50"
            aria-label={`Change branch, route and date. Now ${metaSummary}`}
          >
            <span className="min-w-0 truncate">{staffHasNoAssignments ? (invoiceDate || 'Date') : metaSummary}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
          </button>
          {staffHasNoAssignments && (
            <span className="text-micro text-warning-fg flex items-center gap-1">
              <AlertTriangle className="h-3.5 w-3.5" /> No branch/route
            </span>
          )}
          <span className="hidden h-10 items-center rounded-full bg-primary-50 px-3 text-sm font-bold text-primary-700 md:inline-flex lg:hidden" aria-live="polite">Items {cart.length}</span>
          <button
            type="button"
            onClick={addEmptyRow}
            disabled={isFormDisabled}
            className="hidden lg:inline-flex h-11 lg:h-9 px-2.5 text-xs font-semibold bg-primary-600 text-white rounded-md hover:bg-primary-700 disabled:opacity-50 items-center gap-1"
            title="Add row (F3)"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Row
          </button>
        </div>
        {selectedCustomer && selectedCustomer.id !== 'cash' && (() => {
          const creditLimit = Number(selectedCustomer?.creditLimit) || 0
          const customerBalance = Number(selectedCustomer?.balance) || 0
          const invoiceTotal = totals.grandTotal || 0
          const totalAfterInvoice = customerBalance + invoiceTotal
          if (creditLimit > 0 && totalAfterInvoice > creditLimit) {
            return (
              <div className="mt-1 flex items-center gap-1.5 px-2 py-1 bg-warning-bg border border-warning-border rounded text-micro text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                Credit limit exceeded (Limit: {formatCurrency(creditLimit)})
              </div>
            )
          }
          return null
        })()}
      </div>

      </>
  )

  const posBody = (
      <>
        {/* Invoice table scroll region only */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden w-full bg-neutral-50">
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
          <div ref={tableScrollRef} className="flex-1 min-w-0 overflow-y-auto px-1 py-0.5 md:pb-0">
            {lastPricesUnavailable && (
              <p role="status" className="mx-1 mb-1 rounded border border-warning bg-warning-bg px-2 py-1 text-xs text-warning-fg">
                This customer’s last prices could not be loaded. Catalog prices are shown — check prices before saving.
              </p>
            )}
            {/* Desktop Table View */}
            <div className="hidden md:flex md:flex-col md:h-full bg-white rounded-lg border border-neutral-300 shadow-sm overflow-x-hidden lg:overflow-x-auto">
              <div>
                <table className="w-full text-xs sm:text-sm border-collapse" style={{ tableLayout: 'auto' }}>
                  <thead className="bg-neutral-100 border-b border-neutral-300 sticky top-0 z-20">
                    <tr>
                      <th className="px-1 sm:px-1.5 py-1 text-center lg:text-left font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-10 text-xs sticky left-0 z-[2] bg-neutral-100">SL<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">رقم</span></th>
                      <th className="px-1 sm:px-1.5 py-1 text-left font-bold text-neutral-900 border-r border-neutral-300 text-xs lg:w-[28%] max-w-xs lg:sticky lg:left-10 z-[2] bg-neutral-100">Description<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">التفاصيل</span></th>
                      <th className="px-1 sm:px-1.5 py-1 text-center font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-20 lg:w-28 text-xs">Qty<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">الكمية</span></th>
                      <th className="px-1 sm:px-1.5 py-1 text-center font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-16 text-xs">Unit<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">الوحدة</span></th>
                      <th className="px-1 sm:px-1.5 py-1 text-right font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-24 lg:w-32 text-xs">Unit Price<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">سعر الوحدة</span></th>
                      <th className="hidden lg:table-cell px-1 sm:px-1.5 py-1 text-right font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-20 text-xs">Total<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">الإجمالي</span></th>
                      <th className="hidden lg:table-cell px-1 sm:px-1.5 py-1 text-right font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-20 lg:w-28 text-xs">Discount<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">خصم</span></th>
                      <th className="hidden lg:table-cell px-1 sm:px-1.5 py-1 text-right font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-20 text-xs">Vat:{vatPercent}%<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">ضريبة {vatPercent}%</span></th>
                      <th className="px-1 sm:px-1.5 py-1 text-right font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-24 text-xs">Amount<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">المبلغ</span></th>
                      <th className="px-1 sm:px-1.5 py-1 text-center font-bold text-neutral-900 border-r border-neutral-300 whitespace-nowrap w-14 text-xs">Actions<br className="hidden lg:inline" /><span className="hidden lg:block text-micro font-normal text-neutral-600">إجراءات</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {cart.length === 0 ? (
                      <tr>
                        <td colSpan="10" className="px-4 py-12 text-center text-neutral-500 text-base">
                          No items. Press Add Row or F3
                        </td>
                      </tr>
                    ) : (
                      cart.map((item, index) => (
                        <tr
                          key={item.rowId || index}
                          ref={(el) => { if (item.rowId) rowElRefsByRowId.current[item.rowId] = el }}
                          data-pos-row={index}
                          data-pos-row-id={item.rowId || ''}
                          className={`border-b border-neutral-200 even:bg-neutral-50 hover:bg-neutral-50 ${
                            (item.rowId && (item.rowId === activeInvoiceRowId || item.rowId === drawerOwnerRowId))
                              ? 'bg-primary-50 ring-2 ring-inset ring-primary-500'
                              : ''
                          }`}
                          onClick={(e) => {
                            focusedCartRowRef.current = index
                            selection.syncRow(index, { selected: true, focused: true })
                            if (item.rowId) {
                              usePosInteractionStore.getState().setPointers({
                                activeInvoiceRowId: item.rowId,
                                editingRowId: item.rowId,
                              })
                            }
                            const control = e.target?.closest?.('[data-pos-control]')?.getAttribute('data-pos-control')
                            if (control && control !== 'product') return
                            if (isFormDisabled || item.productId) return
                            if (e.target?.closest?.('input, select, button')) return
                            openProductPicker(item.rowId || index)
                          }}
                          onFocusCapture={() => {
                            focusedCartRowRef.current = index
                            selection.syncRow(index, { focused: true, selected: true })
                            if (item.rowId) {
                              usePosInteractionStore.getState().setPointers({
                                activeInvoiceRowId: item.rowId,
                                editingRowId: item.rowId,
                              })
                            }
                          }}
                          onMouseEnter={() => selection.setSelection({ hoverRow: index })}
                        >
                          <td className={`px-1 sm:px-1.5 py-0.5 text-center border-r border-neutral-200 font-bold text-sm lg:text-xs align-middle sticky left-0 z-[1] ${(item.rowId && (item.rowId === activeInvoiceRowId || item.rowId === drawerOwnerRowId)) ? 'bg-primary-50' : 'bg-white'}`}>{index + 1}</td>
                          <td className={`px-1 sm:px-1.5 py-0.5 border-r border-neutral-200 align-middle lg:w-[28%] max-w-xs lg:sticky lg:left-10 z-[1] ${(item.rowId && (item.rowId === activeInvoiceRowId || item.rowId === drawerOwnerRowId)) ? 'bg-primary-50' : 'bg-white'}`}>
                            <div className="relative product-dropdown-container max-w-xs">
                              {item.productId ? (
                                <div className="py-0.5 flex items-center gap-1.5">
                                  {(() => {
                                    const product = products.find(p => p.id === item.productId)
                                    const imageUrl = product?.imageUrl || product?.image || null
                                    return imageUrl ? (
                                      <img 
                                        src={imageUrl} 
                                        alt={item.productName}
                                        loading="lazy"
                                        decoding="async"
                                        className="w-7 h-7 object-cover rounded border border-neutral-200 flex-shrink-0"
                                        onError={(e) => { e.target.style.display = 'none' }}
                                      />
                                    ) : (
                                      <div className="w-7 h-7 bg-neutral-100 rounded border border-neutral-200 flex-shrink-0 flex items-center justify-center">
                                        <Package className="h-3.5 w-3.5 text-neutral-400" />
                                      </div>
                                    )
                                  })()}
                                  <div className="flex-1 min-w-0">
                                    <p className="font-semibold text-neutral-900 text-xs leading-snug truncate" title={item.productName}>{item.productName}</p>
                                    <p className="text-micro text-neutral-500 truncate">{item.sku}</p>
                                  </div>
                                </div>
                              ) : (
                                <div className="relative product-dropdown-container">
                                  <div className="flex gap-1 items-stretch">
                                    <input
                                      type="text"
                                      readOnly
                                      ref={(el) => productSearchRefs.current[index] = el}
                                      value={(item.rowId && productSearchTermsByRowId[item.rowId]) || productSearchTerms[index] || ''}
                                      disabled={isFormDisabled}
                                      onClick={() => openProductPicker(item.rowId || index)}
                                      onFocus={() => openProductPicker(item.rowId || index)}
                                      placeholder="Click to search…"
                                      className="flex-1 min-w-0 px-2 py-0.5 border border-primary-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white min-h-touch h-touch xl:min-h-8 xl:h-8 font-medium disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                      aria-label={`Product search row ${index + 1}`}
                                    />
                                    <input
                                      type="text"
                                      tabIndex={-1}
                                      disabled={isFormDisabled}
                                      onClick={(e) => e.stopPropagation()}
                                      onKeyDown={async (e) => {
                                        if (e.key === 'Enter' && e.target.value.trim()) {
                                          const barcode = e.target.value.trim()
                                          const product = products.find(p => 
                                            p.barcode?.toLowerCase() === barcode.toLowerCase() ||
                                            p.sku?.toLowerCase() === barcode.toLowerCase()
                                          )
                                          if (product) {
                                            if (item.rowId) {
                                              usePosInteractionStore.getState().setPointers({
                                                drawerOwnerRowId: item.rowId,
                                                activeInvoiceRowId: item.rowId,
                                              })
                                            }
                                            selectProduct(product, index)
                                            e.target.value = ''
                                            toast.success(`Added ${product.nameEn}`)
                                          } else {
                                            toast.error(`Product not found for barcode: ${barcode}`)
                                          }
                                        }
                                      }}
                                      placeholder="Scan"
                                      className="w-14 shrink-0 px-1 py-0.5 border border-purple-300 rounded text-xs focus:outline-none focus:ring-2 focus:ring-purple-500 bg-purple-50 min-h-touch h-touch xl:min-h-8 xl:h-8 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                                      title="Scan barcode or enter product code"
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>
                          {/* Qty */}
                          <td className="px-1 sm:px-1.5 py-0.5 border-r border-neutral-200 align-middle w-20 lg:w-28">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              ref={(el) => { if (item.rowId) qtyInputRefsByRowId.current[item.rowId] = el }}
                              data-pos-control="qty"
                              data-pos-row-id={item.rowId || ''}
                              disabled={isFormDisabled}
                              className="w-full min-w-[4.5rem] px-2 py-0.5 border border-neutral-300 rounded text-center focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm font-semibold min-h-touch h-touch xl:min-h-8 xl:h-8 disabled:opacity-50 disabled:cursor-not-allowed"
                              value={item.qty === '' ? '' : item.qty}
                              onChange={(e) => updateCartItem(index, 'qty', e.target.value)}
                              onKeyDown={(e) => handleCartNumericKeyDown(e, index, 'qty')}
                              placeholder="1.5"
                            />
                          </td>
                          {/* Unit Type */}
                          <td className="px-1 sm:px-1.5 py-0.5 border-r border-neutral-200 align-middle w-16">
                            {item.productId ? (
                              <div className="w-full px-1 py-0.5 border border-neutral-200 rounded text-center text-xs font-medium uppercase min-h-touch h-touch xl:min-h-8 xl:h-8 flex items-center justify-center bg-neutral-50">
                                {item.unitType || 'CRTN'}
                              </div>
                            ) : (
                              <select
                                tabIndex={-1}
                                disabled={isFormDisabled}
                                className="w-full px-1 py-0.5 border border-neutral-300 rounded text-center focus:outline-none focus:ring-2 focus:ring-primary-500 text-xs font-medium uppercase min-h-touch h-touch xl:min-h-8 xl:h-8 disabled:opacity-50 disabled:cursor-not-allowed"
                                value={item.unitType || 'CRTN'}
                                onChange={(e) => updateCartItem(index, 'unitType', e.target.value)}
                              >
                                <option value="CRTN">CRTN</option>
                                <option value="KG">KG</option>
                                <option value="PIECE">PIECE</option>
                                <option value="BOX">BOX</option>
                                <option value="PKG">PKG</option>
                                <option value="BAG">BAG</option>
                                <option value="PC">PC</option>
                                <option value="UNIT">UNIT</option>
                              </select>
                            )}
                          </td>
                          <td className="px-1 sm:px-1.5 py-0.5 border-r border-neutral-200 align-middle w-24 lg:w-32">
                            <div className="flex flex-col gap-0.5">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                ref={(el) => { if (item.rowId) unitPriceInputRefsByRowId.current[item.rowId] = el }}
                                data-pos-control="unitPrice"
                                data-pos-row-id={item.rowId || ''}
                                disabled={isFormDisabled}
                                className={`w-full min-w-[5.5rem] px-2 py-0.5 border rounded text-right focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm font-semibold ${(Number(item.unitPrice) || 0) <= 0 ? 'border-error bg-error-bg' : 'border-neutral-300'}  min-h-touch h-touch xl:min-h-8 xl:h-8 disabled:opacity-50 disabled:cursor-not-allowed`}
                                value={item.unitPrice === '' ? '' : item.unitPrice}
                                onChange={(e) => updateCartItem(index, 'unitPrice', e.target.value)}
                                onKeyDown={(e) => handleCartNumericKeyDown(e, index, 'unitPrice')}
                              />
                              {priceLabel(item) && (
                                <span
                                  data-testid="pos-price-source"
                                  className={`block max-w-full text-micro font-medium leading-none whitespace-nowrap overflow-hidden text-ellipsis ${item.priceSource === 'last' ? 'text-primary-600' : 'text-neutral-500'}`}
                                  title={priceLabel(item)}
                                >
                                  {priceLabel(item)}
                                </span>
                              )}
                              {(Number(item.unitPrice) || 0) <= 0 && (
                                <span className="text-xs font-semibold leading-none text-error-fg">Enter price</span>
                              )}
                            </div>
                          </td>
                          <td className="hidden lg:table-cell px-1 sm:px-1.5 py-0.5 text-right border-r border-neutral-200 font-semibold text-xs align-middle w-20">
                            {(() => {
                              const qty = typeof item.qty === 'number' ? item.qty : 0
                              const price = typeof item.unitPrice === 'number' ? item.unitPrice : 0
                              const itemDiscount = typeof item.discount === 'number' ? item.discount : 0
                              return ((qty * price) - itemDiscount).toFixed(2)
                            })()}
                          </td>
                          <td className="hidden lg:table-cell px-1 sm:px-1.5 py-0.5 border-r border-neutral-200 align-middle w-20 lg:w-28">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              ref={(el) => { if (item.rowId) discountInputRefsByRowId.current[item.rowId] = el }}
                              data-pos-control="discount"
                              data-pos-row-id={item.rowId || ''}
                              disabled={isFormDisabled}
                              className="w-full min-w-[4.5rem] px-2 py-0.5 border border-neutral-300 rounded text-right focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm font-medium min-h-touch h-touch xl:min-h-8 xl:h-8 disabled:opacity-50 disabled:cursor-not-allowed"
                              value={item.discount === '' || item.discount === undefined ? '' : item.discount}
                              onChange={(e) => updateCartItem(index, 'discount', e.target.value)}
                              onKeyDown={(e) => handleCartNumericKeyDown(e, index, 'discount')}
                              placeholder="0.00"
                            />
                          </td>
                          <td className="hidden lg:table-cell px-1 sm:px-1.5 py-0.5 text-right border-r border-neutral-200 font-semibold text-xs align-middle">
                            {item.vatAmount.toFixed(2)}
                          </td>
                          <td className="px-1 sm:px-1.5 py-0.5 text-right font-bold border-r border-neutral-200 text-xs align-middle">
                            {item.lineTotal.toFixed(2)}
                          </td>
                          <td className="px-1 sm:px-1.5 py-0.5 text-center align-middle border-r border-neutral-200">
                            <button
                              type="button"
                              tabIndex={-1}
                              onMouseDown={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                              }}
                              onClick={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                                removeFromCart(index)
                              }}
                              disabled={isFormDisabled}
                              className="text-error hover:text-red-800 hover:bg-error-bg p-1 rounded transition-colors inline-flex items-center justify-center min-w-touch min-h-touch active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed xl:min-w-8 xl:min-h-8"
                              title="Delete item"
                              aria-label="Delete item"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan="10" className="p-0">
                        <button
                          type="button"
                          onClick={addEmptyRow}
                          disabled={isFormDisabled}
                          className="flex h-touch w-full items-center justify-center gap-2 border-t border-dashed border-primary-300 bg-primary-50/60 text-sm font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" aria-hidden /> Add item <span className="text-xs font-normal text-primary-600">(F3)</span>
                        </button>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Mobile Card Layout - design lock: border only, 44px touch, auto-scroll on add */}
            <div className="md:hidden space-y-3">
              <div className="flex items-stretch gap-2">
                <button
                  onClick={addEmptyRow}
                  disabled={isFormDisabled}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-primary-300 bg-primary-50/60 px-4 text-sm font-semibold text-primary-700 transition-colors hover:bg-primary-50 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-5 w-5" />
                  Add Product
                </button>
                <button
                  type="button"
                  onClick={() => setScanModeOn((v) => !v)}
                  disabled={isFormDisabled}
                  aria-pressed={scanModeOn}
                  aria-label={scanModeOn ? 'Stop camera scan' : 'Start camera scan'}
                  className={`inline-flex min-h-[44px] w-touch shrink-0 items-center justify-center rounded-xl border transition-colors active:scale-[0.99] disabled:opacity-50 ${
                    scanModeOn
                      ? 'border-warning bg-amber-500 text-white'
                      : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  <ScanBarcode className="h-5 w-5" aria-hidden />
                </button>
              </div>

              {cart.length === 0 ? (
                <div className="bg-white rounded-lg border border-dashed border-neutral-300 p-4 text-center">
                  <div className="text-neutral-400 mb-2">
                    <Calculator className="h-12 w-12 mx-auto" />
                  </div>
                  <p className="text-neutral-600 font-medium">No items in cart</p>
                  <p className="text-neutral-500 text-sm mt-1">Tap &apos;Add Product&apos; above</p>
                </div>
              ) : (
                cart.map((item, index) => (
                  <div key={index} className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
                    {/* Header: Product Name or Search */}
                    <div className="px-3 pt-2.5">
                      <div className="flex items-start gap-2 mb-2">
                        {/* Product Image Thumbnail */}
                        {item.productId && (() => {
                          const product = products.find(p => p.id === item.productId)
                          const imageUrl = product?.imageUrl || product?.image || null
                          return imageUrl ? (
                            <img 
                              src={imageUrl} 
                              alt={item.productName}
                              loading="lazy"
                              decoding="async"
                              className="w-10 h-10 object-cover rounded border border-neutral-200 flex-shrink-0"
                              onError={(e) => { e.target.style.display = 'none' }}
                            />
                          ) : (
                            <div className="w-10 h-10 bg-neutral-100 rounded border border-neutral-200 flex-shrink-0 flex items-center justify-center">
                              <Package className="h-5 w-5 text-neutral-400" />
                            </div>
                          )
                        })()}
                        <div className="flex-1 min-w-0">
                          {item.productId ? (
                            <div>
                              <p className="font-bold text-neutral-900 text-sm">#{index + 1} {item.productName}</p>
                              <p className="text-xs text-neutral-600">{item.sku}</p>
                            </div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          tabIndex={-1}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                          }}
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            removeFromCart(index)
                          }}
                          disabled={isFormDisabled}
                          className="text-error hover:text-error/90 p-2 rounded-lg hover:bg-error/10 min-w-[44px] min-h-[44px] flex items-center justify-center active:scale-95 transition-transform disabled:opacity-50 disabled:cursor-not-allowed"
                          aria-label="Delete item"
                        >
                          <Trash2 className="h-5 w-5" />
                        </button>
                      </div>
                      {!item.productId && (
                        <div className="relative w-full mt-2 cursor-pointer" onClick={() => openProductPicker(item.rowId || index)}>
                          <p className="text-xs text-neutral-600 mb-1">#{index + 1} Select Product:</p>
                          <input
                            type="text"
                            readOnly
                            ref={(el) => productSearchRefs.current[index] = el}
                            value={(item.rowId && productSearchTermsByRowId[item.rowId]) || productSearchTerms[index] || ''}
                            disabled={isFormDisabled}
                            onFocus={() => openProductPicker(item.rowId || index)}
                            placeholder="Tap to search…"
                            className="product-search w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 bg-white disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          />
                        </div>
                      )}
                    </div>

                    {/* Body: Input Fields - Large Touch Targets - Mobile Only */}
                    <div className="grid grid-cols-3 gap-2 px-3 pb-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-neutral-600">Qty</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          ref={(el) => { /* mobile: do not overwrite desktop cell refs */ }}
                          data-pos-control="qty"
                          data-pos-row-id={item.rowId || ''}
                          disabled={isFormDisabled}
                          className="h-11 w-full rounded-lg border border-neutral-300 bg-neutral-50/70 px-2 text-center text-sm font-bold tabular-nums transition-colors focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:opacity-50"
                          value={item.qty === '' ? '' : item.qty}
                          onChange={(e) => updateCartItem(index, 'qty', e.target.value)}
                          onKeyDown={(e) => handleCartNumericKeyDown(e, index, 'qty')}
                          placeholder="1"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-neutral-600">Unit</label>
                        <select
                          disabled={isFormDisabled}
                          className="h-11 w-full appearance-none rounded-lg border border-neutral-300 bg-neutral-50/70 px-2 text-center text-sm font-bold uppercase text-neutral-900 transition-colors focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:opacity-50"
                          value={item.unitType || 'CRTN'}
                          onChange={(e) => updateCartItem(index, 'unitType', e.target.value)}
                        >
                          <option value="CRTN">CRTN</option>
                          <option value="KG">KG</option>
                          <option value="PIECE">PIECE</option>
                          <option value="BOX">BOX</option>
                          <option value="PKG">PKG</option>
                          <option value="BAG">BAG</option>
                          <option value="PC">PC</option>
                          <option value="UNIT">UNIT</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-neutral-600">Price ({currency})</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          ref={(el) => { /* mobile: do not overwrite desktop cell refs */ }}
                          data-pos-control="unitPrice"
                          data-pos-row-id={item.rowId || ''}
                          disabled={isFormDisabled}
                          className="h-11 w-full rounded-lg border border-neutral-300 bg-neutral-50/70 px-2 text-right text-sm font-bold tabular-nums text-neutral-900 transition-colors focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:opacity-50"
                          value={item.unitPrice === '' ? '' : item.unitPrice}
                          onChange={(e) => updateCartItem(index, 'unitPrice', e.target.value)}
                          onKeyDown={(e) => handleCartNumericKeyDown(e, index, 'unitPrice')}
                          placeholder="0.00"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 border-t border-neutral-100 bg-neutral-50/70 px-3 py-2">
                      <span className="text-xs font-medium text-neutral-500">
                        VAT {vatPercent}% <b className="ml-1 font-semibold tabular-nums text-neutral-700">{item.vatAmount.toFixed(2)}</b>
                      </span>
                      <span className="flex items-baseline gap-1.5">
                        <span className="text-xs font-medium text-neutral-500">Amount</span>
                        <b className="text-base font-extrabold tabular-nums text-neutral-900">{Number(item.unitPrice) > 0 ? item.lineTotal.toFixed(2) : '—'}</b>
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <ProductDrawer
            open={drawerOpen}
            rowIndex={pickerRowIndex >= 0 ? pickerRowIndex : 0}
            ownerRowId={drawerOwnerRowId || ''}
            searchValue={ownerSearchTerm}
            onSearchChange={(searchValue) => {
              if (!drawerOwnerRowId) return
              setProductSearchTermsByRowId((prev) => ({ ...prev, [drawerOwnerRowId]: searchValue }))
              setProductHighlight(0)
              setProductPickerPage(0)
              // Typing filters the list only. It must not run the barcode matcher: a partial name
              // showed "No product for …", and a value equal to a SKU/barcode added that product mid-typing.
            }}
            onKeyDown={(e) => {
              if (!drawerOwnerRowId) return
              const idx = findLineIndexByRowId(cart, drawerOwnerRowId)
              if (idx >= 0) handleProductSearchKeyDown(e, idx)
            }}
            onClose={() => closeProductPicker()}
            searchRef={drawerSearchRef}
            loading={loadingProducts}
            catalog={catalogForDrawer}
            highlightIndex={productHighlight}
            onHighlight={(localIdx) => setProductHighlight(localIdx)}
            onSelect={(product) => {
              interaction.selectProductForOwner(product)
              if (drawerOwnerRowId) {
                const idx = findLineIndexByRowId(cart, drawerOwnerRowId)
                const term = productSearchTermsByRowId[drawerOwnerRowId] || ''
                if (idx >= 0 && term) {
                  setProductSearchTerms((prev) => ({ ...prev, [idx]: term }))
                }
              }
            }}
            onPageChange={(p) => {
              setProductPickerPage(Math.max(0, p))
              setProductHighlight(0)
            }}
            disabled={isFormDisabled}
          />

          <div className="hidden lg:block px-2 py-1 shrink-0">
            <p className="text-xs text-neutral-600 leading-relaxed" aria-label="Keyboard shortcuts">
              <span className="font-semibold text-neutral-700">Shortcuts:</span>{' '}
              F2 customer · F3/Ctrl+L products · Tab/Enter next field · F4 payment · F6 hold · F8 discount · F9/Ctrl+S save · F10 new · Del row · Ctrl+\ menu · Scan toggle for camera
            </p>
          </div>
          </div>
        </div>

      </>
  )

  const posFooter = (
        <div className="bg-white border-t border-[#E5E7EB] p-1.5 sm:p-2 shrink-0 z-20 shadow-[0_-2px_8px_rgba(0,0,0,0.04)]">
          {tabletSheetOpen && <div className="hidden md:block lg:hidden fixed inset-0 z-[45] bg-black/40" onClick={() => setTabletSheetOpen(false)} aria-hidden />}
          <div className={`${tabletSheetOpen ? 'hidden md:fixed md:inset-x-0 md:bottom-[8.5rem] md:z-50 md:block md:max-h-[66vh] md:overflow-y-auto md:rounded-t-2xl md:border md:border-neutral-200 md:bg-white md:p-4 md:shadow-2xl' : 'hidden'} lg:static lg:z-auto lg:block lg:max-h-none lg:overflow-visible lg:rounded-lg lg:border lg:border-neutral-200 lg:bg-neutral-50/80 lg:p-2 lg:shadow-none`} role={tabletSheetOpen ? 'dialog' : undefined} aria-label="Payment and discount">
          <div className="sticky top-0 z-10 -mx-4 -mt-4 mb-3 flex items-center justify-between gap-3 rounded-t-2xl border-b border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
            <div className="min-w-0">
              <h3 className="text-base font-bold leading-tight text-neutral-900">Payment &amp; discount</h3>
              <p className="text-xs text-neutral-500">Adjust totals, then take payment</p>
            </div>
            <button type="button" onClick={() => setTabletSheetOpen(false)} className="h-10 shrink-0 rounded-xl border border-neutral-300 bg-white px-4 text-sm font-bold text-neutral-800 shadow-sm transition-colors hover:bg-neutral-50 active:scale-[0.98]">Done</button>
          </div>
          <div className="md:flex md:flex-col lg:grid lg:grid-cols-3 gap-3">
            <section className="min-w-0 rounded-xl border border-neutral-200 bg-white p-3 shadow-sm lg:rounded-lg lg:p-2.5">
              <div className="mb-2 flex items-center gap-1.5 border-b border-neutral-200 pb-2">
                <Receipt className="h-4 w-4 text-primary-600" aria-hidden />
                <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-700">Totals</h3>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="text-sm font-medium text-neutral-600">INV. amount</span>
                  <span className="text-sm font-bold text-neutral-900 tabular-nums whitespace-nowrap">{currency} {totals.subtotal.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="text-sm font-medium text-neutral-600">VAT {vatPercent}%</span>
                  <span className="text-sm font-bold text-neutral-900 tabular-nums whitespace-nowrap">{currency} {totals.vatTotal.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="text-sm font-medium text-neutral-600">Round off</span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={handleAutoRoundOff} disabled={isFormDisabled || isZeroInvoice} className="inline-flex h-9 items-center gap-1 rounded-lg border border-primary-200 bg-primary-50 px-2 text-xs font-bold text-primary-700 transition-colors hover:bg-primary-100 disabled:opacity-50">
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      Auto
                    </button>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-micro font-bold text-neutral-400">{currency}</span>
                      <input
                        type="number"
                        step="0.01"
                        min="-1"
                        max="1"
                        value={roundOffInput === '' && roundOff === 0 ? '' : roundOffInput}
                        onChange={(e) => {
                          const v = e.target.value
                          setRoundOffInput(v)
                          const n = v === '' ? 0 : parseFloat(v)
                          setRoundOff(isNaN(n) ? 0 : n)
                        }}
                        onBlur={() => {
                          const n = roundOffInput === '' ? 0 : parseFloat(roundOffInput)
                          if (!isNaN(n)) {
                            setRoundOff(n)
                            setRoundOffInput(n === 0 ? '' : n.toFixed(2))
                          }
                        }}
                        disabled={isFormDisabled || isZeroInvoice}
                        className="h-9 w-24 rounded-lg border border-neutral-300 bg-neutral-50/70 pl-10 pr-2 text-right text-sm font-semibold text-neutral-900 tabular-nums transition-colors placeholder:font-normal placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 disabled:opacity-50"
                      />
                    </div>
                  </div>
                </div>
                <div className="pt-1">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1 text-sm font-medium text-neutral-600" htmlFor="pos-sheet-discount">
                      <Percent className="h-3.5 w-3.5 text-neutral-400" aria-hidden />
                      Discount
                    </label>
                    <button type="button" onClick={() => setShowDiscountPopup(true)} disabled={isFormDisabled || isZeroInvoice} className="rounded-md border border-neutral-200 bg-white px-1.5 py-0.5 text-micro font-semibold text-primary-700 shadow-sm transition-colors hover:bg-primary-50 disabled:opacity-50" title="Open discount options (F8)">F8</button>
                  </div>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-neutral-400">{currency}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      id="pos-sheet-discount"
                      disabled={isFormDisabled || isZeroInvoice}
                      className="h-11 w-full rounded-xl border border-neutral-300 bg-neutral-50/70 pl-12 pr-3 text-right text-base font-bold text-neutral-900 tabular-nums transition-colors placeholder:font-normal placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 disabled:opacity-50"
                      placeholder="0.00"
                      value={discountInput}
                      onChange={(e) => {
                        const value = e.target.value
                        if (value === '' || /^\d*\.?\d*$/.test(value)) {
                          setDiscountInput(value)
                          const numValue = value === '' ? 0 : parseFloat(value)
                          setDiscount(isNaN(numValue) ? 0 : numValue)
                        }
                      }}
                      onBlur={() => {
                        if (discountInput === '' || discountInput === '0' || discountInput === '0.') {
                          setDiscountInput('')
                          setDiscount(0)
                        } else {
                          const numValue = parseFloat(discountInput)
                          if (!isNaN(numValue)) {
                            setDiscountInput(numValue.toFixed(2))
                            setDiscount(numValue)
                          }
                        }
                      }}
                    />
                  </div>
                </div>
                {discount > 0 && (
                  <div className="flex items-center justify-between gap-2 py-1">
                    <span className="text-sm font-medium text-error">Discount</span>
                    <span className="text-sm font-bold text-error tabular-nums whitespace-nowrap">-{currency} {Number(discount).toFixed(2)}</span>
                  </div>
                )}
                <div className="mt-2 rounded-xl bg-primary-900 px-4 py-3 shadow-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-micro font-bold uppercase tracking-wider text-primary-200">Grand total</p>
                      <p className="text-micro text-primary-200/80">Total payable</p>
                    </div>
                    <p className="text-3xl font-extrabold leading-none text-white tabular-nums whitespace-nowrap">{currency} {totals.grandTotal.toFixed(2)}</p>
                  </div>
                </div>
              </div>
              {!isEditMode && (
                <label htmlFor="pos-zero-invoice" className={`mt-2 flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 transition-colors ${isZeroInvoice ? 'border-warning-border bg-warning-bg' : 'border-neutral-200 bg-neutral-50 hover:bg-neutral-100'}`}>
                  <input
                    type="checkbox"
                    id="pos-zero-invoice"
                    checked={isZeroInvoice}
                    onChange={(e) => {
                      const v = !!e.target.checked
                      setIsZeroInvoice(v)
                      if (v) {
                        setDiscount(0)
                        setDiscountInput('0')
                      }
                    }}
                    className="h-4 w-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500"
                  />
                  <span className="text-sm font-medium text-neutral-800">Free sample / Zero invoice</span>
                  {isZeroInvoice && <span className="ml-auto rounded-md bg-white/70 px-1.5 py-0.5 text-micro font-bold text-warning-fg">0 VAT</span>}
                </label>
              )}
            </section>

            <section className="min-w-0 rounded-xl border border-neutral-200 bg-white p-3 shadow-sm lg:rounded-lg lg:p-2.5">
              <button
                type="button"
                onClick={() => setPaymentPanelOpen(o => !o)}
                className="mb-2 flex w-full items-center gap-1.5 border-b border-neutral-200 pb-2 text-left"
              >
                <Wallet className="h-4 w-4 text-primary-600" aria-hidden />
                <span className="text-xs font-bold uppercase tracking-wide text-neutral-700">Payment</span>
                <span className="text-micro font-normal normal-case tracking-normal text-neutral-500">Optional · F4</span>
                <ChevronDown className={`ml-auto h-4 w-4 text-neutral-500 transition-transform ${paymentPanelOpen ? 'rotate-180' : ''}`} />
              </button>
              {paymentPanelOpen && (
              <div className="space-y-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700">Method</label>
                  <div className="relative">
                    <select
                      disabled={isFormDisabled}
                      className="h-11 w-full appearance-none rounded-xl border border-neutral-300 bg-neutral-50/70 pl-3 pr-9 text-sm font-semibold text-neutral-900 transition-colors focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 disabled:opacity-50"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      <option value="Pending">Credit Invoice</option>
                      <option value="Cash">Cash</option>
                      <option value="Debit">Debit (Card)</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Online">Online</option>
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden />
                  </div>
                </div>
                {paymentMethod !== 'Pending' && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-neutral-700" htmlFor="pos-sheet-amount">Amount</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-neutral-400">{currency}</span>
                      <input
                        id="pos-sheet-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        disabled={isFormDisabled}
                        className="h-11 w-full rounded-xl border border-neutral-300 bg-neutral-50/70 pl-12 pr-3 text-right text-base font-bold text-neutral-900 tabular-nums transition-colors placeholder:font-normal placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 disabled:opacity-50"
                        placeholder="Full amount if empty"
                        value={paymentAmount}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[100, 500, 1000, 2000, 5000].map(amount => (
                        <button
                          key={amount}
                          type="button"
                          disabled={isFormDisabled}
                          onClick={() => {
                            const t = calculateTotals()
                            const maxAmount = Math.min(amount, t.grandTotal)
                            setPaymentAmount(maxAmount.toFixed(2))
                          }}
                          className="h-10 min-w-[3.25rem] rounded-lg border border-neutral-200 bg-white px-2.5 text-sm font-bold text-neutral-800 tabular-nums shadow-sm transition-all hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700 active:scale-95 disabled:opacity-50"
                        >
                          {amount}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-neutral-700" htmlFor="pos-sheet-notes">
                    <StickyNote className="h-3.5 w-3.5 text-neutral-400" aria-hidden />
                    Notes
                  </label>
                  <textarea
                    id="pos-sheet-notes"
                    disabled={isFormDisabled}
                    className="min-h-[3.5rem] w-full rounded-xl border border-neutral-300 bg-neutral-50/70 px-3 py-2 text-sm text-neutral-900 transition-colors placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 disabled:opacity-50"
                    rows="2"
                    placeholder="Add a note for this bill…"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
              )}
            </section>

            <div className="hidden min-w-0 flex-col justify-end gap-2 self-end rounded-lg border border-neutral-200 bg-white p-2.5 shadow-sm lg:flex">
              <div className="mb-1 flex items-center gap-1.5 border-b border-neutral-200 pb-2">
                <CheckCircle className="h-4 w-4 text-primary-600" aria-hidden />
                <span className="text-xs font-bold uppercase tracking-wide text-neutral-700">Checkout</span>
              </div>
              <button
                onClick={handleSave}
                disabled={loading || loadingSale || cart.length === 0}
                title={cart.length === 0 && !loading && !loadingSale ? 'Add at least one item to checkout' : undefined}
                className={`flex h-12 w-full items-center justify-center rounded-xl px-3 text-sm font-bold shadow-sm transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${isEditMode
                  ? 'bg-primary-600 text-white hover:bg-primary-700'
                  : 'bg-accent text-white hover:bg-accent/90'
                  }`}
              >
                {(loading || loadingSale) ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                    {isEditMode ? 'Updating...' : 'Saving...'}
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4 mr-2" />
                    {isEditMode ? 'Update Invoice' : 'Save Invoice'}
                  </>
                )}
              </button>
              <p className="text-micro text-center text-neutral-500">Ctrl+S / F9 · Tab through fields · Enter next row</p>
            </div>
          </div>
          </div>
        </div>
  )

  return (
    <>
    {interaction.engine}
    <PosShell className="pb-24 lg:pb-0" header={posHeader} toolbar={posToolbar} footer={posFooter}>
      {posBody}
    </PosShell>

    <PosContinuousScanPanel
      active={scanModeOn}
      getProducts={() => productsRef.current || []}
      onProductMatched={handleCameraProductMatched}
      onStop={() => setScanModeOn(false)}
    />

      {/* Mobile: Sticky bottom bar — single total + one CTA (opens payment sheet) */}
      <div className="hidden md:block lg:hidden h-36 shrink-0" aria-hidden />
      <div className="hidden md:block lg:hidden fixed bottom-0 left-0 right-0 z-[60] rounded-t-2xl border-t border-neutral-200 bg-white/95 px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.10)] backdrop-blur" data-testid="pos-tablet-savebar">
        <div className="flex items-center justify-between gap-3 border-b border-neutral-200 pb-2">
          <span className="text-micro font-semibold uppercase tracking-wide text-neutral-500">Items <b className="ml-0.5 text-sm font-bold tabular-nums text-neutral-900">{cart.length}</b></span>
          <span className="text-micro font-semibold uppercase tracking-wide text-neutral-500">Subtotal <b className="ml-0.5 text-sm font-bold tabular-nums text-neutral-900">{totals.subtotal.toFixed(2)}</b></span>
          <span className="text-micro font-semibold uppercase tracking-wide text-neutral-500">VAT {vatPercent}% <b className="ml-0.5 text-sm font-bold tabular-nums text-neutral-900">{totals.vatTotal.toFixed(2)}</b></span>
          <span className="text-micro font-semibold uppercase tracking-wide text-neutral-500">Discount <b className={`ml-0.5 text-sm font-bold tabular-nums ${Number(discount || 0) > 0 ? 'text-error' : 'text-neutral-900'}`}>{Number(discount || 0).toFixed(2)}</b></span>
        </div>
        <div className="mt-2 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-micro font-bold uppercase tracking-wider text-primary-700">Grand total</p>
            <p className="text-3xl font-extrabold leading-tight tabular-nums text-neutral-900">{currency} {totals.grandTotal.toFixed(2)}</p>
          </div>
          <button type="button" onClick={() => setTabletSheetOpen((o) => !o)} aria-expanded={tabletSheetOpen} className="inline-flex h-14 items-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50 px-3.5 text-sm font-bold text-primary-700 transition-colors hover:border-primary-300 hover:bg-primary-100 active:scale-[0.98]">
            <Wallet className="h-5 w-5" aria-hidden />
            Payment
            <ChevronDown className={`h-4 w-4 transition-transform ${tabletSheetOpen ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={loading || loadingSale || cart.length === 0}
            className="inline-flex h-14 min-w-[9.5rem] items-center justify-center gap-2 rounded-xl bg-accent px-5 text-base font-bold text-white shadow-[0_4px_12px_rgba(16,185,129,0.28)] transition-all hover:bg-accent/90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
          >
            <Save className="h-5 w-5" aria-hidden />
            {(loading || loadingSale) ? 'Saving...' : isEditMode ? 'Update' : 'Save Invoice'}
          </button>
        </div>
      </div>
      <div className="md:hidden fixed bottom-[var(--hb-bottom-nav-h,4.75rem)] left-0 right-0 z-40 bg-white border-t border-[#E5E7EB] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-4" style={{ boxShadow: '0 -2px 8px rgba(0,0,0,0.06)' }}>
        <div>
          <span className="text-xs font-semibold uppercase tracking-wide text-primary-700 block">Grand Total</span>
          <span className="text-lg font-semibold text-neutral-900 tabular-nums">{currency} {totals.grandTotal.toFixed(2)}</span>
        </div>
        <button
          onClick={() => (cart.length > 0 ? setShowPaymentSheet(true) : null)}
          disabled={loading || loadingSale || cart.length === 0}
          title={cart.length === 0 && !loading && !loadingSale ? 'Add at least one item to checkout' : undefined}
          className="flex-1 max-w-[200px] min-h-11 px-4 py-3 rounded-lg font-bold text-sm bg-primary-600 text-white hover:bg-primary-700 active:scale-[0.98] transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {(loading || loadingSale) ? (
            <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
          ) : (
            <CheckCircle className="h-5 w-5" />
          )}
          <span>{isEditMode ? 'Update' : 'Checkout'}</span>
        </button>
      </div>

      {/* Mobile: Branch / route / date sheet. Native full-width selects, so nothing is clipped at the screen edge. */}
      {showMetaSheet && (
        <div className="md:hidden fixed inset-0 z-[60] flex flex-col justify-end" role="dialog" aria-modal="true" aria-label="Bill details">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowMetaSheet(false)} aria-hidden />
          <div className="relative flex max-h-[90dvh] flex-col rounded-t-xl bg-white shadow-xl animate-slideUp">
            <div className="flex flex-shrink-0 items-center justify-between px-4 pt-4 pb-2">
              <h3 className="text-lg font-bold text-[#0F172A]">Bill details</h3>
              <button type="button" onClick={() => setShowMetaSheet(false)} className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-[#F8FAFC]" aria-label="Close">
                <X className="h-5 w-5 text-[#475569]" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3">
              {!staffHasNoAssignments && (
                <>
                  <label className="block text-xs font-medium text-[#475569]">
                    Branch
                    <select
                      value={selectedBranchId}
                      onChange={(e) => {
                        setSelectedBranchId(e.target.value)
                        setSelectedRouteId('')
                      }}
                      disabled={branchSelectDisabled}
                      className="mt-1 block min-h-11 w-full rounded-md border border-neutral-300 bg-white px-3 text-[#0F172A] disabled:opacity-50"
                    >
                      <option value="">{branchesRoutesLoading ? '…' : 'Branch'}</option>
                      {branches.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[#475569]">
                    Route
                    <select
                      value={selectedRouteId}
                      onChange={(e) => setSelectedRouteId(e.target.value)}
                      disabled={routeSelectDisabled}
                      className="mt-1 block min-h-11 w-full rounded-md border border-neutral-300 bg-white px-3 text-[#0F172A] disabled:opacity-50"
                    >
                      <option value="">Route</option>
                      {routesForBranch.map(r => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <label className="block text-xs font-medium text-[#475569]">
                Invoice date
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="mt-1 block min-h-11 w-full rounded-md border border-neutral-300 bg-white px-3 text-[#0F172A]"
                />
              </label>
              <button
                type="button"
                onClick={handleRefreshData}
                disabled={refreshingData}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-neutral-300 text-sm font-medium text-neutral-800 disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${refreshingData ? 'animate-spin' : ''}`} aria-hidden />
                Refresh products and customers
              </button>
            </div>
            <div className="flex-shrink-0 border-t border-[#E5E7EB] px-4 py-3">
              <button type="button" onClick={() => setShowMetaSheet(false)} className="min-h-11 w-full rounded-lg bg-primary-600 text-sm font-bold text-white hover:bg-primary-700">Done</button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile: Payment bottom sheet (discount, payment, notes, confirm) — CTA always visible above bottom nav */}
      {showPaymentSheet && (
        <div className="md:hidden fixed inset-0 z-[60] flex flex-col justify-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowPaymentSheet(false)} aria-hidden />
          <div className="relative flex max-h-[90vh] flex-col rounded-t-2xl bg-white shadow-2xl animate-slideUp" role="dialog" aria-modal="true" aria-label="Payment and discount">
            <div className="flex-shrink-0 border-b border-neutral-200 px-4 pb-3 pt-2.5">
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-neutral-300" aria-hidden />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-1.5 text-base font-bold leading-tight text-neutral-900">
                    <Wallet className="h-4 w-4 text-primary-600" aria-hidden />
                    Payment &amp; discount
                  </h3>
                  <p className="text-xs text-neutral-500">Adjust totals, then take payment</p>
                </div>
                <button type="button" onClick={() => setShowPaymentSheet(false)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-neutral-200 bg-white text-neutral-600 shadow-sm transition-colors hover:bg-neutral-50 active:scale-[0.98]" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3 pt-3 text-sm">
              <section className="rounded-xl border border-neutral-200 bg-white p-3 shadow-sm">
                <div className="mb-2 flex items-center gap-1.5 border-b border-neutral-200 pb-2">
                  <Receipt className="h-4 w-4 text-primary-600" aria-hidden />
                  <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-700">Totals</h4>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 py-1">
                    <span className="font-medium text-neutral-600">Subtotal</span>
                    <span className="font-bold tabular-nums text-neutral-900">{currency} {totals.subtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-1">
                    <span className="font-medium text-neutral-600">VAT {vatPercent}%</span>
                    <span className="font-bold tabular-nums text-neutral-900">{currency} {totals.vatTotal.toFixed(2)}</span>
                  </div>
                  <div className="pt-1">
                    <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-neutral-700" htmlFor="pos-mobile-discount">
                      <Percent className="h-3.5 w-3.5 text-neutral-400" aria-hidden />
                      Discount ({currency})
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-neutral-400">{currency}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        id="pos-mobile-discount"
                        className="h-12 w-full rounded-xl border border-neutral-300 bg-neutral-50/70 pl-12 pr-3 text-right text-base font-bold tabular-nums text-neutral-900 transition-colors placeholder:font-normal placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10"
                        placeholder="0.00"
                        value={discountInput}
                        onChange={(e) => {
                          const v = e.target.value
                          if (v === '' || /^\d*\.?\d*$/.test(v)) {
                            setDiscountInput(v)
                            setDiscount(v === '' ? 0 : (parseFloat(v) || 0))
                          }
                        }}
                      />
                    </div>
                  </div>
                  <div className="pt-1">
                    <label className="mb-1 block text-xs font-semibold text-neutral-700" htmlFor="pos-mobile-roundoff">Round off ({currency})</label>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={handleAutoRoundOff} disabled={isZeroInvoice} className="inline-flex h-12 items-center gap-1 rounded-xl border border-primary-200 bg-primary-50 px-2.5 text-xs font-bold text-primary-700 transition-colors hover:bg-primary-100 disabled:opacity-50">
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                        Auto
                      </button>
                      <div className="relative flex-1">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-neutral-400">{currency}</span>
                        <input
                          type="number"
                          step="0.01"
                          min="-1"
                          max="1"
                          id="pos-mobile-roundoff"
                          className="h-12 w-full rounded-xl border border-neutral-300 bg-neutral-50/70 pl-12 pr-3 text-right text-base font-bold tabular-nums text-neutral-900 transition-colors placeholder:font-normal placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10"
                          placeholder="0.00"
                          value={roundOffInput === '' && roundOff === 0 ? '' : roundOffInput}
                          onChange={(e) => {
                            const v = e.target.value
                            setRoundOffInput(v)
                            setRoundOff(v === '' ? 0 : (parseFloat(v) || 0))
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  {discount > 0 && (
                    <div className="flex items-center justify-between gap-2 py-1 font-medium text-error">
                      <span>Discount</span>
                      <span className="font-bold tabular-nums">-{currency} {Number(discount).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="mt-2 rounded-xl bg-primary-900 px-4 py-3 shadow-sm">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-micro font-bold uppercase tracking-wider text-primary-200">Grand total</p>
                        <p className="text-micro text-primary-200/80">Total payable</p>
                      </div>
                      <p className="text-3xl font-extrabold leading-none tabular-nums text-white">{currency} {totals.grandTotal.toFixed(2)}</p>
                    </div>
                  </div>
                </div>
              </section>

              <section className="rounded-xl border border-neutral-200 bg-white p-3 shadow-sm">
                <div className="mb-2 flex items-center gap-1.5 border-b border-neutral-200 pb-2">
                  <Banknote className="h-4 w-4 text-primary-600" aria-hidden />
                  <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-700">Payment</h4>
                  <span className="text-micro font-normal normal-case tracking-normal text-neutral-500">Optional</span>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700">Method</label>
                  <div className="relative">
                    <select
                      className="h-12 w-full appearance-none rounded-xl border border-neutral-300 bg-neutral-50/70 pl-3 pr-9 text-sm font-semibold text-neutral-900 transition-colors focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      <option value="Pending">Credit (Pay later)</option>
                      <option value="Cash">Cash</option>
                      <option value="Debit">Debit (Card)</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Online">Online</option>
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden />
                  </div>
                </div>
                {paymentMethod !== 'Pending' && (
                  <div className="mt-2.5">
                    <label className="mb-1 block text-xs font-semibold text-neutral-700" htmlFor="pos-mobile-amount">Amount ({currency})</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-neutral-400">{currency}</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        id="pos-mobile-amount"
                        className="h-12 w-full rounded-xl border border-neutral-300 bg-neutral-50/70 pl-12 pr-3 text-right text-base font-bold tabular-nums text-neutral-900 transition-colors placeholder:font-normal placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10"
                        placeholder={totals.grandTotal.toFixed(2)}
                        value={paymentAmount}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[100, 500, 1000, 2000, 5000].map(amount => (
                        <button
                          key={amount}
                          type="button"
                          onClick={() => {
                            const totals = calculateTotals()
                            const maxAmount = Math.min(amount, totals.grandTotal)
                            setPaymentAmount(maxAmount.toFixed(2))
                          }}
                          className="h-10 min-w-[3.25rem] rounded-lg border border-neutral-200 bg-white px-2.5 text-sm font-bold tabular-nums text-neutral-800 shadow-sm transition-all hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700 active:scale-95"
                        >
                          {amount}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="mt-2.5">
                  <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-neutral-700" htmlFor="pos-mobile-notes">
                    <StickyNote className="h-3.5 w-3.5 text-neutral-400" aria-hidden />
                    Notes (optional)
                  </label>
                  <textarea
                    id="pos-mobile-notes"
                    className="min-h-[3.5rem] w-full resize-none rounded-xl border border-neutral-300 bg-neutral-50/70 px-3 py-2 text-sm text-neutral-900 transition-colors placeholder:text-neutral-400 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10"
                    rows={2}
                    placeholder="Add a note for this bill…"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </section>
            </div>
            <div className="flex-shrink-0 border-t border-neutral-200 bg-white px-4 pt-3" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
              <button
                onClick={async () => {
                  await handleSave()
                  setShowPaymentSheet(false)
                }}
                disabled={loading || loadingSale || cart.length === 0}
                title={cart.length === 0 && !loading && !loadingSale ? 'Add at least one item to checkout' : undefined}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary-600 py-3.5 font-bold text-white shadow-[0_4px_12px_rgba(37,99,235,0.28)] transition-all hover:bg-primary-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
              >
                {(loading || loadingSale) ? (
                  <div className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent" />
                ) : (
                  <CheckCircle className="h-5 w-5" />
                )}
                <span>{isEditMode ? 'Update Invoice' : 'Save & Generate Invoice'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Search Modal */}
      {showCustomerSearch && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg border-2 border-primary-300 shadow-xl w-full max-w-md">
            <div className="p-4 border-b-2 border-primary-300 bg-primary-100 flex items-center justify-between">
              <h3 className="text-lg font-bold text-neutral-900">Select Customer</h3>
              <button
                onClick={() => {
                  setShowCustomerSearch(false)
                  setCustomerSearchTerm('')
                }}
                className="text-neutral-500 hover:text-neutral-700"
                aria-label="Close customer search"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4">
              <div className="relative mb-4">
                <input
                  ref={customerInputRef}
                  type="text"
                  placeholder="Search customers (F4)..."
                  className="w-full px-3 py-2 border-2 border-primary-300 rounded text-sm"
                  value={customerSearchTerm}
                  onChange={(e) => setCustomerSearchTerm(e.target.value)}
                />
                <Search className="absolute right-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-neutral-400" />
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                <div
                  className="p-3 border border-primary-200 rounded-lg hover:bg-primary-50 cursor-pointer bg-primary-50"
                  onClick={() => {
                    setSelectedCustomer(null)
                    // Track that user intentionally changed customer during edit
                    if (isEditMode) {
                      setCustomerChangedDuringEdit(true)
                    }
                    setShowCustomerSearch(false)
                    setCustomerSearchTerm('')
                  }}
                >
                  <p className="font-medium text-neutral-900">Cash Customer</p>
                </div>
                {filteredCustomers.map((customer) => (
                  <div
                    key={customer.id}
                    className="p-3 border border-primary-200 rounded-lg hover:bg-primary-50 cursor-pointer"
                    onClick={() => {
                      setSelectedCustomer(customer)
                      // Track that user intentionally changed customer during edit
                      if (isEditMode) {
                        setCustomerChangedDuringEdit(true)
                      }
                      setShowCustomerSearch(false)
                      setCustomerSearchTerm('')
                    }}
                  >
                    <p className="font-medium text-neutral-900">{customer.name}</p>
                    <p className="text-xs text-neutral-500">{customer.phone}</p>
                    {customer.address && <p className="text-xs text-neutral-500">{customer.address}</p>}
                    <p className={`text-xs font-medium ${customer.balance < 0 ? 'text-success' : customer.balance > 0 ? 'text-error' : 'text-neutral-600'}`}>
                      Balance: {formatBalance(customer.balance || 0)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Reason Modal */}
      {showEditReasonModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full">
            <div className="flex items-center justify-between p-6 border-b border-neutral-200 bg-yellow-50">
              <div>
                <h2 className="text-xl font-bold text-neutral-900 flex items-center">
                  <AlertTriangle className="h-6 w-6 text-yellow-600 mr-2" />
                  Edit Reason Required
                </h2>
                <p className="text-sm text-neutral-600 mt-1">Staff users must provide a reason for editing invoices</p>
              </div>
              <button
                onClick={() => setShowEditReasonModal(false)}
                className="text-neutral-400 hover:text-neutral-600"
                aria-label="Close edit reason modal"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            <div className="p-6">
              <label className="block text-sm font-medium text-neutral-700 mb-2">
                Reason for Editing Invoice:
              </label>
              <textarea
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Enter reason for editing this invoice (e.g., 'Wrong quantity entered', 'Customer requested change', etc.)"
                className="w-full px-4 py-3 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
                rows={4}
                autoFocus
              />
              <div className="flex gap-3 mt-4">
                <button
                  onClick={async () => {
                    if (!editReason.trim()) {
                      toast.error('Please provide a reason for editing')
                      return
                    }
                    setShowEditReasonModal(false)
                    // Proceed with save - the editReason is already in state
                    // Re-trigger save by setting loading and calling the save logic
                    setLoading(true)
                    try {
                      const totals = calculateTotals()
                      const routeIdNum = selectedRouteId ? parseInt(selectedRouteId, 10) : null
                      const selectedRoute = routeIdNum && routes?.length ? routes.find(r => Number(r.id) === routeIdNum) : null
                      const branchIdNum = selectedRoute?.branchId != null ? Number(selectedRoute.branchId) : (selectedBranchId ? parseInt(selectedBranchId, 10) : null)
                      const saleData = {
                        customerId: selectedCustomer?.id || null,
                        items: cart.filter(item => item.productId && item.qty > 0 && (isZeroInvoice || item.unitPrice > 0)).map(item => ({
                          productId: item.productId,
                          unitType: item.unitType || 'CRTN',
                          qty: Number(item.qty),
                          unitPrice: isZeroInvoice ? 0 : Number(item.unitPrice),
                          discount: Number(item.discount) || 0
                        })),
                        discount: isZeroInvoice ? 0 : (discount || 0),
                        roundOff: isZeroInvoice ? 0 : (roundOff ?? 0),
                        isZeroInvoice: !!isZeroInvoice,
                        payments: (paymentMethod !== 'Pending' && (totals.grandTotal || 0) > 0)
                          ? [{
                              method: paymentMethod,
                              amount: (paymentAmount && !isNaN(parseFloat(paymentAmount)) && parseFloat(paymentAmount) > 0)
                                ? parseFloat(paymentAmount)
                                : totals.grandTotal
                            }]
                          : [],
                        notes: notes || null,
                        invoiceDate: invoiceDate ? `${invoiceDate}T12:00:00.000Z` : undefined
                      }
                      const updateData = {
                        customerId: saleData.customerId,
                        items: saleData.items,
                        discount: saleData.discount,
                        roundOff: saleData.roundOff ?? 0,
                        payments: saleData.payments || [],
                        notes: saleData.notes || null,
                        isZeroInvoice: !!saleData.isZeroInvoice,
                        ...(branchIdNum != null && { branchId: branchIdNum }),
                        ...(routeIdNum != null && { routeId: routeIdNum }),
                        editReason: editReason.trim(),
                        ...(editingSale?.rowVersion && { rowVersion: editingSale.rowVersion }),
                        ...(saleData.invoiceDate && { invoiceDate: saleData.invoiceDate })
                      }
                      const response = await salesAPI.updateSale(editingSaleId, updateData)
                      if (response.success) {
                        const invoiceNo = response.data?.invoiceNo
                        const saleId = response.data?.id
                        toast.success(`Invoice ${invoiceNo || editingSaleId} updated successfully!`, { id: 'invoice-update', duration: 4000 })
                        window.dispatchEvent(new CustomEvent('dataUpdated'))
                        await Promise.all([
                          loadProducts(),
                          loadCustomers(),
                        ])
                        setIsEditMode(false)
                        setEditingSaleId(null)
                        setEditingSale(null)
                        setEditReason('')
                        setCustomerChangedDuringEdit(false) // Reset customer change tracking
                        setSearchParams({})
                        if (saleId) {
                          setLastCreatedInvoice({
                            id: saleId,
                            invoiceNo: invoiceNo,
                            data: response.data
                          })
                          setScanModeOn(false)
                          setShowInvoiceOptionsModal(true)
                        } else {
                          handleNewInvoice()
                        }
                      } else {
                        const errorMsg = response.message || response.errors?.[0] || 'Failed to update invoice'
                        toast.error(errorMsg)
                      }
                    } catch (error) {
                      console.error('Error updating invoice:', error)
                      const errorMsg = error?.response?.data?.message ||
                        error?.response?.data?.errors?.[0] ||
                        'Failed to update invoice. Please try again.'
                      if (!error?._handledByInterceptor) toast.error(errorMsg)
                    } finally {
                      setLoading(false)
                    }
                  }}
                  className="flex-1 px-6 py-3 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors font-medium"
                >
                  Continue
                </button>
                <button
                  onClick={() => {
                    setShowEditReasonModal(false)
                    setEditReason('')
                    setLoading(false)
                  }}
                  className="flex-1 px-6 py-3 bg-neutral-300 text-neutral-700 rounded-lg hover:bg-neutral-400 transition-colors font-medium"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CRITICAL: Edit Confirmation Modal for PAID/PARTIAL Invoices */}
      {showEditConfirmModal && editingSale && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full">
            <div className="flex items-center justify-between p-6 border-b border-neutral-200 bg-orange-50">
              <div>
                <h2 className="text-xl font-bold text-neutral-900 flex items-center">
                  <AlertTriangle className="h-6 w-6 text-orange-600 mr-2" />
                  Confirm Invoice Edit
                </h2>
                <p className="text-sm text-neutral-600 mt-1">Invoice: {editingSale?.invoiceNo || editingSaleId}</p>
              </div>
              <button
                onClick={() => {
                  setShowEditConfirmModal(false)
                  setPendingSaveData(null)
                }}
                className="text-neutral-400 hover:text-neutral-600"
                aria-label="Close edit confirmation modal"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            <div className="p-6">
              <div className="mb-4 p-4 bg-white border border-neutral-200 border-l-4 border-l-warning rounded-sm">
                <p className="text-yellow-800 font-medium mb-2">Warning: This invoice has payments</p>
                <ul className="text-sm text-yellow-700 space-y-1">
                  <li>• Status: <span className="font-bold">{editingSale?.paymentStatus?.toUpperCase() || 'Unknown'}</span></li>
                  <li>• Total: <span className="font-bold">{formatCurrency(editingSale?.grandTotal || 0)}</span></li>
                  <li>• Paid: <span className="font-bold">{formatCurrency(editingSale?.paidAmount || 0)}</span></li>
                  {!isInvoiceFullySettled({
                    grandTotal: editingSale?.grandTotal,
                    paidAmount: editingSale?.paidAmount,
                    paymentStatus: editingSale?.paymentStatus
                  }) && (
                    <li>• Outstanding: <span className="font-bold text-error">{formatCurrency((editingSale?.grandTotal || 0) - (editingSale?.paidAmount || 0))}</span></li>
                  )}
                </ul>
              </div>

              <p className="text-neutral-700 mb-4">
                Editing this invoice may affect payment records and customer balances. Are you sure you want to continue?
              </p>

              {selectedCustomer && customerChangedDuringEdit && (
                <div className="mb-4 p-3 bg-primary-50 border border-primary-200 rounded-lg">
                  <p className="text-primary-800 text-sm">
                    <strong>Customer Change:</strong> {editingSale?.customerName || 'Original Customer'} → {selectedCustomer?.name || 'Cash Customer'}
                  </p>
                </div>
              )}

              <div className="flex gap-3">
                <button
                  onClick={async () => {
                    setShowEditConfirmModal(false)
                    setLoading(true)
                    try {
                      const saleData = pendingSaveData
                      // Must match main handleSave updateData: omitting isZeroInvoice/roundOff/branch/route broke updates (wrong totals / validation).
                      const updateData = {
                        customerId: saleData.customerId,
                        items: saleData.items,
                        discount: saleData.discount,
                        roundOff: saleData.roundOff ?? 0,
                        payments: saleData.payments || [],
                        notes: saleData.notes || null,
                        isZeroInvoice: !!saleData.isZeroInvoice,
                        ...(saleData.branchId != null && { branchId: saleData.branchId }),
                        ...(saleData.routeId != null && { routeId: saleData.routeId }),
                        ...(saleData.editReason && { editReason: saleData.editReason }),
                        ...(editingSale?.rowVersion && { rowVersion: editingSale.rowVersion }),
                        ...(saleData.invoiceDate && { invoiceDate: saleData.invoiceDate })
                      }
                      const response = await salesAPI.updateSale(editingSaleId, updateData)
                      if (response.success) {
                        const invoiceNo = response.data?.invoiceNo
                        const saleId = response.data?.id
                        toast.success(`Invoice ${invoiceNo || editingSaleId} updated successfully!`, { id: 'invoice-update', duration: 4000 })
                        window.dispatchEvent(new CustomEvent('dataUpdated'))
                        await Promise.all([
                          loadProducts(),
                          loadCustomers(),
                        ])
                        setIsEditMode(false)
                        setEditingSaleId(null)
                        setEditingSale(null)
                        setEditReason('')
                        setCustomerChangedDuringEdit(false)
                        setSearchParams({})
                        setPendingSaveData(null)
                        if (saleId) {
                          setLastCreatedInvoice({
                            id: saleId,
                            invoiceNo: invoiceNo,
                            data: response.data
                          })
                          setScanModeOn(false)
                          setShowInvoiceOptionsModal(true)
                        } else {
                          handleNewInvoice()
                        }
                      } else {
                        const errorMsg = response.message || response.errors?.[0] || 'Failed to update invoice'
                        toast.error(errorMsg)
                      }
                    } catch (error) {
                      console.error('Error updating invoice:', error)
                      const errorMsg = error?.response?.data?.message ||
                        error?.response?.data?.errors?.[0] ||
                        'Failed to update invoice. Please try again.'
                      if (error?.response?.status === 409 && editingSaleId) {
                        toast.error(`Conflict: ${errorMsg}`, { duration: 8000 })
                        loadSaleForEdit(editingSaleId).catch(() => {})
                      } else if (!error?._handledByInterceptor) {
                        toast.error(errorMsg)
                      }
                    } finally {
                      setLoading(false)
                    }
                  }}
                  className="flex-1 px-6 py-3 bg-orange-600 text-white rounded-lg hover:bg-orange-700 transition-colors font-medium"
                >
                  Yes, Update Invoice
                </button>
                <button
                  onClick={() => {
                    setShowEditConfirmModal(false)
                    setPendingSaveData(null)
                  }}
                  className="flex-1 px-6 py-3 bg-neutral-300 text-neutral-700 rounded-lg hover:bg-neutral-400 transition-colors font-medium"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Print format selector (A4, A5, 80mm, 58mm) - shown when user clicks Print from success modal (success modal is closed first so this is visible) */}
      {showPrintFormatModal && lastCreatedInvoice && (
        <PrintOptionsModal
          saleId={lastCreatedInvoice.id}
          invoiceNo={lastCreatedInvoice.invoiceNo}
          onClose={() => setShowPrintFormatModal(false)}
          onPrint={() => setShowPrintFormatModal(false)}
        />
      )}

      {/* Invoice Options Modal */}
      {showInvoiceOptionsModal && lastCreatedInvoice && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-neutral-200 bg-success-bg">
              <div>
                <h2 className="text-xl font-bold text-neutral-900 flex items-center">
                  <CheckCircle className="h-6 w-6 text-success mr-2" />
                  Invoice Generated Successfully!
                </h2>
                <p className="text-sm text-neutral-600 mt-1">Invoice: {lastCreatedInvoice.invoiceNo}</p>
              </div>
              <button
                onClick={handleCloseInvoiceOptions}
                className="text-neutral-400 hover:text-neutral-600"
                aria-label="Close invoice options"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4">
              {/* Payment status: same rules as Billing History (amount-aware if API string lags) */}
              {lastCreatedInvoice.data && (() => {
                const statusBadge = getInvoicePaymentBadge(lastCreatedInvoice.data)
                return (
                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-sm text-neutral-600">Status:</span>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${statusBadge.colorClass}`}
                    >
                      {statusBadge.label}
                    </span>
                  </div>
                )
              })()}
              <p className="text-neutral-700 mb-4">What would you like to do with this invoice?</p>

              {/* Action Buttons - 4 direct format buttons for one-click print */}
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {['A4', 'A5', '80mm', '58mm'].map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handlePrintFormat(fmt)}
                      className="inline-flex items-center gap-1 px-3 py-2 bg-primary-600 text-white text-sm font-medium rounded-md hover:bg-primary-700 transition-colors shadow-sm"
                      title={`Print ${fmt}`}
                    >
                      <Printer className="h-4 w-4" />
                      {fmt}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => handleDeliveryNotePrint('A4')}
                  className="w-full flex items-center justify-center px-6 py-3 bg-warning text-white rounded-lg hover:bg-amber-700 transition-colors shadow-md"
                >
                  <Package className="h-5 w-5 mr-2" />
                  Print Delivery Note
                </button>

                <button
                  onClick={() => handleDownloadPdf(lastCreatedInvoice.id, lastCreatedInvoice.invoiceNo)}
                  className="w-full flex items-center justify-center px-6 py-3 bg-neutral-600 text-white rounded-lg hover:bg-neutral-700 transition-colors shadow-md"
                >
                  <Download className="h-5 w-5 mr-2" />
                  Download PDF
                </button>

                <button
                  onClick={handleWhatsAppShare}
                  className="w-full flex items-center justify-center px-6 py-3 bg-success text-white rounded-lg hover:bg-green-700 transition-colors shadow-md"
                >
                  <MessageCircle className="h-5 w-5 mr-2" />
                  Share via WhatsApp
                </button>

                <button
                  onClick={handleEmailShare}
                  className="w-full flex items-center justify-center px-6 py-3 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors shadow-md"
                >
                  <Mail className="h-5 w-5 mr-2" />
                  Send via Email
                </button>

                {lastCreatedInvoice.data && !isInvoiceFullySettled(lastCreatedInvoice.data) &&
                  (lastCreatedInvoice.data?.customerId ?? lastCreatedInvoice.data?.CustomerId ?? selectedCustomer?.id) ? (
                  <button
                    type="button"
                    onClick={handleCollectInLedger}
                    className="w-full flex items-center justify-center px-6 py-3 min-h-[48px] bg-warning text-white rounded-lg hover:bg-amber-700 transition-colors shadow-md"
                  >
                    <Banknote className="h-5 w-5 mr-2" />
                    Collect balance in Customer Ledger
                  </button>
                ) : null}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end p-6 border-t border-neutral-200 bg-neutral-50">
              <button
                onClick={handleCloseInvoiceOptions}
                className="px-6 py-2 text-neutral-700 bg-white border border-neutral-300 rounded-md hover:bg-neutral-50"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDangerModal
        isOpen={dangerModal.isOpen}
        title={dangerModal.title}
        message={dangerModal.message}
        confirmLabel={dangerModal.confirmLabel}
        showInput={dangerModal.showInput}
        inputPlaceholder={dangerModal.inputPlaceholder}
        defaultValue={dangerModal.defaultValue}
        onConfirm={dangerModal.onConfirm}
        onClose={() => setDangerModal(prev => ({ ...prev, isOpen: false }))}
      />
      {confirmDialog}
    </>
  )
}

function PosEnterprisePageWithProviders(props) {
  const { user } = useAuth()
  return (
    <PosSelectionProvider>
      <PosEnterprisePage key={`${user?.tenantId ?? 'unresolved'}:${user?.id ?? 'anonymous'}:${user?.supportSession ?? 'regular'}`} {...props} />
    </PosSelectionProvider>
  )
}

export default PosEnterprisePageWithProviders

