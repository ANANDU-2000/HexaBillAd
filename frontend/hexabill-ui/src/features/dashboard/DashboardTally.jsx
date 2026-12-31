import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { buildCustomerLedgerHref } from '../../utils/customerLedgerUrl'
import {
    ShoppingCart, Truck, FileText, Wallet, BarChart3,
    ChevronRight, RefreshCw, CheckCircle, X,
    Banknote, DollarSign, TrendingUp, AlertTriangle, Package, Database, BookOpen, Info
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { formatCurrencyLegacy as formatCurrency } from '../../utils/currency'
import { reportsAPI } from '../../services/index'
import { canAccessPage, canManagePayments, isAdminOrOwner, isOwner } from '../../utils/roles'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { mobilePageShellClass } from '../../components/tallyFormClasses'
import Button from '../../components/ui/Button'
import DailyCloseStatusCard from './DailyCloseStatusCard'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import { useRequestControl } from '../../hooks/useRequestControl'
import { localDateString } from '../../utils/dateFormat'
import { scheduler } from '../../services/scheduler'

const GET_STARTED_DISMISSED_KEY = 'hexabill_get_started_dismissed'

const formatDisplayDate = (value) => {
    if (!value) return ''
    const iso = String(value).slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(value)
    const [y, m, d] = iso.split('-')
    return `${d}/${m}/${y}`
}

const num = (value) => {
    const n = parseFloat(value)
    return Number.isFinite(n) ? n : 0
}

import SalesAnalyticsCard from './SalesAnalyticsCard'
import Money from '../../components/ui/Money'

// Clarity: white cards with a soft shadow; a quiet grey icon and label, the figure carries the weight.
const surfaceClass = 'rounded-2xl bg-white shadow-card text-neutral-900'
const focusClass = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2'

// Each figure keeps one soft tint so it is easy to find at a glance (Dec 26, owner: colour carries meaning).
const TINTS = [['sales', '#34C759'], ['expense', '#FF2D55'], ['profit', '#5856D6'], ['purchase', '#30B0C7'], ['pending', '#FF9500'], ['received', '#007AFF']]
const softTint = (color) => ({ '--c': color })
// Apple icon tile: white glyph on the area colour (class hb-navtile in index.css).
const tileClass = 'hb-navtile !h-10 !w-10 !rounded-[11px]'

// Activity-style rings: each ring is a real share of today's figures (no invented targets).
const Ring = ({ r, pct, color, track }) => {
    const c = 2 * Math.PI * r
    const p = Math.max(0, Math.min(1, pct || 0))
    return (
        <>
            <circle cx="60" cy="60" r={r} fill="none" stroke={track} strokeWidth="11.5" />
            <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="11" strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 60 60)" style={{ transition: 'stroke-dasharray 600ms ease' }} />
        </>
    )
}
const TodayRings = ({ rings }) => (
    <svg viewBox="0 0 120 120" className="h-24 w-24 shrink-0 sm:h-36 sm:w-36 lg:row-span-2 lg:h-48 lg:w-48" role="img" aria-label={rings.map((x) => `${x.label} ${Math.round((x.pct || 0) * 100)}%`).join(', ')}>
        {rings.map((x, i) => <Ring key={x.label} r={52 - i * 13} pct={x.pct} color={x.color} track={`${x.color}2E`} />)}
    </svg>
)
const tintFor = (label) => (TINTS.find(([k]) => String(label || '').toLowerCase().includes(k)) || [null, '#8E8E93'])[1]

// On phones the helper line is hidden to keep the cards short (it returns from sm up).
const MetricCard = ({
    label,
    value,
    helper,
    icon: Icon,
    valueClass = '',
    onClick,
    loading,
    emphasis = false,
    className = '',
    accent = '',
    tooltip = null,
}) => {
    const accentClass = '' // no colored side bars; the value colour carries the meaning

    const body = (
        <>
            <div className="flex items-center gap-1.5 min-w-0">
                {Icon && <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2.2} style={{ color: tintFor(label) }} aria-hidden />}
                <p className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight sm:text-[15px]" style={{ color: tintFor(label) }}>{label}</p>
                {tooltip && (
                    <span className="cursor-help text-neutral-400 hover:text-neutral-600 shrink-0" title={tooltip} aria-label={tooltip}>
                        <Info className="h-3.5 w-3.5" aria-hidden />
                    </span>
                )}
                {onClick && <ChevronRight className="hidden h-4 w-4 shrink-0 text-neutral-300 sm:block" strokeWidth={2.4} aria-hidden />}
            </div>
            {loading ? (
                <div className="mt-3 h-8 w-full max-w-40 animate-pulse rounded-lg bg-neutral-100" aria-hidden />
            ) : (
                <p className={`mt-2.5 font-bold leading-tight tracking-[-0.025em] tabular-nums ${emphasis ? 'text-[24px] sm:text-[30px]' : 'text-[22px] sm:text-[26px] xl:text-[30px]'} ${valueClass || 'text-neutral-900'}`}><Money value={value} /></p>
            )}
            {helper ? <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-neutral-500 sm:truncate sm:text-[13px]" title={helper}>{helper}</p> : null}
        </>
    )
    if (!onClick) {
        return <div className={`${surfaceClass} ${accentClass} min-w-0 p-3 sm:p-5 ${className}`}>{body}</div>
    }
    return (
        <button
            type="button"
            onClick={onClick}
            className={`${surfaceClass} ${accentClass} flex min-w-0 flex-col justify-start p-3 text-left transition-[transform,box-shadow] duration-150 active:scale-[0.99] motion-reduce:transition-none sm:p-5 ${focusClass} ${className}`}
        >
            {body}
        </button>
    )
}

const AttentionRow = ({ label, count, unit, amount, action, tone = 'warning', onClick }) => {
    const accent = tone === 'danger' ? 'var(--error)' : tone === 'info' ? 'var(--info)' : 'var(--warning)'
    const labelClass = tone === 'danger' ? 'text-[var(--error)]' : tone === 'info' ? 'text-[var(--text-primary)]' : 'text-[var(--warning)]'
    const className = `flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-left shadow-card lg:items-start lg:py-4 ${onClick ? `transition-shadow duration-150 hover:shadow-md motion-reduce:transition-none ${focusClass}` : ''}`
    // Phones: one line per row (label, count and unit, amount, chevron). From lg up: the stacked card with a big count.
    const inner = (
        <>
            <span className="min-w-0 flex-1">
                <span className={`block text-sm font-semibold ${labelClass}`}>{label}</span>
                <span className="block text-xs text-[var(--text-secondary)] lg:hidden">
                    {[count != null ? count : null, unit].filter((part) => part != null && part !== '').join(' ')}
                </span>
                {count != null ? (
                    <span className="mt-1 hidden text-[28px] font-semibold leading-none tabular-nums text-[var(--text-primary)] lg:block">{count}</span>
                ) : null}
                {unit ? <span className="mt-1 hidden text-xs text-[var(--text-secondary)] lg:block">{unit}</span> : null}
                {amount ? <span className="mt-1 hidden text-sm font-semibold tabular-nums text-[var(--text-primary)] lg:block">{amount}</span> : null}
                {action ? (
                    <span className="mt-2 hidden items-center gap-0.5 text-xs font-medium text-primary-700 lg:inline-flex">
                        {action}
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                    </span>
                ) : null}
            </span>
            {amount ? <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--text-primary)] lg:hidden">{amount}</span> : null}
            {onClick ? <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-tertiary)] lg:hidden" aria-hidden /> : null}
        </>
    )
    if (!onClick) {
        return <div className={className} style={{ boxShadow: `inset 3px 0 0 ${accent}, var(--shadow-card)` }}>{inner}</div>
    }
    return (
        <button type="button" onClick={onClick} className={className} style={{ boxShadow: `inset 3px 0 0 ${accent}, var(--shadow-card)` }}>
            {inner}
        </button>
    )
}

const DashboardTally = () => {
    const { user } = useAuth()
    const { branches } = useBranchesRoutes()
    const navigate = useNavigate()
    const location = useLocation()
    const [searchParams, setSearchParams] = useSearchParams()
    const [refreshing, setRefreshing] = useState(true)
    const [refreshTick, setRefreshTick] = useState(0)
    const [hasFigures, setHasFigures] = useState(false)
    const [summaryError, setSummaryError] = useState(false)
    const periodKey = user?.id ? `hb_dash_period_${user.id}` : null
    const allowedPeriod = ['today', 'week', 'last30', 'month', 'lastMonth', 'allTime', 'custom']
    const urlPeriod = searchParams.get('period')
    const readStoredPeriod = () => {
        if (!periodKey || typeof sessionStorage === 'undefined') return null
        try {
            const stored = JSON.parse(sessionStorage.getItem(periodKey) || 'null')
            if (!stored || !allowedPeriod.includes(stored.period)) return null
            return stored
        } catch {
            return null
        }
    }
    const storedPeriod = allowedPeriod.includes(urlPeriod) ? null : readStoredPeriod()
    const dateRange = allowedPeriod.includes(urlPeriod) ? urlPeriod : (storedPeriod?.period || 'today')
    const customFromDate = dateRange === 'custom' ? (searchParams.get('from') || storedPeriod?.from || '') : ''
    const customToDate = dateRange === 'custom' ? (searchParams.get('to') || storedPeriod?.to || '') : ''
    const [selectedBranchId, setSelectedBranchId] = useState(null)
    const availableBranches = branches || []
    const [setupStatus, setSetupStatus] = useState(null)
    const [getStartedDismissed, setGetStartedDismissed] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem(GET_STARTED_DISMISSED_KEY) === 'true')
    const [stats, setStats] = useState({
        salesToday: 0,
        returnsToday: 0,
        netSalesToday: 0,
        damageLossToday: 0,
        returnsCountToday: 0,
        expensesToday: 0,
        profitToday: 0,
        pendingBills: 0,
        pendingBillsAmount: 0,
        purchasesToday: 0,
        lowStockCount: 0,
        cashCollectionsTotal: 0,
        creditInvoicedTotal: 0,
        overdueCustomersCount: 0,
        overdueAmountTotal: 0,
        netVatPayablePeriod: 0
    })
    const [showAllAttention, setShowAllAttention] = useState(false)
    const [branchBreakdown, setBranchBreakdown] = useState([])
    const [dailySalesTrend, setDailySalesTrend] = useState([])
    const [topCustomers, setTopCustomers] = useState([])
    const [topProducts, setTopProducts] = useState([])

    const lastFetchTimeRef = useRef(0)
    const isFetchingRef = useRef(false)
    const fetchTimeoutRef = useRef(null)
    const DASHBOARD_THROTTLE_MS = 60000

    const canShow = (itemId) => {
        if (isOwner(user)) return true
        if (!user?.dashboardPermissions || user.dashboardPermissions.trim() === '') return true
        return user.dashboardPermissions.split(',').map(p => p.trim()).includes(itemId)
    }

    const getDateRange = () => {
        const today = new Date()
        const todayStr = localDateString(today)
        switch (dateRange) {
            case 'today': return { from: todayStr, to: todayStr }
            case 'week': {
                const weekStart = new Date(today)
                // Use rolling 7 days so "Week" always covers the active 7-day business cycle regardless of day of week
                weekStart.setDate(today.getDate() - 6)
                return { from: localDateString(weekStart), to: todayStr }
            }
            case 'last30': {
                const thirtyDaysAgo = new Date(today)
                thirtyDaysAgo.setDate(today.getDate() - 29)
                return { from: localDateString(thirtyDaysAgo), to: todayStr }
            }
            case 'month': {
                const monthStart = new Date(today.getFullYear(), today.getMonth(), 1)
                return { from: localDateString(monthStart), to: todayStr }
            }
            case 'lastMonth': {
                const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1)
                const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0)
                return { from: localDateString(lastMonthStart), to: localDateString(lastMonthEnd) }
            }
            case 'allTime': {
                return { from: '2024-01-01', to: todayStr }
            }
            case 'custom': {
                if (customFromDate && customToDate) return { from: customFromDate, to: customToDate }
                const weekAgo = new Date(today)
                weekAgo.setDate(today.getDate() - 6)
                return { from: localDateString(weekAgo), to: todayStr }
            }
            default: return { from: todayStr, to: todayStr }
        }
    }

    // The dashboard summary is a heavy tenant-wide read; give it the same 60 s cap as the API call.
  const summaryRequest = useRequestControl({ slowMs: 5000, timeoutMs: 60000 })
    const fetchStats = async (skipCache = false) => {
        // P-01: a newer fetch aborts this one; only the latest response is applied.
        const ticket = summaryRequest.start()
        try {
            setRefreshing(true)
            const { from, to } = getDateRange()
            if (!from || !to) return

            const params = { fromDate: from, toDate: to }
            if (selectedBranchId && !isAdminOrOwner(user)) params.branchId = selectedBranchId
            if (skipCache) params.refresh = true

            const response = await reportsAPI.getSummaryReport(params, { signal: ticket.signal })
            if (!ticket.isCurrent()) return

            if (response?.success && response?.data) {
                const data = response.data
                const netRaw = data.netSalesToday ?? data.NetSalesToday
                setStats({
                    salesToday: num(data.salesToday ?? data.SalesToday),
                    returnsToday: num(data.returnsToday ?? data.ReturnsToday),
                    netSalesToday: netRaw == null ? 0 : num(netRaw),
                    damageLossToday: num(data.damageLossToday ?? data.DamageLossToday),
                    returnsCountToday: parseInt(data.returnsCountToday ?? data.ReturnsCountToday, 10) || 0,
                    expensesToday: num(data.expensesToday ?? data.ExpensesToday),
                    profitToday: num(data.profitToday ?? data.ProfitToday),
                    estimatedCostLineCount: num(data.estimatedCostLineCount ?? data.EstimatedCostLineCount),
                    pendingBills: parseInt(data.pendingBills ?? data.PendingBills, 10) || 0,
                    pendingBillsAmount: num(data.pendingBillsAmount ?? data.PendingBillsAmount),
                    purchasesToday: num(data.purchasesToday ?? data.PurchasesToday),
                    lowStockCount: Array.isArray(data.lowStockProducts || data.LowStockProducts) ? (data.lowStockProducts || data.LowStockProducts).length : 0,
                    cashCollectionsTotal: num(data.cashCollectionsTotal ?? data.CashCollectionsTotal),
                    creditInvoicedTotal: num(data.creditInvoicedTotal ?? data.CreditInvoicedTotal),
                    overdueCustomersCount: parseInt(data.overdueCustomersCount ?? data.OverdueCustomersCount, 10) || 0,
                    overdueAmountTotal: num(data.overdueAmountTotal ?? data.OverdueAmountTotal),
                    netVatPayablePeriod: num(data.netVatPayablePeriod ?? data.NetVatPayablePeriod)
                })
                setBranchBreakdown(Array.isArray(data.branchBreakdown) ? data.branchBreakdown : [])
                setDailySalesTrend(Array.isArray(data.dailySalesTrend) ? data.dailySalesTrend : [])
                setTopCustomers(Array.isArray(data.topCustomersToday) ? data.topCustomersToday : [])
                setTopProducts(Array.isArray(data.topProductsToday) ? data.topProductsToday : [])
                setHasFigures(true)
                setSummaryError(false)
            } else {
                setHasFigures(false)
                setBranchBreakdown([])
                setSummaryError(true)
            }
        } catch (error) {
            if (ticket.classify(error) === 'superseded') return
            console.error('Failed to fetch dashboard stats')
            setHasFigures(false)
            setBranchBreakdown([])
            setSummaryError(true)
        } finally {
            if (ticket.isCurrent()) setRefreshing(false)
            ticket.finish()
        }
    }

    const handleRefresh = async () => {
        if (isFetchingRef.current) return
        lastFetchTimeRef.current = 0
        isFetchingRef.current = true
        setRefreshTick((t) => t + 1)
        try {
            await fetchStats(true)
        } finally {
            isFetchingRef.current = false
        }
    }

    useEffect(() => {
        lastFetchTimeRef.current = 0
        const runImmediate = async () => {
            if (isFetchingRef.current) {
                if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current)
                fetchTimeoutRef.current = setTimeout(() => {
                    lastFetchTimeRef.current = 0
                    if (!isFetchingRef.current) {
                        isFetchingRef.current = true
                        fetchStats(true).finally(() => { isFetchingRef.current = false })
                    }
                }, 120)
                return
            }
            isFetchingRef.current = true
            lastFetchTimeRef.current = Date.now()
            try {
                await fetchStats(true)
            } finally {
                isFetchingRef.current = false
            }
        }
        runImmediate()

        const fetchStatsThrottled = async () => {
            const now = Date.now()
            const timeSinceLastFetch = now - lastFetchTimeRef.current
            if (isFetchingRef.current) return
            if (timeSinceLastFetch < DASHBOARD_THROTTLE_MS) {
                if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current)
                fetchTimeoutRef.current = setTimeout(fetchStatsThrottled, DASHBOARD_THROTTLE_MS - timeSinceLastFetch)
                return
            }
            isFetchingRef.current = true
            lastFetchTimeRef.current = now
            try {
                await fetchStats()
            } finally {
                isFetchingRef.current = false
            }
        }
        // P-02: one scheduler (pauses when hidden/offline/modal/typing, jitter, backoff).
        const unregisterPoll = scheduler.register('dashboard-summary', () => {
            if (!isFetchingRef.current) return fetchStatsThrottled()
        }, { intervalMs: 120000 })
        let debounceTimer = null
        const handleDataUpdate = () => {
            if (debounceTimer) clearTimeout(debounceTimer)
            debounceTimer = setTimeout(async () => {
                if (isFetchingRef.current) return
                try {
                    const { clearCache } = await import('../../services/api')
                    clearCache('/reports/summary')
                } catch (_) { /* ignore */ }
                lastFetchTimeRef.current = 0
                isFetchingRef.current = true
                try {
                    await fetchStats(true)
                } finally {
                    isFetchingRef.current = false
                }
            }, 400)
        }
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && !isFetchingRef.current) fetchStatsThrottled()
        }
        window.addEventListener('dataUpdated', handleDataUpdate)
        window.addEventListener('paymentCreated', handleDataUpdate)
        window.addEventListener('customerCreated', handleDataUpdate)
        document.addEventListener('visibilitychange', handleVisibilityChange)
        return () => {
            unregisterPoll()
            if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current)
            if (debounceTimer) clearTimeout(debounceTimer)
            window.removeEventListener('dataUpdated', handleDataUpdate)
            window.removeEventListener('paymentCreated', handleDataUpdate)
            window.removeEventListener('customerCreated', handleDataUpdate)
            document.removeEventListener('visibilitychange', handleVisibilityChange)
        }
    }, [user, dateRange, customFromDate, customToDate, selectedBranchId])

    useEffect(() => {
        if (!user || isAdminOrOwner(user)) return
        if (availableBranches.length === 1) {
            setSelectedBranchId(availableBranches[0].id)
        } else if (availableBranches.length > 1 && !selectedBranchId) {
            setSelectedBranchId(availableBranches[0].id)
        }
    }, [user, availableBranches])

    useEffect(() => {
        if (!user || !isAdminOrOwner(user)) return
        reportsAPI.getSetupStatus()
            .then((res) => {
                if (res?.success && res?.data) setSetupStatus(res.data)
            })
            .catch(() => undefined)
    }, [user])

    const setupComplete = setupStatus && setupStatus.hasBranch && setupStatus.hasRoute && setupStatus.hasStaff &&
        setupStatus.productCount > 0 && setupStatus.customerCount > 0 && setupStatus.hasInvoice
    const showGetStarted = isAdminOrOwner(user) && setupStatus && !setupStatus.hasInvoice && !getStartedDismissed && !setupComplete

    const handleDismissGetStarted = () => {
        setGetStartedDismissed(true)
        try { localStorage.setItem(GET_STARTED_DISMISSED_KEY, 'true') } catch { /* storage unavailable */ }
    }

    const applyPeriod = (period, from = '', to = '') => {
        const next = new URLSearchParams(searchParams)
        if (!period || period === 'today') {
            next.delete('period')
            next.delete('from')
            next.delete('to')
        } else {
            next.set('period', period)
            if (period === 'custom') {
                if (from) next.set('from', from)
                else next.delete('from')
                if (to) next.set('to', to)
                else next.delete('to')
            } else {
                next.delete('from')
                next.delete('to')
            }
        }
        if (periodKey) {
            try {
                sessionStorage.setItem(periodKey, JSON.stringify({
                    period: period || 'today',
                    from: period === 'custom' ? from : '',
                    to: period === 'custom' ? to : ''
                }))
            } catch { /* storage unavailable */ }
        }
        setSearchParams(next, { replace: true })
    }

    useLayoutEffect(() => {
        if (!periodKey || searchParams.get('period')) return
        const stored = readStoredPeriod()
        if (!stored || stored.period === 'today') return
        applyPeriod(stored.period, stored.from || '', stored.to || '')
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [periodKey])

    const selectCustom = () => {
        if (dateRange === 'custom') return
        const today = new Date()
        const weekAgo = new Date(today)
        weekAgo.setDate(today.getDate() - 6)
        applyPeriod('custom', localDateString(weekAgo), localDateString(today))
    }

    const periodChip = (active) =>
        `min-h-[40px] rounded-[8px] px-3 text-[15px] font-medium text-neutral-900 transition-colors sm:min-h-[36px] sm:px-3.5 duration-150 motion-reduce:transition-none ${focusClass} ${
            active ? 'hb-seg-on font-semibold' : 'hover:bg-white/60'
        }`

    const showProfit = isAdminOrOwner(user) && canShow('profitToday')
    const showExpenses = (isAdminOrOwner(user) || selectedBranchId) && canShow('expensesToday')
    const canOpenReports = canAccessPage(user, 'reports')
    const canOpenPos = canAccessPage(user, 'pos')
    const canReceivePayment = canManagePayments(user)
    const canOpenProducts = canAccessPage(user, 'products')
    const canOpenPurchases = canAccessPage(user, 'purchases')
    const canOpenSalesLedger = canAccessPage(user, 'invoices')
    const canOpenExpenses = canAccessPage(user, 'expenses')
    const canOpenCustomerLedger = canAccessPage(user, 'customers') || canAccessPage(user, 'invoices')
    const canBackup = isAdminOrOwner(user)
    const showSkeleton = !hasFigures && refreshing
    const trendSales = dailySalesTrend.reduce((sum, point) => sum + num(point.sales), 0)
    const trendHasSales = trendSales > 0
    const periodName = dateRange === 'today' ? 'Today' : dateRange === 'week' ? 'This week (7 days)' : dateRange === 'last30' ? 'Last 30 days' : dateRange === 'month' ? 'This month' : dateRange === 'lastMonth' ? 'Last month' : dateRange === 'allTime' ? 'All time' : 'Period'
    const rangeLabel = dateRange === 'custom' && customFromDate && customToDate
        ? `${formatDisplayDate(customFromDate)} – ${formatDisplayDate(customToDate)}`
        : periodName

    useEffect(() => {
        const handleKeyDown = (e) => {
            const tag = e.target?.tagName?.toLowerCase()
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
                return
            }
            if (e.key === 'F3' && canOpenPos) {
                e.preventDefault()
                navigate('/pos')
            } else if (e.key === 'F4' && canOpenPurchases) {
                e.preventDefault()
                navigate('/purchases?action=create')
            } else if ((e.key === 'F6' || e.key === 'F10') && canOpenCustomerLedger) {
                e.preventDefault()
                navigate('/ledger')
            } else if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
                e.preventDefault()
                if (canBackup) navigate('/backup')
                else if (canReceivePayment) navigate('/payments')
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [canOpenPos, canOpenPurchases, canOpenCustomerLedger, canBackup, canReceivePayment, navigate])

    const attention = []
    if (canShow('overdueAccounts') !== false && (stats.overdueCustomersCount > 0 || stats.overdueAmountTotal > 0)) {
        attention.push({
            key: 'overdue',
            label: 'Overdue',
            count: stats.overdueCustomersCount,
            unit: 'customers',
            amount: formatCurrency(stats.overdueAmountTotal),
            action: canOpenReports ? 'View outstanding' : undefined,
            tone: 'danger',
            onClick: canOpenReports ? () => navigate('/reports?tab=outstanding') : undefined
        })
    }
    if (canShow('pendingAmount') !== false && (stats.pendingBills > 0 || stats.pendingBillsAmount > 0)) {
        attention.push({
            key: 'unpaid',
            label: 'Unpaid bills',
            count: stats.pendingBills,
            unit: stats.pendingBills === 1 ? 'bill' : 'bills',
            amount: formatCurrency(stats.pendingBillsAmount),
            action: canOpenReports ? 'Review unpaid' : undefined,
            tone: 'warning',
            onClick: canOpenReports ? () => navigate('/reports?tab=outstanding') : undefined
        })
    }
    if (canShow('lowStockAlert') && stats.lowStockCount > 0) {
        attention.push({
            key: 'stock',
            label: 'Low stock',
            count: stats.lowStockCount,
            unit: stats.lowStockCount === 1 ? 'item' : 'items',
            action: canOpenProducts ? 'View products' : undefined,
            tone: 'warning',
            onClick: canOpenProducts ? () => navigate('/products?tab=lowStock') : undefined
        })
    }
    if (canShow('damageLossToday') !== false && stats.damageLossToday > 0) {
        attention.push({
            key: 'damage',
            label: 'Damage',
            count: formatCurrency(stats.damageLossToday),
            unit: 'lost this period',
            tone: 'danger'
        })
    }

    const profitClass = stats.profitToday > 0 ? 'text-[var(--success)]' : stats.profitToday < 0 ? 'text-[var(--error)]' : ''
    const profitHelper = [
        canShow('purchasesToday') !== false ? `Purchases ${formatCurrency(stats.purchasesToday)}` : null,
        showExpenses ? `Expenses ${formatCurrency(stats.expensesToday)}` : null
    ].filter(Boolean).join(' · ')

    const profitCard = (
        <MetricCard
            label="Profit"
            value={stats.profitToday}
            helper={profitHelper || undefined}
            icon={TrendingUp}
            valueClass={profitClass}
            loading={showSkeleton}
            className="h-full"
        />
    )
    // Neutral, not a warning: it explains how the profit figure is built, it is not something to act on.
    const profitNote = hasFigures && showProfit && stats.estimatedCostLineCount > 0
        ? `Includes ${stats.estimatedCostLineCount} ${stats.estimatedCostLineCount === 1 ? 'line' : 'lines'} using current product cost.`
        : null

    const setupSteps = [
        { done: setupStatus?.hasBranch, label: 'Add branch', path: '/branches' },
        { done: setupStatus?.hasRoute, label: 'Add route', path: '/routes' },
        { done: setupStatus?.hasStaff, label: 'Add staff', path: '/users' },
        { done: setupStatus?.productCount > 0, label: 'Add products', path: '/products' },
        { done: setupStatus?.hasPurchase, label: 'Add purchase', path: '/purchases' },
        { done: setupStatus?.customerCount > 0, label: 'Add customers', path: '/customers' },
        { done: setupStatus?.hasInvoice, label: 'Create first invoice', path: '/pos' }
    ]

    return (
        <div className={`${mobilePageShellClass} max-w-[1600px] space-y-4 lg:space-y-5`}>
            <div className="hidden md:block">
                <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-neutral-600">
                    {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
                </p>
                <h1 data-keep-size className="mt-0.5 text-[30px] font-bold leading-[36px] tracking-tight text-neutral-900 xl:text-[34px] xl:leading-[41px]">Dashboard</h1>
            </div>
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <h1 className="sr-only md:hidden">Dashboard</h1>
                <div className="flex min-w-0 items-center gap-2">
                    <div className="hb-seg min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-none">
                        <button type="button" onClick={() => applyPeriod('today')} className={`${periodChip(dateRange === 'today')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'today'}>Today</button>
                        <button type="button" onClick={() => applyPeriod('week')} className={`${periodChip(dateRange === 'week')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'week'}>Week</button>
                        <button type="button" onClick={() => applyPeriod('last30')} className={`${periodChip(dateRange === 'last30')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'last30'}>30 Days</button>
                        <button type="button" onClick={() => applyPeriod('month')} className={`${periodChip(dateRange === 'month')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'month'}>Month</button>
                        <button type="button" onClick={() => applyPeriod('lastMonth')} className={`${periodChip(dateRange === 'lastMonth')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'lastMonth'}>Last Month</button>
                        <button type="button" onClick={() => applyPeriod('allTime')} className={`${periodChip(dateRange === 'allTime')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'allTime'}>All Time</button>
                        <button type="button" onClick={selectCustom} className={`${periodChip(dateRange === 'custom')} shrink-0 whitespace-nowrap`} aria-pressed={dateRange === 'custom'}>Custom</button>
                    </div>
                    {!isAdminOrOwner(user) && availableBranches.length > 1 && (
                        <select
                            value={selectedBranchId || ''}
                            onChange={(e) => setSelectedBranchId(e.target.value ? parseInt(e.target.value, 10) : null)}
                            className={`order-last min-h-[44px] basis-full rounded-[10px] border border-neutral-300 bg-white px-3 text-sm text-[var(--text-primary)] sm:order-none sm:basis-auto ${focusClass}`}
                            aria-label="Branch"
                        >
                            <option value="">All branches</option>
                            {availableBranches.map((branch) => (
                                <option key={branch.id} value={branch.id}>{branch.name}</option>
                            ))}
                        </select>
                    )}
                    <Button
                        variant="secondary"
                        className="!h-11 !w-11 !min-h-[44px] !min-w-[44px] shrink-0 !bg-white !p-0 shadow-card"
                        onClick={handleRefresh}
                        disabled={refreshing}
                        aria-label="Refresh"
                    >
                        <RefreshCw className={`h-4 w-4 ${refreshing ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
                    </Button>
                </div>
            </div>
            {dateRange === 'custom' && (
                <div className="flex items-center gap-2">
                    <input
                        type="date"
                        value={customFromDate}
                        onChange={(e) => applyPeriod('custom', e.target.value, customToDate)}
                        aria-label="From"
                        className={`min-h-[44px] min-w-0 flex-1 rounded-[10px] border border-neutral-300 bg-white px-2.5 text-base text-[var(--text-primary)] md:max-w-[11rem] md:flex-none md:text-sm ${focusClass}`}
                    />
                    <span className="text-sm text-[var(--text-tertiary)]" aria-hidden>–</span>
                    <input
                        type="date"
                        value={customToDate}
                        onChange={(e) => applyPeriod('custom', customFromDate, e.target.value)}
                        aria-label="To"
                        className={`min-h-[44px] min-w-0 flex-1 rounded-[10px] border border-neutral-300 bg-white px-2.5 text-base text-[var(--text-primary)] md:max-w-[11rem] md:flex-none md:text-sm ${focusClass}`}
                    />
                </div>
            )}

            <LoadStatusNotice phase={summaryRequest.phase} onCancel={summaryRequest.cancel} onRetry={handleRefresh} />

            {summaryError && (
                <div className={`${surfaceClass} flex flex-wrap items-center justify-between gap-3 p-4`} role="alert">
                    <p className="text-sm text-[var(--text-primary)]">Unable to load this period.</p>
                    <Button variant="secondary" onClick={handleRefresh} disabled={refreshing}>Retry</Button>
                </div>
            )}

            {/* Apple style hero (Dec 26, owner picked): rings for today's real shares, the sales figure, then what needs you. */}
            {hasFigures && (() => {
                const sold = Number(stats.netSalesToday || stats.salesToday || 0)
                const collectedPct = sold > 0 ? Number(stats.cashCollectionsTotal || 0) / sold : 0
                const marginPct = showProfit && sold > 0 ? Number(stats.profitToday || 0) / sold : null
                const rings = [
                    { label: 'Sales', pct: sold > 0 ? 1 : 0, color: '#34C759' },
                    { label: 'Collected', pct: collectedPct, color: '#007AFF' },
                    ...(marginPct != null ? [{ label: 'Margin', pct: Math.max(0, marginPct), color: '#5856D6' }] : []),
                ]
                const pctText = (v) => `${Math.round(v * 100)}%`
                return (
                    <section aria-label="Today at a glance" className={`${surfaceClass} grid gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_minmax(260px,340px)] lg:items-center lg:gap-8`}>
                        <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 sm:gap-x-6 lg:gap-x-8">
                            {canShow('netSalesToday') && <TodayRings rings={rings} />}
                            <div className="min-w-0">
                                <p className="flex items-center gap-1.5 text-[15px] font-semibold text-[#248A3D]"><ShoppingCart className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />{dateRange === 'today' ? 'Sold today' : 'Sold this period'}</p>
                                <p className="mt-1 text-[28px] font-bold leading-none tracking-[-0.03em] text-neutral-900 sm:text-[44px]"><Money value={sold} /></p>
                            </div>
                                <dl className="col-span-2 grid grid-cols-3 gap-x-4 lg:col-span-1 lg:col-start-2 lg:flex lg:gap-x-8">
                                    <div><dt className="text-[13px] font-semibold text-[#007AFF]">Collected</dt><dd className="text-[20px] font-bold tabular-nums leading-tight sm:text-[24px]">{pctText(collectedPct)}</dd><dd className="text-[12px] text-neutral-500">of sales</dd></div>
                                    {marginPct != null && <div><dt className="text-[13px] font-semibold text-[#5856D6]">Margin</dt><dd className={`text-[20px] font-bold tabular-nums leading-tight sm:text-[24px] ${marginPct < 0 ? 'text-error-fg' : ''}`}>{pctText(marginPct)}</dd><dd className="text-[12px] text-neutral-500">profit on sales</dd></div>}
                                    {canShow('pendingAmount') !== false && <div><dt className="text-[13px] font-semibold text-[#C93400]">Unpaid</dt><dd className="text-[20px] font-bold tabular-nums leading-tight sm:text-[24px]">{stats.pendingBills}</dd><dd className="text-[12px] text-neutral-500">{stats.pendingBills === 1 ? 'bill' : 'bills'}</dd></div>}
                                </dl>
                        </div>
                        <div className="min-w-0 border-t border-black/[0.06] pt-3 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                            <p className="mb-1.5 text-[13px] font-semibold text-neutral-500">
                                {attention.length === 0 ? 'All clear' : `${attention.length} ${attention.length === 1 ? 'thing needs' : 'things need'} you`}
                            </p>
                            {attention.length === 0 ? (
                                <p className="flex items-center gap-2 py-1.5 text-[14px] text-neutral-600"><CheckCircle className="h-4 w-4 text-[#34C759]" aria-hidden />Nothing overdue, unpaid or low on stock.</p>
                            ) : (
                                <ul className="divide-y divide-black/[0.06] sm:grid sm:grid-cols-2 sm:gap-3 sm:divide-y-0 lg:block lg:divide-y lg:divide-black/[0.06] lg:gap-0">
                                    {attention.map((x) => {
                                        const color = x.tone === 'danger' ? '#FF3B30' : x.key === 'stock' ? '#FFCC00' : '#FF9500'
                                        const Inner = (
                                            <>
                                                <span className="hb-navtile !h-7 !w-7 !rounded-[8px]" style={{ '--c': color }} aria-hidden>
                                                    {x.key === 'stock' ? <Package className="h-4 w-4" strokeWidth={2.3} /> : <AlertTriangle className="h-4 w-4" strokeWidth={2.3} />}
                                                </span>
                                                <span className="min-w-0 flex-1">
                                                    <span className="block truncate text-[15px] font-medium text-neutral-900">{x.label}</span>
                                                    <span className="block truncate text-[13px] text-neutral-500">{[[x.count, x.unit].filter((v) => v != null && v !== '').join(' '), x.amount].filter(Boolean).join(' · ')}</span>
                                                </span>
                                                {x.onClick && <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300" strokeWidth={2.4} aria-hidden />}
                                            </>
                                        )
                                        return (
                                            <li key={x.key}>
                                                {x.onClick ? (
                                                    <button type="button" onClick={x.onClick} title={x.action} className={`flex w-full items-center gap-3 py-2 text-left ${focusClass}`}>{Inner}</button>
                                                ) : (
                                                    <div className="flex items-center gap-3 py-2">{Inner}</div>
                                                )}
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                        </div>
                    </section>
                )
            })()}

            {(hasFigures || showSkeleton) && <h2 className="px-1 pt-1 text-[22px] font-bold tracking-[-0.02em] text-neutral-900">{dateRange === 'today' ? 'Today' : 'This period'}</h2>}
            {(hasFigures || showSkeleton) && (
            <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 lg:gap-5" aria-label="KPI summary">
                {canShow('netSalesToday') && (
                    <MetricCard
                        label={dateRange === 'today' ? 'Sales Today' : 'Period Sales'}
                        value={stats.netSalesToday || stats.salesToday}
                        helper={`Gross ${formatCurrency(stats.salesToday)} · Returns ${formatCurrency(stats.returnsToday)} (${stats.returnsCountToday})`}
                        icon={ShoppingCart}
                        accent="success"
                        valueClass="text-neutral-900"
                        loading={showSkeleton}
                        onClick={canOpenSalesLedger ? () => navigate('/sales-ledger') : undefined}
                    />
                )}
                {showExpenses && (
                    <MetricCard
                        label={dateRange === 'today' ? 'Expenses Today' : 'Period Expenses'}
                        value={stats.expensesToday}
                        helper="Branch & company"
                        icon={Wallet}
                        accent="error"
                        valueClass="text-neutral-900"
                        loading={showSkeleton}
                        onClick={canOpenExpenses ? () => navigate('/expenses') : undefined}
                    />
                )}
                {showProfit && (
                    <MetricCard
                        label={dateRange === 'today' ? 'Profit Today' : 'Period Profit'}
                        value={stats.profitToday}
                        helper="View Breakdown"
                        icon={TrendingUp}
                        accent="primary"
                        className="cursor-pointer"
                        valueClass={stats.profitToday < 0 ? 'text-error-fg' : ''}
                        tooltip={profitNote}
                        loading={showSkeleton}
                        onClick={canOpenReports ? () => { const r = getDateRange(); navigate(`/profit-history?preset=${dateRange}&from=${r.from}&to=${r.to}`) } : undefined}
                    />
                )}
                {canShow('purchasesToday') !== false && (
                    <MetricCard
                        label={dateRange === 'today' ? 'Purchase Today' : 'Period Purchases'}
                        value={stats.purchasesToday}
                        helper="Supplier stock-in"
                        icon={Truck}
                        accent="warning"
                        valueClass="text-neutral-900"
                        loading={showSkeleton}
                        onClick={canOpenPurchases ? () => navigate('/purchases') : undefined}
                    />
                )}
                {canShow('pendingAmount') !== false && (
                    <MetricCard
                        label="Pending Amount"
                        value={stats.pendingBillsAmount}
                        helper={`${stats.pendingBills} ${stats.pendingBills === 1 ? 'bill' : 'bills'}${stats.overdueAmountTotal > 0 ? ` · Overdue ${formatCurrency(stats.overdueAmountTotal)}` : ''}`}
                        icon={DollarSign}
                        accent="amber"
                        valueClass="text-neutral-900"
                        loading={showSkeleton}
                        onClick={canOpenReports ? () => navigate('/reports?tab=outstanding') : undefined}
                    />
                )}
                {canShow('cashCollections') !== false && (
                    <MetricCard
                        label={dateRange === 'today' ? 'Received Today' : 'Period Received'}
                        value={stats.cashCollectionsTotal}
                        helper={stats.creditInvoicedTotal > 0 ? `Credit ${formatCurrency(stats.creditInvoicedTotal)}` : 'Cash & collections'}
                        icon={Banknote}
                        accent="emerald"
                        valueClass="text-neutral-900"
                        loading={showSkeleton}
                        onClick={canReceivePayment ? () => navigate('/payments') : undefined}
                    />
                )}
            </section>
            )}

            {/* Clarity: sales bar chart and bill status for the week, month or year (client asked for the missing sales chart). */}
            {(hasFigures || showSkeleton) && canShow('netSalesToday') && (
                <SalesAnalyticsCard
                    branchId={selectedBranchId && !isAdminOrOwner(user) ? selectedBranchId : null}
                    showProfit={showProfit}
                    refreshKey={refreshTick}
                />
            )}

            {/* Quick Actions — StarPlus 4-card action strip */}
            {canShow('quickActions') && (
            <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:gap-5" aria-label="Quick actions">
                {canOpenPos && (
                    <button
                        type="button"
                        onClick={() => navigate('/pos')}
                        className={`flex min-h-[64px] items-center justify-between gap-2 rounded-2xl bg-white p-3 text-left shadow-card transition-transform duration-150 active:scale-[0.99] sm:p-4 ${focusClass}`}
                        aria-keyshortcuts="F3"
                    >
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className={tileClass} style={softTint('#34C759')} aria-hidden>
                                <ShoppingCart className="h-5 w-5" strokeWidth={2.1} />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[15px] font-semibold leading-tight text-neutral-900 truncate">New Invoice</p>
                                <p className="mt-0.5 text-[13px] text-neutral-600">POS checkout</p>
                            </div>
                        </div>
                        <span className="hidden shrink-0 rounded-md bg-neutral-100 px-2 py-0.5 text-[13px] font-semibold text-neutral-600 sm:inline-block">F3</span>
                    </button>
                )}
                {canOpenPurchases && (
                    <button
                        type="button"
                        onClick={() => navigate('/purchases?action=create')}
                        className={`flex min-h-[64px] items-center justify-between gap-2 rounded-2xl bg-white p-3 text-left shadow-card transition-transform duration-150 active:scale-[0.99] sm:p-4 ${focusClass}`}
                        aria-keyshortcuts="F4"
                    >
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className={tileClass} style={softTint('#30B0C7')} aria-hidden>
                                <Truck className="h-5 w-5" strokeWidth={2.1} />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[15px] font-semibold leading-tight text-neutral-900 truncate">New Purchase</p>
                                <p className="mt-0.5 text-[13px] text-neutral-600">Supplier bill</p>
                            </div>
                        </div>
                        <span className="hidden shrink-0 rounded-md bg-neutral-100 px-2 py-0.5 text-[13px] font-semibold text-neutral-600 sm:inline-block">F4</span>
                    </button>
                )}
                {canOpenCustomerLedger && (
                    <button
                        type="button"
                        onClick={() => navigate('/ledger')}
                        className={`flex min-h-[64px] items-center justify-between gap-2 rounded-2xl bg-white p-3 text-left shadow-card transition-transform duration-150 active:scale-[0.99] sm:p-4 ${focusClass}`}
                        aria-keyshortcuts="F6"
                    >
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className={tileClass} style={softTint('#007AFF')} aria-hidden>
                                <BookOpen className="h-5 w-5" strokeWidth={2.1} />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[15px] font-semibold leading-tight text-neutral-900 truncate">Customer Ledger</p>
                                <p className="mt-0.5 text-[13px] text-neutral-600">Accounts & bills</p>
                            </div>
                        </div>
                        <span className="hidden shrink-0 rounded-md bg-neutral-100 px-2 py-0.5 text-[13px] font-semibold text-neutral-600 sm:inline-block">F6</span>
                    </button>
                )}
                {canBackup ? (
                    <button
                        type="button"
                        onClick={() => navigate('/backup')}
                        className={`flex min-h-[64px] items-center justify-between gap-2 rounded-2xl bg-white p-3 text-left shadow-card transition-transform duration-150 active:scale-[0.99] sm:p-4 ${focusClass}`}
                        aria-keyshortcuts="Ctrl+B"
                    >
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className={tileClass} style={softTint('#8E8E93')} aria-hidden>
                                <Database className="h-5 w-5" strokeWidth={2.1} />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[15px] font-semibold leading-tight text-neutral-900 truncate">Backup Now</p>
                                <p className="mt-0.5 text-[13px] text-neutral-600">Save snapshot</p>
                            </div>
                        </div>
                        <span className="hidden shrink-0 rounded-md bg-neutral-100 px-2 py-0.5 text-[13px] font-semibold text-neutral-600 sm:inline-block">Ctrl+B</span>
                    </button>
                ) : canReceivePayment ? (
                    <button
                        type="button"
                        onClick={() => navigate('/payments')}
                        className={`flex min-h-[64px] items-center justify-between gap-2 rounded-2xl bg-white p-3 text-left shadow-card transition-transform duration-150 active:scale-[0.99] sm:p-4 ${focusClass}`}
                    >
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className={tileClass} style={softTint('#007AFF')} aria-hidden>
                                <Banknote className="h-5 w-5" strokeWidth={2.1} />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[15px] font-semibold leading-tight text-neutral-900 truncate">Receive Payment</p>
                                <p className="mt-0.5 text-[13px] text-neutral-600">Record receipt</p>
                            </div>
                        </div>
                    </button>
                ) : null}
            </section>
            )}

            {/* Operational & Status Cards — StarPlus 4-card register & alert strip */}
            {hasFigures && (
            <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:gap-5" aria-label="Operational status">
                <div
                    onClick={canOpenSalesLedger ? () => navigate('/sales-ledger') : undefined}
                    className={`${surfaceClass} flex min-h-[64px] items-center justify-between gap-2 p-3 sm:p-4 ${canOpenSalesLedger ? 'cursor-pointer transition-shadow hover:shadow-md' : ''}`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className={tileClass} style={softTint('#34C759')} aria-hidden>
                            <FileText className="h-5 w-5" strokeWidth={2.1} />
                        </span>
                        <div className="min-w-0">
                            <p className="text-[13px] font-medium text-neutral-600">Sales Ledger</p>
                            <p className="truncate text-[15px] font-semibold leading-tight text-neutral-900">Open register</p>
                        </div>
                    </div>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-neutral-400" strokeWidth={2.2} aria-hidden />
                </div>

                <div
                    onClick={canOpenExpenses ? () => navigate('/expenses') : undefined}
                    className={`${surfaceClass} flex min-h-[64px] items-center justify-between gap-2 p-3 sm:p-4 ${canOpenExpenses ? 'cursor-pointer transition-shadow hover:shadow-md' : ''}`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className={tileClass} style={softTint('#FF2D55')} aria-hidden>
                            <Wallet className="h-5 w-5" strokeWidth={2.1} />
                        </span>
                        <div className="min-w-0">
                            <p className="text-[13px] font-medium text-neutral-600">Expenses</p>
                            <p className="truncate text-[15px] font-semibold leading-tight text-neutral-900">Spending</p>
                        </div>
                    </div>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-neutral-400" strokeWidth={2.2} aria-hidden />
                </div>

                <div
                    onClick={canOpenReports ? () => navigate('/pending-bills') : undefined}
                    className={`${surfaceClass} flex min-h-[64px] cursor-pointer items-center justify-between gap-2 p-3 transition-shadow hover:shadow-md sm:p-4`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className={tileClass} style={softTint((stats.pendingBills > 0 ? '#FF3B30' : '#34C759'))} aria-hidden>
                            {stats.pendingBills > 0 ? <AlertTriangle className="h-5 w-5" strokeWidth={2.1} /> : <CheckCircle className="h-5 w-5" strokeWidth={2.1} />}
                        </span>
                        <div className="min-w-0">
                            <p className="text-[13px] font-medium text-neutral-600">Unpaid Bills</p>
                            <p className="truncate text-[15px] font-bold tabular-nums text-neutral-900">
                                {stats.pendingBills} <span className="text-[13px] font-normal text-neutral-600">({formatCurrency(stats.pendingBillsAmount)})</span>
                            </p>
                        </div>
                    </div>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-neutral-400" strokeWidth={2.2} aria-hidden />
                </div>

                <div
                    onClick={canOpenProducts ? () => navigate('/products?tab=lowStock') : undefined}
                    className={`${surfaceClass} flex min-h-[64px] cursor-pointer items-center justify-between gap-2 p-3 transition-shadow hover:shadow-md sm:p-4`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className={tileClass} style={softTint((stats.lowStockCount > 0 ? '#FFCC00' : '#34C759'))} aria-hidden>
                            {stats.lowStockCount > 0 ? <Package className="h-5 w-5" strokeWidth={2.1} /> : <CheckCircle className="h-5 w-5" strokeWidth={2.1} />}
                        </span>
                        <div className="min-w-0">
                            <p className="text-[13px] font-medium text-neutral-600">Low Stock</p>
                            <p className="truncate text-[15px] font-bold tabular-nums text-neutral-900">
                                {stats.lowStockCount} <span className="text-[13px] font-normal text-neutral-600">{stats.lowStockCount === 1 ? 'item' : 'items'}</span>
                            </p>
                        </div>
                    </div>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-neutral-400" strokeWidth={2.2} aria-hidden />
                </div>
            </section>
            )}

            {/* Compact Secondary Status Strip: Daily Close & VAT */}
            {(isAdminOrOwner(user) || (isOwner(user) && stats.netVatPayablePeriod !== 0)) && (
                <div className={`${surfaceClass} flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 text-sm`}>
                    <div className="flex items-center gap-2 min-w-0">
                        {isAdminOrOwner(user) && <DailyCloseStatusCard branchId={selectedBranchId} compact />}
                    </div>
                    {isOwner(user) && stats.netVatPayablePeriod !== 0 && (
                        <div className="inline-flex items-center gap-2 shrink-0">
                            <span>VAT estimate: <strong className="tabular-nums font-semibold">{formatCurrency(stats.netVatPayablePeriod)}</strong></span>
                            <button
                                type="button"
                                onClick={() => navigate('/vat-return')}
                                className="inline-flex min-h-[36px] items-center rounded-full bg-primary-50 px-3.5 font-semibold text-primary-700 hover:bg-primary-100"
                            >
                                Open VAT return
                            </button>
                        </div>
                    )}
                </div>
            )}

            {showGetStarted && (
                <div className={`${surfaceClass} relative p-4 sm:p-5`}>
                    <button
                        type="button"
                        onClick={handleDismissGetStarted}
                        className={`absolute right-2 top-2 rounded-md p-2 text-[var(--text-tertiary)] hover:bg-[var(--bg-raised)] ${focusClass}`}
                        aria-label="Dismiss"
                    >
                        <X className="h-4 w-4" aria-hidden />
                    </button>
                    <h2 className="pr-8 text-sm font-semibold text-[var(--text-primary)]">Get started</h2>
                    <p className="mb-3 mt-1 text-xs text-[var(--text-secondary)]">
                        Complete these steps, or open{' '}
                        <button type="button" className="underline" onClick={() => navigate('/help')}>Help</button>
                        {' '}for the full workflow.
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                        {setupSteps.map((step) => (
                            <button
                                key={step.label}
                                type="button"
                                onClick={() => navigate(step.path)}
                                className={`inline-flex min-h-[44px] items-center gap-1.5 text-[var(--text-primary)] hover:underline ${focusClass}`}
                            >
                                {step.done
                                    ? <CheckCircle className="h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden />
                                    : <span className="h-4 w-4 shrink-0 rounded-full border-2 border-[var(--border)]" aria-hidden />}
                                {step.label}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {(topCustomers.length > 0 || topProducts.length > 0) && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
                    {topCustomers.length > 0 && (
                        <section className={`${surfaceClass} p-4 sm:p-5`}>
                            <div className="mb-2 flex items-center justify-between gap-2">
                                <h2 className="text-[20px] font-bold tracking-[-0.02em] text-neutral-900">Top customers</h2>
                                {topCustomers.length > 3 && canAccessPage(user, 'customers') && (
                                    <button type="button" onClick={() => navigate('/customers')} className={`min-h-11 px-2 text-xs font-medium text-primary-700 lg:hidden ${focusClass}`}>See all</button>
                                )}
                            </div>
                            <div className="divide-y divide-neutral-100">
                                {topCustomers.map((customer, idx) => (
                                    <button
                                        key={customer.customerId}
                                        type="button"
                                        onClick={() => navigate(buildCustomerLedgerHref({ customerId: customer.customerId }), { state: { returnTo: location.pathname + location.search } })}
                                        className={`min-h-[52px] w-full items-center justify-between gap-3 rounded-lg px-1 py-1.5 text-left text-[15px] hover:bg-neutral-50 ${idx >= 3 ? 'hidden lg:flex' : 'flex'} ${focusClass}`}
                                    >
                                        <span className="flex min-w-0 items-center gap-3">
                                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#C77DEB] to-[#AF52DE] text-[12px] font-semibold text-white" aria-hidden>{String(customer.customerName || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
                                            <span className="min-w-0">
                                                <span className="block truncate text-neutral-900">{customer.customerName}</span>
                                                <span className="block text-[13px] text-neutral-500">{customer.invoiceCount} {customer.invoiceCount === 1 ? 'bill' : 'bills'}</span>
                                            </span>
                                        </span>
                                        <span className="shrink-0 tabular-nums font-semibold text-neutral-900">{formatCurrency(customer.totalSales)}</span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}
                    {topProducts.length > 0 && (
                        <section className={`${surfaceClass} p-4 sm:p-5`}>
                            <div className="mb-2 flex items-center justify-between gap-2">
                                <h2 className="text-[20px] font-bold tracking-[-0.02em] text-neutral-900">Top products</h2>
                                {topProducts.length > 3 && canOpenProducts && (
                                    <button type="button" onClick={() => navigate('/products')} className={`min-h-11 px-2 text-xs font-medium text-primary-700 lg:hidden ${focusClass}`}>See all</button>
                                )}
                            </div>
                            <div className="divide-y divide-neutral-100">
                                {topProducts.map((product, idx) => (
                                    <button
                                        key={product.productId}
                                        type="button"
                                        onClick={() => navigate(`/products?productId=${product.productId}`)}
                                        className={`min-h-[52px] w-full items-center justify-between gap-3 rounded-lg px-1 py-1.5 text-left text-[15px] hover:bg-neutral-50 ${idx >= 3 ? 'hidden lg:flex' : 'flex'} ${focusClass}`}
                                    >
                                        <span className="flex min-w-0 items-center gap-3">
                                            <span className="hb-navtile !h-8 !w-8 !rounded-[9px]" style={{ '--c': '#FFCC00' }} aria-hidden><Package className="h-[17px] w-[17px]" strokeWidth={2.2} /></span>
                                            <span className="min-w-0">
                                                <span className="block truncate text-neutral-900">{product.productName}</span>
                                                <span className="block text-[13px] text-neutral-500">{product.totalQty} {product.unitType}</span>
                                            </span>
                                        </span>
                                        <span className="shrink-0 tabular-nums font-semibold text-neutral-900">{formatCurrency(product.totalSales)}</span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}
                </div>
            )}

            {isAdminOrOwner(user) && branchBreakdown.length > 0 && (
                <section className={`${surfaceClass} p-4 sm:p-5`}>
                    <h2 className="mb-2 text-[17px] font-semibold tracking-tight text-neutral-900">Branches</h2>
                    <div className="space-y-2">
                        {branchBreakdown.map((branch) => (
                            <button
                                key={branch.branchId}
                                type="button"
                                onClick={() => navigate(`/branches/${branch.branchId}`)}
                                className={`w-full rounded-md border border-[var(--border)] p-3 text-left hover:bg-[var(--bg-raised)] ${focusClass}`}
                            >
                                <div className="flex items-center justify-between gap-2 md:mb-2">
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm font-medium">{branch.branchName}</span>
                                        <span className="block text-xs tabular-nums text-[var(--text-secondary)] md:hidden">Sales {formatCurrency(branch.sales)} · {branch.invoiceCount} invoices</span>
                                    </span>
                                    <span className={`shrink-0 text-sm font-semibold tabular-nums ${branch.profit >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]'}`}>
                                        {formatCurrency(branch.profit)}
                                    </span>
                                </div>
                                <span className="hidden grid-cols-2 gap-2 text-xs md:grid sm:grid-cols-4">
                                    <span><span className="block text-[var(--text-tertiary)]">Sales</span><span className="tabular-nums">{formatCurrency(branch.sales)}</span></span>
                                    <span><span className="block text-[var(--text-tertiary)]">Paid</span><span className="tabular-nums">{formatCurrency(branch.paidAmount ?? 0)}</span></span>
                                    <span><span className="block text-[var(--text-tertiary)]">Unpaid</span><span className="tabular-nums">{formatCurrency(branch.unpaidAmount ?? 0)}</span></span>
                                    <span><span className="block text-[var(--text-tertiary)]">Expenses</span><span className="tabular-nums">{formatCurrency(branch.expenses)}</span></span>
                                </span>
                                <span className="mt-1 hidden text-xs text-[var(--text-tertiary)] md:block">{branch.invoiceCount} invoices</span>
                            </button>
                        ))}
                    </div>
                    <p className="mt-2 hidden text-xs text-[var(--text-secondary)] md:block">Branch expenses only. Total expenses include company-level expenses that are not assigned to a branch.</p>
                </section>
            )}
        </div>
    )
}

export default DashboardTally
