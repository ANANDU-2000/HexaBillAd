import { useState, useEffect } from 'react'
import { moneyText } from '../../components/ui/Money'
import { useParams, Link, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { buildCustomerLedgerHref } from '../../utils/customerLedgerUrl'
import { MapPin, ArrowLeft, ArrowUp, ArrowDown, ChevronsUp, Plus, Trash2, Edit, Printer, Users, UserPlus, Receipt, BarChart3, TrendingUp, DollarSign, FileText, Calendar, Navigation } from 'lucide-react'
import { formatCurrency } from '../../utils/currency'
import toast from 'react-hot-toast'
import { routesAPI, salesAPI, expensesAPI, adminAPI, branchesAPI } from '../../services/index'
import Modal from '../../components/Modal'
import { Input } from '../../components/Form'
import { isAdminOrOwner } from '../../utils/roles'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import { useAuth } from '../../hooks/useAuth'
import StopLocationMap, { captureDeviceGps } from '../../components/StopLocationMap'
import { localDateString } from '../../utils/dateFormat'
import ErrorState from '../../components/ui/ErrorState'
import { readApiErrorReason } from '../../utils/apiError'
import { moveStop, moveStopToTop, orderedStops, locationNeededStops, runSummaryParts, statusLabel, stopNavigationUrl } from './driverRoute'
import { describeDrivers, POLL_INTERVAL_MS } from './liveLocation'
import { scheduler } from '../../services/scheduler'
import { nearestOrder, sameOrder, moveBefore } from './routeOrder'
import EmptyState from '../../components/ui/EmptyState'
import { PageLoading } from '../../components/Loading'
import LoadingSkeleton from '../../components/ui/LoadingSkeleton'
import { moneyTone } from '../../utils/moneyTone'

const EXPENSE_CATEGORIES = ['Fuel', 'Staff', 'Delivery', 'Vehicle Maintenance', 'Toll/Parking', 'Misc']
const ROUTE_TABS = ['overview', 'customers', 'sales', 'expenses', 'staff', 'performance', 'stops']

const RouteDetailPage = () => {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const ledgerReturnTo = location.pathname + location.search
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState('overview')
  const [route, setRoute] = useState(null)
  const [summary, setSummary] = useState(null)
  const [expenses, setExpenses] = useState([])
  const [loading, setLoading] = useState(true)
  const urlFrom = searchParams.get('fromDate')
  const urlTo = searchParams.get('toDate')
  const computedDefaultFrom = (() => {
    if (urlFrom) return urlFrom
    const d = new Date()
    d.setMonth(d.getMonth() - 1)
    return localDateString(d)
  })()
  const computedDefaultTo = urlTo || localDateString(new Date())

  const [fromDate, setFromDate] = useState(computedDefaultFrom)
  const [toDate, setToDate] = useState(computedDefaultTo)
  const [dateDraftFrom, setDateDraftFrom] = useState(computedDefaultFrom)
  const [dateDraftTo, setDateDraftTo] = useState(computedDefaultTo)
  const [showExpenseModal, setShowExpenseModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [expenseCategory, setExpenseCategory] = useState('Misc')
  const [expenseAmount, setExpenseAmount] = useState('')
  const [expenseDate, setExpenseDate] = useState(localDateString(new Date()))
  const [expenseDescription, setExpenseDescription] = useState('')
  const [selectedExpenseForEdit, setSelectedExpenseForEdit] = useState(null)
  const [dangerModal, setDangerModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => { }
  })
  const [collectionSheet, setCollectionSheet] = useState(null)
  const [collectionSheetDate, setCollectionSheetDate] = useState(localDateString(new Date()))
  const [loadingSheet, setLoadingSheet] = useState(false)
  const [routeSales, setRouteSales] = useState([])
  const [routeSalesLoading, setRouteSalesLoading] = useState(false)
  const [routeSalesFailed, setRouteSalesFailed] = useState(false)
  const [routeSalesReload, setRouteSalesReload] = useState(0)
  const [generalExpenses, setGeneralExpenses] = useState([])
  const [generalExpensesLoading, setGeneralExpensesLoading] = useState(false)
  const [generalExpensesFailed, setGeneralExpensesFailed] = useState(false)
  const [routeExpensesFailed, setRouteExpensesFailed] = useState(false)
  const [generalExpensesReload, setGeneralExpensesReload] = useState(0)
  const [showTodaysRoute, setShowTodaysRoute] = useState(false)
  const [todaysRouteCustomers, setTodaysRouteCustomers] = useState([])
  const [updatingVisitStatus, setUpdatingVisitStatus] = useState(null) // { customerId: status }
  const [reasonDraft, setReasonDraft] = useState(null) // { customerId, status, text } while a failed or skipped stop waits for its reason
  const [showAssignRouteStaffModal, setShowAssignRouteStaffModal] = useState(false)
  const [routeStaffToAssign, setRouteStaffToAssign] = useState([])
  const [routeStaffAssignLoading, setRouteStaffAssignLoading] = useState(false)
  const [routeStaffAssignSaving, setRouteStaffAssignSaving] = useState(false)
  const [routeStaffRemovingId, setRouteStaffRemovingId] = useState(null)
  const [showEditRouteModal, setShowEditRouteModal] = useState(false)
  const [editRouteForm, setEditRouteForm] = useState({ name: '', branchId: '' })
  const [branches, setBranches] = useState([])
  const [savingRouteEdit, setSavingRouteEdit] = useState(false)
  const [stopLocationEnabled, setStopLocationEnabled] = useState(false)
  const [orderSaving, setOrderSaving] = useState(false)
  const [runState, setRunState] = useState(null)
  const [liveOn, setLiveOn] = useState(false)
  const [drivers, setDrivers] = useState([])
  const [liveError, setLiveError] = useState(false)
  const [stopsMap, setStopsMap] = useState([])
  const [stopsMapLoading, setStopsMapLoading] = useState(false)
  const [optPreview, setOptPreview] = useState(null) // proposed order (customer ids) waiting for Save
  const [dragId, setDragId] = useState(null)
  const [pinModal, setPinModal] = useState({
    open: false,
    customerId: null,
    customerName: '',
    mode: 'reached', // reached | update_saved
    selected: null,
    saving: false,
  })

  const canManage = isAdminOrOwner(user)

  const loadRoute = async () => {
    if (!id) return
    try {
      const res = await routesAPI.getRoute(id)
      if (res?.success && res?.data) setRoute(res.data)
      else setRoute(null)
    } catch (e) {
      setRoute(null)
      if (e?.response?.status === 404) {
        toast.error('Route not found')
      }
    }
  }

  const loadSummary = async () => {
    if (!id) return
    try {
      const res = await routesAPI.getRouteSummary(id, fromDate, toDate)
      if (res?.success && res?.data) setSummary(res.data)
      else setSummary(null)
    } catch {
      setSummary(null)
    }
  }

  const loadExpenses = async () => {
    if (!id) return
    try {
      setRouteExpensesFailed(false)
      const res = await routesAPI.getRouteExpenses(id, fromDate, toDate)
      if (res?.success && res?.data) setExpenses(res.data)
      else if (res?.success === false) { setExpenses([]); setRouteExpensesFailed(true) }
      else setExpenses([])
    } catch {
      // A failed load is not "no expenses": show an error with retry.
      setExpenses([])
      setRouteExpensesFailed(true)
    }
  }

  const applyDateRange = () => {
    setFromDate(dateDraftFrom)
    setToDate(dateDraftTo)
  }

  const openAssignRouteStaffModal = async () => {
    setShowAssignRouteStaffModal(true)
    setRouteStaffAssignLoading(true)
    setRouteStaffToAssign([])
    try {
      const res = await adminAPI.getUsers()
      const items = Array.isArray(res?.data) ? res.data : (res?.data?.items ?? [])
      const currentIds = new Set([
        ...(route?.staff || []).map(s => s.userId),
        route?.assignedUserId ? route.assignedUserId : null
      ].filter(Boolean))
      const available = items.filter(u => (u.role || '').toLowerCase() === 'staff' && !currentIds.has(u.id))
      setRouteStaffToAssign(available)
    } catch (e) {
      toast.error('Failed to load staff')
    } finally {
      setRouteStaffAssignLoading(false)
    }
  }

  const handleAssignRouteStaff = async (staffUser) => {
    try {
      setRouteStaffAssignSaving(true)
      const res = await routesAPI.assignStaff(route.id, staffUser.id)
      if (res?.success) {
        toast.success(`${staffUser.name} assigned to this route`)
        setShowAssignRouteStaffModal(false)
        const updated = await routesAPI.getRoute(route.id)
        if (updated?.success && updated?.data) setRoute(updated.data)
      } else {
        toast.error(res?.message || 'Failed to assign staff')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Failed to assign staff')
    } finally {
      setRouteStaffAssignSaving(false)
    }
  }

  const handleRemoveRouteStaff = async (staffUser) => {
    try {
      setRouteStaffRemovingId(staffUser.userId || staffUser.id)
      const res = await routesAPI.unassignStaff(route.id, staffUser.userId || staffUser.id)
      if (res?.success) {
        toast.success(`${staffUser.userName || staffUser.name} removed from this route`)
        const updated = await routesAPI.getRoute(route.id)
        if (updated?.success && updated?.data) setRoute(updated.data)
      } else {
        toast.error(res?.message || 'Failed to remove staff')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Failed to remove staff')
    } finally {
      setRouteStaffRemovingId(null)
    }
  }

  // Load route on mount; load summary/expenses when id or applied date range changes.
  useEffect(() => {
    if (!id) return
    setLoading(true)
    loadRoute().finally(() => setLoading(false))
  }, [id])

  useEffect(() => {
    if (!id || !route) return
    setLoading(true)
    Promise.all([loadSummary(), loadExpenses()]).finally(() => setLoading(false))
  }, [id, fromDate, toDate, route])

  useEffect(() => {
    if (activeTab === 'sales' && id) {
      setRouteSalesLoading(true)
      setRouteSalesFailed(false)
      salesAPI.getSales({ routeId: parseInt(id, 10), pageSize: 100 })
        .then(res => {
          const items = res?.data?.items ?? res?.items ?? []
          setRouteSales(Array.isArray(items) ? items : [])
        })
        // A failed load is not "no invoices": keep the two states apart so a retry is offered.
        .catch(() => { setRouteSales([]); setRouteSalesFailed(true) })
        .finally(() => setRouteSalesLoading(false))
    }
  }, [activeTab, id, routeSalesReload])

  useEffect(() => {
    if (activeTab === 'expenses' && id && route?.branchId) {
      setGeneralExpensesLoading(true)
      setGeneralExpensesFailed(false)
      expensesAPI.getExpenses({ branchId: route.branchId, pageSize: 100 })
        .then(res => {
          const items = res?.data?.items ?? res?.items ?? []
          setGeneralExpenses(Array.isArray(items) ? items : [])
        })
        // A failed load is not "no expenses": keep the states apart and offer a retry.
        .catch(() => { setGeneralExpenses([]); setGeneralExpensesFailed(true) })
        .finally(() => setGeneralExpensesLoading(false))
    }
  }, [activeTab, id, route?.branchId, generalExpensesReload])

  const handleAddExpense = async (e) => {
    e?.preventDefault()
    const amount = parseFloat(expenseAmount)
    if (isNaN(amount) || amount <= 0) {
      toast.error('Enter a valid amount')
      return
    }
    try {
      setSaving(true)
      const res = await routesAPI.createRouteExpense(id, {
        category: expenseCategory,
        amount: amount,
        expenseDate: expenseDate,
        description: expenseDescription?.trim() || undefined
      })
      if (res?.success) {
        toast.success('Expense added', { id: 'route-expense-add' })
        window.dispatchEvent(new CustomEvent('dataUpdated'))
        setShowExpenseModal(false)
        resetExpenseForm()
        loadExpenses()
        loadSummary()
      } else {
        toast.error(res?.message || 'Failed to add expense')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Failed to add expense')
    } finally {
      setSaving(false)
    }
  }

  const resetExpenseForm = () => {
    setExpenseCategory('Misc')
    setExpenseAmount('')
    setExpenseDate(localDateString(new Date()))
    setExpenseDescription('')
    setSelectedExpenseForEdit(null)
  }

  const openAddExpenseModal = () => {
    resetExpenseForm()
    setShowExpenseModal(true)
  }

  const openEditExpenseModal = (expense) => {
    setSelectedExpenseForEdit(expense)
    setExpenseCategory(expense.category || 'Misc')
    setExpenseAmount(String(expense.amount ?? ''))
    setExpenseDate((expense.expenseDate || expense.ExpenseDate || '').toString().split('T')[0] || localDateString(new Date()))
    setExpenseDescription(expense.description || expense.Description || '')
    setShowExpenseModal(true)
  }

  const handleUpdateExpense = async (e) => {
    e?.preventDefault()
    if (!selectedExpenseForEdit) return
    const amount = parseFloat(expenseAmount)
    if (isNaN(amount) || amount <= 0) {
      toast.error('Enter a valid amount')
      return
    }
    try {
      setSaving(true)
      const res = await routesAPI.updateRouteExpense(id, selectedExpenseForEdit.id, {
        category: expenseCategory,
        amount: amount,
        expenseDate: expenseDate,
        description: expenseDescription?.trim() || undefined
      })
      if (res?.success) {
        toast.success('Expense updated', { id: 'route-expense-update' })
        window.dispatchEvent(new CustomEvent('dataUpdated'))
        setShowExpenseModal(false)
        resetExpenseForm()
        loadExpenses()
        loadSummary()
      } else {
        toast.error(res?.message || 'Failed to update expense')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Failed to update expense')
    } finally {
      setSaving(false)
    }
  }

  const openCollectionSheet = async () => {
    if (!id) return
    setLoadingSheet(true)
    try {
      const res = await routesAPI.getRouteCollectionSheet(id, collectionSheetDate)
      if (res?.success && res?.data) setCollectionSheet(res.data)
      else setCollectionSheet(null)
    } catch {
      setCollectionSheet(null)
      toast.error('Failed to load collection sheet')
    } finally {
      setLoadingSheet(false)
    }
  }

  const handleUpdateVisitStatus = async (customerId, status, notes, paymentCollected, locationExtras = {}) => {
    if (!id) return
    const key = `${customerId}-${status}`
    setUpdatingVisitStatus(key)
    try {
      const res = await routesAPI.updateCustomerVisit(id, customerId, {
        visitDate: collectionSheetDate,
        status: status,
        notes: notes || undefined,
        paymentCollected: paymentCollected || undefined,
        ...locationExtras,
      })
      if (res?.success) {
        toast.success(`Status updated to ${status === 'PaymentCollected' ? 'Payment Collected' : status}`, { id: `visit-${customerId}` })
        const refreshRes = await routesAPI.getRouteCollectionSheet(id, collectionSheetDate)
        if (refreshRes?.success && refreshRes?.data) {
          setCollectionSheet(refreshRes.data)
        }
        loadStopsMap()
      } else {
        toast.error(res?.message || 'Failed to update visit status')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error(e?.response?.data?.message || 'Failed to update visit status')
    } finally {
      setUpdatingVisitStatus(null)
    }
  }

  const loadStopsMap = async () => {
    if (!id) return
    setStopsMapLoading(true)
    try {
      const res = await routesAPI.getStopsMap(id, collectionSheetDate)
      if (res?.success && Array.isArray(res.data)) setStopsMap(orderedStops(res.data))
      else setStopsMap([])
      routesAPI.getRun(id).then((r) => setRunState(r?.data ?? null)).catch(() => setRunState(null))
    } catch {
      setStopsMap([])
    } finally {
      setStopsMapLoading(false)
    }
  }

  // Saves a new visiting order straight away; the list is reloaded from the server so what is shown is what is stored.
  const saveStopOrder = async (nextIds) => {
    setOrderSaving(true)
    try {
      await routesAPI.reorderStops(id, nextIds)
      await loadStopsMap()
    } catch (e) {
      toast.error(readApiErrorReason(e, 'The stop order could not be saved.'))
      await loadStopsMap()
    } finally {
      setOrderSaving(false)
    }
  }

  const openMarkReached = async (customer, mode = 'reached') => {
    const gps = await captureDeviceGps()
    setPinModal({
      open: true,
      customerId: customer.customerId,
      customerName: customer.customerName || customer.name || 'Customer',
      mode,
      selected: gps,
      saving: false,
    })
    if (!gps) toast('GPS unavailable. Tap the map to drop a pin.')
  }

  // F04: "Pin now" opens the pin sheet on this stop. If the driver sent a position with a visit, it is offered as the starting pin;
  // otherwise tap the map. Nothing is saved until Confirm.
  const openPinNow = (stop, useProposed = false) => {
    const has = stop.visitLatitude != null && stop.visitLongitude != null
    setPinModal({
      open: true,
      customerId: stop.customerId,
      customerName: stop.customerName || 'Customer',
      mode: 'update_saved',
      selected: useProposed && has ? { lat: Number(stop.visitLatitude), lng: Number(stop.visitLongitude) } : null,
      saving: false,
    })
  }

  // F04: nearest-first from the first stop that has a pin. Shown as a preview; saved only when the owner confirms.
  const previewOptimize = () => {
    const current = stopsMap.map((x) => x.customerId)
    const proposed = nearestOrder(stopsMap, null)
    if (sameOrder(current, proposed)) { toast('The stops are already in the shortest order.'); return }
    setOptPreview(proposed)
  }
  const saveOptimized = async () => {
    const ids = optPreview
    setOptPreview(null)
    await saveStopOrder(ids)
  }

  const confirmPinAction = async () => {
    if (!pinModal.customerId || pinModal.selected?.lat == null || pinModal.selected?.lng == null) {
      toast.error('Choose a location (GPS or map pin)')
      return
    }
    setPinModal((p) => ({ ...p, saving: true }))
    try {
      await handleUpdateVisitStatus(
        pinModal.customerId,
        'Visited',
        undefined,
        undefined,
        {
          latitude: pinModal.selected.lat,
          longitude: pinModal.selected.lng,
          reachedAt: new Date().toISOString(),
          updateSavedLocation: pinModal.mode === 'update_saved',
          manualPin: true,
        }
      )
      setPinModal({ open: false, customerId: null, customerName: '', mode: 'reached', selected: null, saving: false })
    } finally {
      setPinModal((p) => ({ ...p, saving: false }))
    }
  }

  useEffect(() => {
    routesAPI.getLiveLocationFeatureFlag().then((res) => setLiveOn(!!(res?.data?.enabled ?? res?.enabled))).catch(() => setLiveOn(false))
  }, [])

  // Driver positions: only while the Stops tab is open, the route is running and the page is visible; modest polling.
  const routeRunning = !!runState?.current
  useEffect(() => {
    if (!liveOn || activeTab !== 'stops' || !routeRunning || !id) { setDrivers([]); return undefined }
    let cancelled = false
    const poll = async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const res = await routesAPI.getLiveLocations(id)
        if (!cancelled) { setDrivers(describeDrivers(res?.data ?? [])); setLiveError(false) }
      } catch {
        if (!cancelled) setLiveError(true)
      }
    }
    poll()
    const unregister = scheduler.register('route-detail-live', poll, { intervalMs: POLL_INTERVAL_MS })
    return () => { cancelled = true; unregister() }
  }, [liveOn, activeTab, routeRunning, id])

  useEffect(() => {
    routesAPI.getStopLocationFeatureFlag()
      .then((res) => {
        const enabled = !!(res?.data?.enabled ?? res?.enabled)
        setStopLocationEnabled(enabled)
      })
      .catch(() => setStopLocationEnabled(false))
  }, [])

  useEffect(() => {
    if (activeTab === 'stops') loadStopsMap()
  }, [activeTab, id, collectionSheetDate])

  const closeCollectionSheet = () => setCollectionSheet(null)

  const printCollectionSheet = () => {
    window.print()
  }

  const handleDeleteExpense = (expenseId) => {
    setDangerModal({
      isOpen: true,
      title: 'Delete expense?',
      message: 'This expense will be permanently removed from this route.',
      confirmLabel: 'Delete',
      onConfirm: async () => {
        try {
          const res = await routesAPI.deleteRouteExpense(id, expenseId)
          if (res?.success) {
            toast.success('Expense deleted', { id: 'route-expense-delete' })
            window.dispatchEvent(new CustomEvent('dataUpdated'))
            loadExpenses()
            loadSummary()
          } else {
            toast.error(res?.message || 'Failed to delete')
          }
        } catch (e) {
          if (!e?._handledByInterceptor) toast.error('Failed to delete')
        }
      }
    })
  }

  if (loading && !route) {
    return (
      <PageLoading />
    )
  }

  if (!route && !loading) {
    return (
      <div className="p-6">
        <p className="text-neutral-600">Route not found.</p>
        <Link to="/routes" className="text-primary-600 hover:underline mt-2 inline-block">Back to Routes</Link>
      </div>
    )
  }

  const openEditRouteModal = async () => {
    setEditRouteForm({ name: route.name || '', branchId: String(route.branchId ?? '') })
    try {
      const res = await branchesAPI.getBranches()
      const list = res?.data ?? res?.items ?? (Array.isArray(res) ? res : [])
      setBranches(Array.isArray(list) ? list : [])
    } catch {
      setBranches([])
    }
    setShowEditRouteModal(true)
  }

  const handleUpdateRoute = async (e) => {
    e?.preventDefault()
    if (!editRouteForm.name?.trim()) {
      toast.error('Route name is required')
      return
    }
    const branchId = editRouteForm.branchId ? parseInt(editRouteForm.branchId, 10) : null
    if (!branchId) {
      toast.error('Please select a branch')
      return
    }
    try {
      setSavingRouteEdit(true)
      const res = await routesAPI.updateRoute(route.id, {
        name: editRouteForm.name.trim(),
        branchId,
        assignedStaffIds: route.assignedStaffIds || (route.staff || []).map(s => s.userId ?? s.userId) || []
      })
      if (res?.success) {
        toast.success('Route updated')
        window.dispatchEvent(new CustomEvent('dataUpdated'))
        setShowEditRouteModal(false)
        loadRoute()
      } else {
        toast.error(res?.message || 'Failed to update route')
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update route')
    } finally {
      setSavingRouteEdit(false)
    }
  }

  const openDeleteRouteConfirm = () => {
    setDangerModal({
      isOpen: true,
      title: 'Delete route?',
      message: `Delete "${route.name}"? Customers and staff will be unassigned. This cannot be undone.`,
      confirmLabel: 'Delete route',
      onConfirm: async () => {
        try {
          const res = await routesAPI.deleteRoute(route.id)
          if (res?.success !== false) {
            toast.success('Route deleted')
            window.dispatchEvent(new CustomEvent('dataUpdated'))
            navigate('/branches?tab=routes')
          } else {
            toast.error(res?.message || 'Failed to delete route')
          }
        } catch (err) {
          toast.error(err?.response?.data?.message || 'Failed to delete route')
        } finally {
          setDangerModal(prev => ({ ...prev, isOpen: false }))
        }
      }
    })
  }

  return (
    <div className="w-full h-full min-h-0 flex flex-col">
      <Link to="/branches?tab=routes" className="inline-flex items-center gap-1 text-primary-600 hover:underline mb-2 text-sm shrink-0">
        <ArrowLeft className="h-4 w-4" />
        Back to Routes
      </Link>
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-primary-50">
            <MapPin className="h-6 w-6 text-primary-600" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-neutral-900">{route.name}</h1>
            <p className="text-sm text-neutral-500">{route.branchName ?? '—'}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={openCollectionSheet}
          disabled={loadingSheet}
          className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 border border-neutral-300 rounded-lg text-sm text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
        >
          {loadingSheet ? 'Opening…' : 'Collection sheet'}
        </button>
        {canManage && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openEditRouteModal}
              className="inline-flex items-center gap-1 px-3 py-1.5 border border-neutral-300 rounded-lg text-sm text-neutral-700 hover:bg-neutral-50"
            >
              <Edit className="h-4 w-4" />
              Edit route
            </button>
            <button
              type="button"
              onClick={openDeleteRouteConfirm}
              className="inline-flex items-center gap-1 px-3 py-1.5 border border-error-border text-error-fg rounded-lg text-sm hover:bg-error-bg"
            >
              <Trash2 className="h-4 w-4" />
              Delete route
            </button>
          </div>
        )}
      </div>

      <div className="border-b border-neutral-200 mb-3 overflow-x-auto shrink-0">
        <nav className="-mb-px flex gap-2 min-w-max">
          {ROUTE_TABS.map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`py-2 px-3 border-b-2 font-medium text-sm whitespace-nowrap shrink-0 ${activeTab === tab ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              {tab === 'stops' ? 'Stops & order' : tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </nav>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
      {activeTab === 'overview' && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input aria-label="Date" type="date" value={dateDraftFrom} onChange={(e) => setDateDraftFrom(e.target.value)} className="min-h-[36px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm" />
            <input aria-label="Date" type="date" value={dateDraftTo} onChange={(e) => setDateDraftTo(e.target.value)} className="min-h-[36px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm" />
            <button type="button" onClick={applyDateRange} className="min-h-[36px] px-4 bg-primary-600 text-white rounded-full hover:bg-primary-700 text-sm font-semibold">Apply</button>
          </div>
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
              <div className="bg-white rounded-2xl shadow-card px-4 py-3">
                <p className="text-sm text-neutral-500">Total Sales</p>
                <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900">{moneyText(formatCurrency(summary.totalSales))}</p>
              </div>
              <div className="bg-white rounded-2xl shadow-card px-4 py-3">
                <p className="text-sm text-neutral-500">Paid</p>
                <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-success-fg"><span className={moneyTone('paid', summary.totalPayments ?? 0)}>{moneyText(formatCurrency(summary.totalPayments ?? 0))}</span></p>
              </div>
              <div className="bg-white rounded-2xl shadow-card px-4 py-3">
                <p className="text-sm text-neutral-500">Unpaid / Pending</p>
                <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-warning-fg"><span className={moneyTone('due', summary.unpaidAmount ?? 0)}>{moneyText(formatCurrency(summary.unpaidAmount ?? 0))}</span></p>
              </div>
              <div className="bg-white rounded-2xl shadow-card px-4 py-3">
                <p className="text-sm text-neutral-500">Total Expenses</p>
                <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900"><span className={moneyTone('out', summary.totalExpenses)}>{moneyText(formatCurrency(summary.totalExpenses))}</span></p>
              </div>
              <div className="bg-white rounded-2xl shadow-card px-4 py-3">
                <p className="text-sm text-neutral-500">Profit</p>
                <p className={`mt-0.5 text-[19px] font-semibold tracking-tight ${summary.profit >= 0 ? 'text-success-fg' : 'text-error-fg'}`}><span className={moneyTone('profit', summary.profit)}>{formatCurrency(summary.profit)}</span></p>
              </div>
            </div>
          )}
          {route.branchId && (
            <p className="text-sm text-neutral-500">
              Branch: <Link to={`/branches/${route.branchId}`} className="text-primary-600 hover:underline">{route.branchName || 'View'}</Link>
            </p>
          )}
        </>
      )}

      {activeTab === 'customers' && (
        <div>
          {(!route.customers || route.customers.length === 0) ? (
            <EmptyState compact title="No customers on this route" description="Add customers and assign them to this route." />
          ) : (
            <div className="overflow-x-auto rounded-2xl bg-white shadow-card">
              <table className="min-w-full divide-y divide-neutral-200">
                <thead className="bg-neutral-50 sticky top-0">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-neutral-600 ">Customer</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-neutral-600 ">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 bg-white">
                  {route.customers.map(rc => (
                    <tr key={rc.customerId || rc.id} className="hover:bg-neutral-50">
                      <td className="px-4 py-2 font-medium">{rc.customerName}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => navigate(buildCustomerLedgerHref({ customerId: rc.customerId }), { state: { returnTo: ledgerReturnTo } })}
                          className="min-h-[44px] text-sm text-primary-600 hover:underline"
                        >
                          Ledger
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'sales' && (
        <div>
          {routeSalesLoading ? (
            <div className="py-4"><LoadingSkeleton variant="line" count={3} label="Loading invoices" /></div>
          ) : routeSalesFailed ? (
            <ErrorState compact title="Invoices could not be loaded" message="Check your connection and try again. Nothing was changed." onAction={() => setRouteSalesReload(n => n + 1)} />
          ) : routeSales.length === 0 ? (
            <EmptyState compact title="No invoices for this route yet." />
          ) : (
            <>
            {/* Phone: invoice, customer, total and status together with a 44px View action (UX-02) */}
            <ul className="md:hidden divide-y divide-neutral-100 rounded-2xl bg-white shadow-card" aria-label="Route invoices">
              {routeSales.map(s => {
                const status = (s.status || 'Pending')
                const tone = status.toLowerCase() === 'paid' ? 'bg-green-100 text-success-fg' : status.toLowerCase() === 'partial' ? 'bg-warning-bg text-warning-fg' : 'bg-red-100 text-error-fg'
                return (
                  <li key={s.id} className="px-3 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{s.invoiceNumber || s.invoiceNo || s.id}</p>
                        <p className="break-words text-sm text-neutral-700">{s.customerName || '—'}</p>
                        <p className="text-xs text-neutral-500">{s.invoiceDate ? new Date(s.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold tabular-nums">{formatCurrency(s.grandTotal ?? s.total ?? 0)}</p>
                        <span className={`inline-block mt-1 px-2 py-0.5 rounded text-xs font-medium ${tone}`}>{status}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/sales-ledger?invoiceId=${s.id}`)}
                      aria-label={`View invoice ${s.invoiceNumber || s.invoiceNo || s.id}`}
                      className="mt-2 inline-flex min-h-11 items-center rounded border border-neutral-300 px-4 text-sm text-primary-700"
                    >
                      View
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="hidden md:block overflow-x-auto rounded-2xl bg-white shadow-card">
              <table className="min-w-full divide-y divide-neutral-200">
                <thead className="bg-neutral-50 sticky top-0">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-neutral-600 ">Invoice No</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-neutral-600 ">Customer</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-neutral-600 ">Date</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-neutral-600 ">Total</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-neutral-600 ">Status</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-neutral-600 ">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 bg-white">
                  {routeSales.map(s => (
                    <tr key={s.id} className="hover:bg-neutral-50">
                      <td className="px-4 py-2 font-medium">{s.invoiceNumber || s.invoiceNo || s.id}</td>
                      <td className="px-4 py-2 text-sm">{s.customerName || '—'}</td>
                      <td className="px-4 py-2 text-sm">{s.invoiceDate ? new Date(s.invoiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                      <td className="px-4 py-2 text-sm text-right">{formatCurrency(s.grandTotal ?? s.total ?? 0)}</td>
                      <td className="px-4 py-2 text-right"><span className={`px-2 py-0.5 rounded text-xs font-medium ${(s.status || '').toLowerCase() === 'paid' ? 'bg-green-100 text-success-fg' : (s.status || '').toLowerCase() === 'partial' ? 'bg-warning-bg text-warning-fg' : 'bg-red-100 text-error-fg'}`}>{s.status || 'Pending'}</span></td>
                      <td className="px-4 py-2 text-right"><button type="button" onClick={() => navigate(`/sales-ledger?invoiceId=${s.id}`)} className="text-primary-600 hover:underline text-sm">View</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'expenses' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <h2 className="text-lg font-medium text-neutral-800">Route Expenses</h2>
            {canManage && (
              <button
                type="button"
                onClick={openAddExpenseModal}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm"
              >
                <Plus className="h-4 w-4" />
                Add Route Expense
              </button>
            )}
          </div>
          
          {/* Route Expenses Section */}
          <div className="mb-6">
            <h3 className="text-md font-medium text-neutral-700 mb-3">Route-Specific Expenses (Fuel, Staff, Delivery, etc.)</h3>
            {routeExpensesFailed ? (
              <ErrorState compact title="Route expenses could not be loaded" message="Check your connection and try again. Nothing was changed." onAction={() => loadExpenses()} />
            ) : expenses.length === 0 ? (
              <EmptyState compact title="No route expenses in this date range." />
            ) : (
              <ul className="space-y-2">
                {expenses.map((e) => (
                  <li key={e.id} className="flex items-center justify-between p-3 bg-white rounded-lg border border-neutral-200">
                    <div>
                      <span className="font-medium">{e.category}</span>
                      <span className="text-neutral-600 ml-2">{formatCurrency(e.amount)}</span>
                      {e.description && <p className="text-sm text-neutral-500">{e.description}</p>}
                      <p className="text-xs text-slate-500">{e.expenseDate?.split('T')[0]}</p>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditExpenseModal(e)}
                          className="p-1.5 text-primary-600 hover:bg-primary-50 rounded"
                          aria-label="Edit expense"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteExpense(e.id)}
                          className="p-1.5 text-error-fg hover:bg-error-bg rounded"
                          aria-label="Delete expense"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {expenses.length > 0 && (
              <p className="text-sm text-neutral-600 mt-2">
                Route Expenses Total: <span className="font-semibold"><span className={moneyTone('out', expenses.reduce((sum, e) => sum + (e.amount || 0), 0))}>{formatCurrency(expenses.reduce((sum, e) => sum + (e.amount || 0), 0))}</span></span>
              </p>
            )}
          </div>

          {/* General Expenses Section */}
          {route?.branchId && (
            <div className="mb-6">
              <h3 className="text-md font-medium text-neutral-700 mb-3">Branch-Level Expenses (Rent, Utilities, etc.)</h3>
              {generalExpensesLoading ? (
                <div className="py-4"><LoadingSkeleton variant="line" count={3} label="Loading branch expenses" /></div>
              ) : generalExpensesFailed ? (
                <ErrorState compact title="Branch expenses could not be loaded" message="Check your connection and try again. Nothing was changed." onAction={() => setGeneralExpensesReload(n => n + 1)} />
              ) : generalExpenses.length === 0 ? (
                <EmptyState compact title="No branch-level expenses allocated to this route's branch." />
              ) : (
                <>
                  <ul className="space-y-2">
                    {generalExpenses.map((e) => (
                      <li key={e.id} className="flex items-center justify-between p-3 bg-neutral-50 rounded-lg border border-neutral-200">
                        <div>
                          <span className="font-medium">{e.categoryName || 'Uncategorized'}</span>
                          <span className="text-neutral-600 ml-2">{formatCurrency(e.amount || 0)}</span>
                          {e.note && <p className="text-sm text-neutral-500">{e.note}</p>}
                          <p className="text-xs text-slate-500">{e.date ? new Date(e.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</p>
                        </div>
                        <span className="text-xs text-neutral-500">Branch Expense</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-sm text-neutral-600 mt-2">
                    Branch Expenses Total: <span className="font-semibold"><span className={moneyTone('out', generalExpenses.reduce((sum, e) => sum + (e.amount || 0), 0))}>{formatCurrency(generalExpenses.reduce((sum, e) => sum + (e.amount || 0), 0))}</span></span>
                  </p>
                </>
              )}
            </div>
          )}

          {/* Combined Total */}
          {(expenses.length > 0 || generalExpenses.length > 0) && (
            <div className="bg-primary-50 rounded-lg border border-primary-200 p-4">
              <p className="text-sm font-medium text-neutral-700 mb-1">Combined Expenses Total</p>
              <p className="text-xl font-semibold text-primary-700">
                <span className={moneyTone('out', 
                  expenses.reduce((sum, e) => sum + (e.amount || 0), 0) +
                  generalExpenses.reduce((sum, e) => sum + (e.amount || 0), 0)
                )}>{formatCurrency(
                  expenses.reduce((sum, e) => sum + (e.amount || 0), 0) +
                  generalExpenses.reduce((sum, e) => sum + (e.amount || 0), 0)
                )}</span>
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                Note: Route expenses are specific to this route. Branch expenses are shared across all routes in the branch.
              </p>
            </div>
          )}
        </>
      )}

      {activeTab === 'staff' && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <p className="text-sm text-neutral-500">Staff assigned to this route.</p>
            {canManage && (
              <button
                type="button"
                onClick={openAssignRouteStaffModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm font-medium"
              >
                <UserPlus className="h-4 w-4" />
                Assign Staff
              </button>
            )}
          </div>
          <div className="space-y-3 mb-4">
            {route?.assignedStaffName && (
              <div className="p-3 bg-neutral-50 rounded-lg border border-neutral-200">
                <p className="text-sm text-neutral-500">Primary assigned staff</p>
                <p className="font-medium">{route.assignedStaffName}</p>
              </div>
            )}
            {(!route?.staff || route.staff.length === 0) && !route?.assignedStaffName ? (
              <EmptyState compact title="No staff assigned to this route" description={'Click "Assign Staff" above.'} />
            ) : (
              <div className="overflow-x-auto rounded-2xl bg-white shadow-card">
                <table className="min-w-full divide-y divide-neutral-200">
                  <thead className="bg-neutral-50 sticky top-0">
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-neutral-600 ">Name</th>
                      {canManage && <th className="px-4 py-2 text-right text-xs font-medium text-neutral-600 ">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 bg-white">
                    {route?.assignedStaffName && (
                      <tr>
                        <td className="px-4 py-2 font-medium">{route.assignedStaffName} (Primary)</td>
                        {canManage && <td className="px-4 py-2 text-right"><span className="text-xs text-slate-500">Primary</span></td>}
                      </tr>
                    )}
                    {(route?.staff || []).filter(s => s.userName !== route.assignedStaffName).map(s => (
                      <tr key={s.userId}>
                        <td className="px-4 py-2 font-medium">{s.userName}</td>
                        {canManage && (
                          <td className="px-4 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveRouteStaff(s)}
                              disabled={routeStaffRemovingId === s.userId}
                              className="text-error-fg hover:bg-error-bg rounded px-2 py-1 text-sm font-medium disabled:opacity-50"
                            >
                              {routeStaffRemovingId === s.userId ? 'Removing…' : 'Remove'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {showAssignRouteStaffModal && (
            <Modal
              isOpen={true}
              title="Assign staff to this route"
              onClose={() => !routeStaffAssignSaving && setShowAssignRouteStaffModal(false)}
              size="md"
            >
              {routeStaffAssignLoading ? (
                <div className="py-4">
                  <LoadingSkeleton variant="line" count={3} label="Loading staff" />
                </div>
              ) : routeStaffToAssign.length === 0 ? (
                <p className="text-neutral-500 py-4">No other staff to assign. All staff are already assigned or there are no Staff users created yet.</p>
              ) : (
                <ul className="space-y-2 max-h-64 overflow-y-auto">
                  {routeStaffToAssign.map(u => (
                    <li key={u.id} className="flex min-h-[48px] items-center justify-between px-4 py-2.5 rounded-2xl bg-white shadow-card hover:bg-neutral-50">
                      <div>
                        <span className="font-medium">{u.name}</span>
                        <span className="text-sm text-neutral-500 ml-2">{u.email}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAssignRouteStaff(u)}
                        disabled={routeStaffAssignSaving}
                        className="px-3 py-1 bg-primary-600 text-white rounded text-sm hover:bg-primary-700 disabled:opacity-50"
                      >
                        Assign
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Modal>
          )}
        </div>
      )}

      {activeTab === 'performance' && (
        <div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <input aria-label="Date" type="date" value={dateDraftFrom} onChange={(e) => setDateDraftFrom(e.target.value)} className="min-h-[36px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm" />
            <input aria-label="Date" type="date" value={dateDraftTo} onChange={(e) => setDateDraftTo(e.target.value)} className="min-h-[36px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm" />
            <button type="button" onClick={applyDateRange} className="min-h-[36px] px-4 bg-primary-600 text-white rounded-full hover:bg-primary-700 text-sm font-semibold">Apply</button>
          </div>
          {summary && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <TrendingUp className="h-4 w-4 text-primary-600" />
                    <p className="text-sm text-neutral-500">Total Sales</p>
                  </div>
                  <p className="text-xl font-semibold text-neutral-900">{formatCurrency(summary.totalSales)}</p>
                </div>
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <DollarSign className="h-4 w-4 text-primary-600" />
                    <p className="text-sm text-neutral-500">Total Expenses</p>
                  </div>
                  <p className="text-xl font-semibold text-neutral-900"><span className={moneyTone('out', summary.totalExpenses)}>{formatCurrency(summary.totalExpenses)}</span></p>
                </div>
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <BarChart3 className="h-4 w-4 text-primary-600" />
                    <p className="text-sm text-neutral-500">Net Profit</p>
                  </div>
                  <p className={`text-xl font-semibold ${summary.profit >= 0 ? 'text-success-fg' : 'text-error-fg'}`}><span className={moneyTone('profit', summary.profit)}>{formatCurrency(summary.profit)}</span></p>
                </div>
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <Receipt className="h-4 w-4 text-primary-600" />
                    <p className="text-sm text-neutral-500">Profit Margin</p>
                  </div>
                  <p className={`text-xl font-semibold ${summary.totalSales > 0 && (summary.profit / summary.totalSales * 100) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                    {summary.totalSales > 0 ? `${(summary.profit / summary.totalSales * 100).toFixed(1)}%` : '—'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <p className="text-sm text-neutral-500">Cost of Goods Sold</p>
                  <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900">{moneyText(formatCurrency(summary.costOfGoodsSold || 0))}</p>
                </div>
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <p className="text-sm text-neutral-500">Gross Profit</p>
                  <p className={`mt-0.5 text-[19px] font-semibold tracking-tight ${(summary.totalSales - (summary.costOfGoodsSold || 0)) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                    {formatCurrency(summary.totalSales - (summary.costOfGoodsSold || 0))}
                  </p>
                </div>
                <div className="bg-white rounded-lg border border-neutral-200 p-4">
                  <p className="text-sm text-neutral-500">Gross Margin</p>
                  <p className={`mt-0.5 text-[19px] font-semibold tracking-tight ${summary.totalSales > 0 && ((summary.totalSales - (summary.costOfGoodsSold || 0)) / summary.totalSales * 100) >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>
                    {summary.totalSales > 0 ? `${((summary.totalSales - (summary.costOfGoodsSold || 0)) / summary.totalSales * 100).toFixed(1)}%` : '—'}
                  </p>
                </div>
              </div>
              <div className="bg-white rounded-lg border border-neutral-200 p-4">
                <h3 className="text-md font-medium text-neutral-800 mb-3 flex items-center gap-2">
                  <BarChart3 className="h-4 w-4" />
                  Performance Summary
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <p className="text-sm text-neutral-500">Invoice Count</p>
                    <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900">{summary.invoiceCount ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-sm text-neutral-500">Average Invoice Size</p>
                    <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900">
                      {(summary.invoiceCount ?? 0) > 0 ? formatCurrency(summary.totalSales / (summary.invoiceCount ?? 1)) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-neutral-500">Visits Recorded</p>
                    <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900">{summary.visitCount ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-sm text-neutral-500">Expense Ratio</p>
                    <p className="mt-0.5 text-[19px] font-semibold tracking-tight text-neutral-900">
                      {summary.totalSales > 0 ? `${(summary.totalExpenses / summary.totalSales * 100).toFixed(1)}%` : '—'}
                    </p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-neutral-500">Customer count on route: {route?.customers?.length ?? 0}</p>
              </div>
            </>
          )}
          {!summary && !loading && (
            <p className="text-neutral-500">Select a date range and click Apply to load performance metrics.</p>
          )}
          <p className="mt-4 text-sm text-neutral-500 flex items-center gap-1"><BarChart3 className="h-4 w-4" />Route performance metrics for selected date range.</p>
        </div>
      )}

      {activeTab === 'stops' && (
        <div className="space-y-4">
          {runState && (runState.current || runState.last) && (
            <div className="rounded-lg border border-neutral-200 bg-white p-3 space-y-2" data-testid="route-run-card">
              <p className="text-sm font-medium text-neutral-800">
                {runState.current
                  ? `In progress since ${new Date(runState.current.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : `Last run ended ${new Date(runState.last.endedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}
              </p>
              <div className="grid grid-cols-4 gap-2 text-center">
                {runSummaryParts(runState.current || runState.last).map((p) => (
                  <div key={p.key} className="rounded-xl bg-white shadow-card px-1.5 py-1.5">
                    <div className="font-semibold">{p.value}</div>
                    <div className="text-xs text-neutral-600">{p.label}</div>
                  </div>
                ))}
              </div>
              {!runState.current && runState.last?.endNote && <p className="text-sm text-neutral-700">Driver note: {runState.last.endNote}</p>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm text-neutral-600">Date</label>
            <input aria-label="Date"
              type="date"
              value={collectionSheetDate}
              onChange={(e) => setCollectionSheetDate(e.target.value)}
              className="min-h-[36px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm"
            />
            <button
              type="button"
              onClick={loadStopsMap}
              className="px-3 py-1.5 bg-primary-600 text-white rounded-lg text-sm"
            >
              Refresh
            </button>
            {canManage && stopsMap.length > 1 && (
              <button type="button" onClick={previewOptimize} disabled={orderSaving} data-testid="optimize-order" className="px-3 py-1.5 border border-neutral-300 bg-white rounded-lg text-sm disabled:opacity-50">
                Optimize order
              </button>
            )}
          </div>
          {optPreview && (
            <div className="rounded-lg border border-neutral-200 bg-white p-3 text-sm space-y-2" data-testid="optimize-preview">
              <p className="font-medium text-neutral-900">Proposed order (nearest stop first, starting from the first stop with a location)</p>
              <ol className="list-decimal pl-5 text-neutral-800">
                {optPreview.map((cid) => <li key={cid}>{stopsMap.find((x) => x.customerId === cid)?.customerName}</li>)}
              </ol>
              <p className="text-xs text-neutral-600">Stops without a location stay at the end. Nothing changes until you save.</p>
              <div className="flex gap-2">
                <button type="button" onClick={saveOptimized} className="px-3 py-1.5 bg-primary-600 text-white rounded-lg text-sm">Save this order</button>
                <button type="button" onClick={() => setOptPreview(null)} className="px-3 py-1.5 border border-neutral-300 rounded-lg text-sm">Cancel</button>
              </div>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2 lg:items-start" data-testid="planner-split">
          <div className="space-y-4 lg:sticky lg:top-[calc(var(--hb-top)+1rem)]">
          {stopLocationEnabled && (stopsMapLoading ? (
            <LoadingSkeleton variant="chart" label="Loading stops" />
          ) : (
            <StopLocationMap
              stops={stopsMap}
              height={360}
              numbered
              showPath
              drivers={drivers.map((d) => ({ id: d.userId, name: d.userName, lat: Number(d.latitude), lng: Number(d.longitude), stale: d.stale }))}
            />
          ))}
          {liveOn && routeRunning && (
            <div className="rounded-lg border border-neutral-200 bg-white p-3 space-y-1" data-testid="driver-location-card">
              <p className="text-sm font-medium text-neutral-800">Driver location</p>
              {drivers.length === 0 && !liveError && <p className="text-sm text-neutral-600">No driver is sharing a location right now.</p>}
              {liveError && <p className="text-sm text-warning-fg">The driver positions could not be refreshed. They will be tried again.</p>}
              <ul className="space-y-1">
                {drivers.map((d) => (
                  <li key={d.userId} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`driver-row-${d.userId}`}>
                    <span className="font-medium">{d.userName}</span>
                    <span className="text-neutral-600">updated {d.ageLabel}{d.accuracyLabel ? `, accurate to ${d.accuracyLabel}` : ''}</span>
                    {d.stale && <span className="rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-fg">Not recent</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          </div>
          <div className="space-y-4 min-w-0">
          {stopLocationEnabled && locationNeededStops(stopsMap).length > 0 && (
            <div className="rounded-sm border border-neutral-200 bg-white p-3 text-sm" data-testid="planner-location-needed">
              <p className="font-medium text-warning-fg">Location needed</p>
              <p className="text-neutral-700">These stops have no shop location, so they are left off the map and the driver has no directions to them: {locationNeededStops(stopsMap).map((s) => s.customerName).join(', ')}.</p>
            </div>
          )}
          <div className="bg-white rounded-lg border border-neutral-200 overflow-x-auto">
            <table className="w-full text-sm" data-testid="stops-table">
              <thead className="bg-neutral-50 border-b">
                <tr>
                  <th className="text-left px-3 py-2 w-10">#</th>
                  <th className="text-left px-3 py-2">Customer</th>
                  {stopLocationEnabled && <th className="text-left px-3 py-2">Location</th>}
                  <th className="text-left px-3 py-2">Status</th>
                  {canManage && <th className="text-left px-3 py-2 print:hidden">Order</th>}
                  {stopLocationEnabled && <th className="text-right px-3 py-2 print:hidden">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {(stopsMap || []).map((s, index) => (
                  <tr
                    key={s.customerId}
                    className={`border-b border-neutral-100 ${dragId === s.customerId ? 'opacity-50' : ''}`}
                    data-testid={`planner-stop-${s.customerId}`}
                    draggable={canManage && !orderSaving}
                    onDragStart={() => setDragId(s.customerId)}
                    onDragEnd={() => setDragId(null)}
                    onDragOver={(e) => { if (dragId != null) e.preventDefault() }}
                    onDrop={(e) => { e.preventDefault(); const from = dragId; setDragId(null); if (from != null) saveStopOrder(moveBefore(stopsMap.map((x) => x.customerId), from, s.customerId)) }}
                  >
                    <td className="px-3 py-2 font-semibold">{s.position}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{s.customerName}</div>
                      {s.address && <div className="text-xs text-neutral-600">{s.address}</div>}
                    </td>
                    {stopLocationEnabled && (
                      <td className="px-3 py-2 text-neutral-600">
                        {s.needsLocation
                          ? (
                            <span className="inline-flex flex-wrap items-center gap-1">
                              <span className="text-warning-fg">No location yet</span>
                              {canManage && <button type="button" onClick={() => openPinNow(s)} className="text-xs px-2 py-1 rounded border border-neutral-300 bg-white" data-testid={`pin-now-${s.customerId}`}>Pin now</button>}
                              {canManage && s.visitLatitude != null && <button type="button" onClick={() => openPinNow(s, true)} className="text-xs px-2 py-1 rounded border border-neutral-300 bg-white" data-testid={`use-driver-pin-${s.customerId}`}>Use driver's pin</button>}
                            </span>
                          )
                          : <>Location saved{stopNavigationUrl(s) && <> · <a href={stopNavigationUrl(s)} target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">Open in maps</a></>}</>}
                      </td>
                    )}
                    <td className="px-3 py-2">{statusLabel(s.mapStatus)}</td>
                    {canManage && (
                      <td className="px-3 py-2 print:hidden">
                        <div className="flex gap-1">
                          <button type="button" aria-label={`Move ${s.customerName} up`} disabled={orderSaving || index === 0}
                            className="inline-flex h-9 w-9 items-center justify-center rounded border border-neutral-300 disabled:opacity-40"
                            onClick={() => saveStopOrder(moveStop(stopsMap.map((x) => x.customerId), s.customerId, -1))}>
                            <ArrowUp className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button type="button" aria-label={`Move ${s.customerName} down`} disabled={orderSaving || index === stopsMap.length - 1}
                            className="inline-flex h-9 w-9 items-center justify-center rounded border border-neutral-300 disabled:opacity-40"
                            onClick={() => saveStopOrder(moveStop(stopsMap.map((x) => x.customerId), s.customerId, 1))}>
                            <ArrowDown className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button type="button" aria-label={`Make ${s.customerName} the first stop`} disabled={orderSaving || index === 0}
                            className="inline-flex h-9 w-9 items-center justify-center rounded border border-neutral-300 disabled:opacity-40"
                            onClick={() => saveStopOrder(moveStopToTop(stopsMap.map((x) => x.customerId), s.customerId))}>
                            <ChevronsUp className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    )}
                    {stopLocationEnabled && (
                      <td className="px-3 py-2 text-right space-x-2 print:hidden">
                        <button
                          type="button"
                          onClick={() => openMarkReached(s, 'reached')}
                          className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-success text-white"
                        >
                          <Navigation className="h-3 w-3" /> Mark reached
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openMarkReached(s, 'update_saved')}
                            className="text-xs px-2 py-1 rounded border border-neutral-300"
                          >
                            Update saved
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {!stopsMapLoading && (!stopsMap || stopsMap.length === 0) && (
                  <tr><td colSpan={6} className="px-4"><EmptyState compact title="No customers on this route." /></td></tr>
                )}
              </tbody>
            </table>
          </div>
          {stopLocationEnabled && (
            <div className="flex flex-wrap gap-3 text-xs text-neutral-600">
              <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-slate-500 mr-1" />Not visited</span>
              <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-blue-600 mr-1" />Arrived</span>
              <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-success mr-1" />Delivered</span>
              <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-red-600 mr-1" />Failed</span>
              <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-warning-fg mr-1" />Skipped</span>
            </div>
          )}
          </div>
          </div>
        </div>
      )}
      </div>

      {showExpenseModal && (
        <Modal
          isOpen={true}
          title={selectedExpenseForEdit ? 'Edit route expense' : 'Add route expense'}
          onClose={() => !saving && (setShowExpenseModal(false), resetExpenseForm())}
        >
          <form onSubmit={selectedExpenseForEdit ? handleUpdateExpense : handleAddExpense} className="space-y-4">
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-neutral-700">Category</label>
              <select aria-label="Category"
                value={expenseCategory}
                onChange={(e) => setExpenseCategory(e.target.value)}
                className="block w-full px-3 py-2.5 bg-white border border-neutral-200 rounded-lg shadow-sm text-neutral-900 sm:text-sm"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <Input
              label="Amount"
              type="number" inputMode="decimal"
              step="0.01"
              min="0"
              value={expenseAmount}
              onChange={(e) => setExpenseAmount(e.target.value)}
              required
              placeholder="0.00"
            />
            <Input
              label="Date"
              type="date"
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              required
            />
            <Input
              label="Description (optional)"
              value={expenseDescription}
              onChange={(e) => setExpenseDescription(e.target.value)}
              placeholder="Notes"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setShowExpenseModal(false); resetExpenseForm() }} className="px-4 py-2 border border-neutral-300 rounded-lg">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 bg-primary-600 text-white rounded-lg disabled:opacity-50">
                {saving ? 'Saving...' : selectedExpenseForEdit ? 'Update' : 'Add'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {collectionSheet && (
        <Modal isOpen={true} title="Daily Collection Sheet" onClose={closeCollectionSheet} size="lg">
          <div id="collection-sheet-print" className="space-y-4 print:space-y-2">
            <style>{`
              @media print {
                body * { visibility: hidden; }
                #collection-sheet-print, #collection-sheet-print * { visibility: visible; }
                #collection-sheet-print { position: absolute; left: 0; top: 0; width: 100%; }
                .print\\:hidden { display: none !important; }
                table { page-break-inside: avoid; }
                tr { page-break-inside: avoid; }
              }
            `}</style>
            <div className="text-sm text-neutral-600 print:text-xs border-b border-neutral-300 pb-3 print:pb-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p><strong>Route:</strong> {collectionSheet.routeName}</p>
                  <p><strong>Branch:</strong> {collectionSheet.branchName}</p>
                </div>
                <div>
                  <p><strong>Date:</strong> {collectionSheet.date}</p>
                  {collectionSheet.staffName && <p><strong>Staff:</strong> {collectionSheet.staffName}</p>}
                </div>
              </div>
            </div>
            <table className="w-full border-collapse text-sm print:text-xs">
              <thead>
                <tr className="border-b-2 border-neutral-400 bg-neutral-100 print:bg-neutral-200">
                  <th className="text-left py-2 px-2 print:py-1 print:px-1 font-semibold">#</th>
                  <th className="text-left py-2 px-2 print:py-1 print:px-1 font-semibold">Customer</th>
                  <th className="text-left py-2 px-2 print:py-1 print:px-1 font-semibold">Phone</th>
                  <th className="text-right py-2 px-2 print:py-1 print:px-1 font-semibold">Outstanding</th>
                  <th className="text-right py-2 px-2 print:py-1 print:px-1 font-semibold">Today&apos;s Invoice</th>
                  <th className="text-center py-2 px-2 print:py-1 print:px-1 font-semibold print:hidden">Visit Status</th>
                  <th className="text-center py-2 px-2 print:py-1 print:px-1 font-semibold print:w-16">Status</th>
                </tr>
              </thead>
              <tbody>
                {collectionSheet.customers?.map((c, i) => {
                  const statusColors = {
                    'NotVisited': 'bg-neutral-100 text-neutral-600',
                    'Visited': 'bg-primary-100 text-primary-700',
                    'NotHome': 'bg-warning-bg text-warning-fg',
                    'PaymentCollected': 'bg-emerald-100 text-success-fg',
                    'Rescheduled': 'bg-slate-50 text-slate-700',
                    'Arrived': 'bg-sky-100 text-sky-800',
                    'Delivered': 'bg-green-100 text-success-fg',
                    'Failed': 'bg-red-100 text-error-fg',
                    'Skipped': 'bg-neutral-200 text-neutral-700'
                  }
                  const statusLabels = {
                    'NotVisited': 'Not Visited',
                    'Visited': 'Visited',
                    'NotHome': 'Not Home',
                    'PaymentCollected': 'Payment Collected',
                    'Rescheduled': 'Rescheduled',
                    'Arrived': 'Arrived',
                    'Delivered': 'Delivered',
                    'Failed': 'Delivery failed',
                    'Skipped': 'Skipped'
                  }
                  const currentStatus = c.visitStatus || 'NotVisited'
                  const isUpdating = updatingVisitStatus === `${c.customerId}-${currentStatus}`
                  return (
                    <tr key={c.customerId} className="border-b border-neutral-200 print:border-neutral-300">
                      <td className="py-2 px-2 print:py-1 print:px-1">{i + 1}</td>
                      <td className="py-2 px-2 print:py-1 print:px-1 font-medium">{c.customerName}</td>
                      <td className="py-2 px-2 print:py-1 print:px-1">{c.phone || '—'}</td>
                      <td className="py-2 px-2 print:py-1 print:px-1 text-right font-medium"><span className={moneyTone('due', c.outstandingBalance)}>{formatCurrency(c.outstandingBalance)}</span></td>
                      <td className="py-2 px-2 print:py-1 print:px-1 text-right">{c.todayInvoiceAmount != null ? formatCurrency(c.todayInvoiceAmount) : '—'}</td>
                      <td className="py-2 px-2 print:py-1 print:px-1 text-center print:hidden">
                        <div className="flex flex-col items-center gap-1">
                          <select
                            value={currentStatus}
                            onChange={(e) => {
                              const newStatus = e.target.value
                              // A failed or skipped stop needs a reason first, so ask for it before saving anything.
                              if (newStatus === 'Failed' || newStatus === 'Skipped') {
                                setReasonDraft({ customerId: c.customerId, status: newStatus, text: c.visitNotes || '' })
                                return
                              }
                              setReasonDraft(null)
                              const paymentAmount = newStatus === 'PaymentCollected' && c.outstandingBalance > 0 ? c.outstandingBalance : null
                              handleUpdateVisitStatus(c.customerId, newStatus, c.visitNotes, paymentAmount)
                            }}
                            disabled={isUpdating}
                            className={`text-xs px-2 py-1 rounded border font-medium ${statusColors[currentStatus] || statusColors['NotVisited']} disabled:opacity-50`}
                          >
                            <option value="NotVisited">Not Visited</option>
                            <option value="Visited">Visited</option>
                            <option value="NotHome">Not Home</option>
                            <option value="PaymentCollected">Payment Collected</option>
                            <option value="Rescheduled">Rescheduled</option>
                            <option value="Arrived">Arrived</option>
                            <option value="Delivered">Delivered</option>
                            <option value="Failed">Delivery failed</option>
                            <option value="Skipped">Skipped</option>
                          </select>
                          {reasonDraft?.customerId === c.customerId && (
                            <div className="flex w-full min-w-[12rem] flex-col gap-1 text-left">
                              <label htmlFor={`visit-reason-${c.customerId}`} className="text-xs font-medium text-neutral-700">
                                Reason ({statusLabels[reasonDraft.status]})
                              </label>
                              <input
                                id={`visit-reason-${c.customerId}`}
                                className="min-h-11 rounded border border-neutral-300 px-2 text-base md:min-h-0 md:text-sm"
                                maxLength={500}
                                value={reasonDraft.text}
                                onChange={(e) => setReasonDraft((d) => ({ ...d, text: e.target.value }))}
                              />
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={reasonDraft.text.trim().length < 3 || isUpdating}
                                  onClick={async () => {
                                    const draft = reasonDraft
                                    await handleUpdateVisitStatus(c.customerId, draft.status, draft.text.trim(), null)
                                    setReasonDraft(null)
                                  }}
                                  className="min-h-11 rounded bg-primary-600 px-3 text-sm text-white disabled:opacity-50 md:min-h-0 md:py-1"
                                >
                                  Save
                                </button>
                                <button type="button" onClick={() => setReasonDraft(null)} className="min-h-11 rounded border border-neutral-300 px-3 text-sm md:min-h-0 md:py-1">Cancel</button>
                              </div>
                            </div>
                          )}
                          {stopLocationEnabled && (
                            <button
                              type="button"
                              onClick={() => openMarkReached(c, 'reached')}
                              className="text-micro text-success-fg underline"
                            >
                              Mark reached + pin
                            </button>
                          )}
                          {isUpdating && <span className="text-xs text-neutral-500">Updating...</span>}
                        </div>
                      </td>
                      <td className="py-2 px-2 print:py-1 print:px-1 text-center hidden print:table-cell">
                        <div className={`w-6 h-6 border-2 rounded inline-block ${currentStatus === 'PaymentCollected' ? 'bg-emerald-200 border-emerald-400' : currentStatus === 'Visited' ? 'bg-primary-200 border-primary-400' : currentStatus === 'NotHome' ? 'bg-warning-bg border-warning-border' : 'border-neutral-400'}`} title={statusLabels[currentStatus] || currentStatus}></div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-neutral-400 bg-neutral-100 print:bg-neutral-200 font-semibold">
                  <td colSpan="5" className="py-2 px-2 print:py-1 print:px-1 text-right">Total Outstanding:</td>
                  <td colSpan="2" className="py-2 px-2 print:py-1 print:px-1 text-right"><span className={moneyTone('due', collectionSheet.totalOutstanding)}>{formatCurrency(collectionSheet.totalOutstanding)}</span></td>
                </tr>
                <tr className="border-t border-neutral-300 bg-neutral-50 print:bg-neutral-100">
                  <td colSpan="7" className="py-2 px-2 print:py-1 print:px-1 text-xs text-neutral-600 print:text-xs">
                    <div className="flex flex-wrap gap-4 print:gap-2">
                      <span><span className="inline-block w-3 h-3 rounded-full bg-neutral-200 border border-neutral-400 mr-1"></span> Not Visited</span>
                      <span><span className="inline-block w-3 h-3 rounded-full bg-primary-200 border border-primary-400 mr-1"></span> Visited</span>
                      <span><span className="inline-block w-3 h-3 rounded-full bg-warning-bg border border-warning-border mr-1"></span> Not Home</span>
                      <span><span className="inline-block w-3 h-3 rounded-full bg-emerald-200 border border-emerald-400 mr-1"></span> Payment Collected</span>
                      <span><span className="inline-block w-3 h-3 rounded-full bg-slate-50 border border-slate-200 mr-1"></span> Rescheduled</span>
                    </div>
                  </td>
                </tr>
              </tfoot>
            </table>
            <div className="flex justify-between pt-4 print:hidden">
              <button type="button" onClick={closeCollectionSheet} className="px-4 py-2 border border-neutral-300 rounded-lg">
                Close
              </button>
              <button type="button" onClick={printCollectionSheet} className="inline-flex items-center gap-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700">
                <Printer className="h-4 w-4" />
                Print
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Pin picker for mark reached / update saved location */}
      {pinModal.open && (
        <Modal
          isOpen={true}
          title={pinModal.mode === 'update_saved' ? `Update saved location — ${pinModal.customerName}` : `Mark reached — ${pinModal.customerName}`}
          onClose={() => !pinModal.saving && setPinModal((p) => ({ ...p, open: false }))}
        >
          <div className="space-y-3">
            <StopLocationMap
              pickMode
              selected={pinModal.selected}
              onPick={(coords) => setPinModal((p) => ({ ...p, selected: coords }))}
              height={280}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="px-3 py-1.5 border rounded-lg text-sm"
                onClick={async () => {
                  const gps = await captureDeviceGps()
                  if (gps) setPinModal((p) => ({ ...p, selected: gps }))
                  else toast.error('Could not read GPS')
                }}
              >
                Use device GPS
              </button>
              {pinModal.selected && (
                <span className="text-xs text-neutral-600 self-center">
                  {pinModal.selected.lat.toFixed(6)}, {pinModal.selected.lng.toFixed(6)}
                </span>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={pinModal.saving}
                onClick={() => setPinModal((p) => ({ ...p, open: false }))}
                className="px-4 py-2 border rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pinModal.saving}
                onClick={confirmPinAction}
                className="px-4 py-2 bg-success text-white rounded-lg disabled:opacity-50"
              >
                {pinModal.saving ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Edit Route modal */}
      {showEditRouteModal && (
        <Modal
          isOpen={true}
          title="Edit route"
          onClose={() => !savingRouteEdit && setShowEditRouteModal(false)}
        >
          <form onSubmit={handleUpdateRoute} className="space-y-4">
            <Input
              label="Route name"
              value={editRouteForm.name}
              onChange={(e) => setEditRouteForm(prev => ({ ...prev, name: e.target.value }))}
              required
              placeholder="e.g. North Route"
            />
            <div className="space-y-1">
              <label className="block text-sm font-medium text-neutral-700">Branch</label>
              <select aria-label="branch"
                value={editRouteForm.branchId}
                onChange={(e) => setEditRouteForm(prev => ({ ...prev, branchId: e.target.value }))}
                required
                className="block w-full px-3 py-2 bg-white border border-neutral-300 rounded-lg shadow-sm focus:ring-primary-500 focus:border-primary-500 sm:text-sm"
              >
                <option value="">Select branch</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowEditRouteModal(false)} className="px-4 py-2 border border-neutral-300 rounded-lg text-sm text-neutral-700 hover:bg-neutral-50">
                Cancel
              </button>
              <button type="submit" disabled={savingRouteEdit} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">
                {savingRouteEdit ? 'Saving...' : 'Update route'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmDangerModal
        isOpen={dangerModal.isOpen}
        title={dangerModal.title}
        message={dangerModal.message}
        confirmLabel={dangerModal.confirmLabel}
        onConfirm={dangerModal.onConfirm}
        onClose={() => setDangerModal(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  )
}

export default RouteDetailPage

