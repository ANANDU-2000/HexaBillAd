import React, { useState, useEffect, useCallback, useRef } from 'react'
import Money, { moneyText } from '../../components/ui/Money'
import { shouldRunBackgroundRefresh, vatPeriodKey } from '../../utils/vatRefreshGate'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useConfirmDialog } from '../../hooks/useConfirmDialog'
import {
  RefreshCw,
  Lock,
  Send,
  Download,
  ShieldCheck,
  AlertTriangle,
  CheckCircle,
  Activity,
  ExternalLink,
  ChevronDown,
  ChevronUp
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { isAdminOrOwner } from '../../utils/roles'
import { formatCurrency } from '../../utils/currency'
import toast from 'react-hot-toast'
import { reportsAPI } from '../../services/index'
import VatProfitEstimateCard from './VatProfitEstimateCard'
import { copyText } from '../../utils/clipboard.js'

function trackVatEvent(eventType, data = {}) {
  reportsAPI.trackVatEvent({ eventType, page: 'VatReturn', ...data }).catch(() => {})
}
import { LoadingCard } from '../../components/Loading'

/** Format date as YYYY-MM-DD using local date (avoid toISOString() which shifts day in some timezones). */
function toLocalDateStr(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** FTA quarterly periods: Feb-Apr (Q1), May-Jul (Q2), Aug-Oct (Q3), Nov-Jan (Q4 cross-year). Q4-{year} = Nov (year-1) to Jan (year). */
function quarterToRangeFta(quarter, year) {
  const ranges = {
    1: { from: [year, 1, 1], to: [year, 3, 30] },       // Feb 1, Apr 30 (JS months 0-based)
    2: { from: [year, 4, 1], to: [year, 6, 31] },       // May 1, Jul 31
    3: { from: [year, 7, 1], to: [year, 9, 31] },       // Aug 1, Oct 31
    4: { from: [year - 1, 10, 1], to: [year, 0, 31] }   // Nov 1 (prev year), Jan 31
  }
  const r = ranges[quarter] || ranges[1]
  const from = new Date(r.from[0], r.from[1], r.from[2])
  const to = new Date(r.to[0], r.to[1], r.to[2])
  return { from: toLocalDateStr(from), to: toLocalDateStr(to) }
}

/** Get FTA quarter (1-4) and label year for current month. Jan -> Q4; Feb-Apr -> Q1; May-Jul -> Q2; Aug-Oct -> Q3; Nov-Dec -> Q4. */
function getFtaQuarterForMonth(month, year) {
  const m = month + 1 // 1-12
  if (m === 1) return { quarter: 4, year } // Jan = Q4 of same year (Nov prev - Jan)
  if (m >= 2 && m <= 4) return { quarter: 1, year }
  if (m >= 5 && m <= 7) return { quarter: 2, year }
  if (m >= 8 && m <= 10) return { quarter: 3, year }
  return { quarter: 4, year: year + 1 } // Nov, Dec = Q4 of next year (Nov-Dec this year, Jan next)
}

/** Mirrors backend: FTA quarters (Feb-Apr, May-Jul, Aug-Oct, Nov-Jan), standard quarters, or full calendar year. */
function isSupportedVatPeriod(fromStr, toStr) {
  if (!fromStr || !toStr || !/^\d{4}-\d{2}-\d{2}$/.test(fromStr) || !/^\d{4}-\d{2}-\d{2}$/.test(toStr)) return false
  const from = new Date(fromStr)
  const to = new Date(toStr)
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) return false
  const mFrom = from.getMonth() + 1
  const dFrom = from.getDate()
  const mTo = to.getMonth() + 1
  const dTo = to.getDate()
  const lastDayOfTo = new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate()
  const yFrom = from.getFullYear()
  const yTo = to.getFullYear()
  // Full calendar year
  if (dFrom === 1 && mFrom === 1 && mTo === 12 && dTo === lastDayOfTo && yFrom === yTo) return true
  // FTA quarters: Feb-Apr, May-Jul, Aug-Oct, Nov-Jan (cross-year)
  if (dFrom === 1 && dTo === lastDayOfTo) {
    if (mFrom === 2 && mTo === 4 && yFrom === yTo) return true
    if (mFrom === 5 && mTo === 7 && yFrom === yTo) return true
    if (mFrom === 8 && mTo === 10 && yFrom === yTo) return true
    if (mFrom === 11 && mTo === 1 && yTo === yFrom + 1) return true
  }
  // Standard quarters: Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec (same year)
  if (dFrom !== 1 || dTo !== lastDayOfTo || yFrom !== yTo) return false
  const monthsInclusive = (yTo - yFrom) * 12 + (mTo - mFrom) + 1
  if (monthsInclusive !== 3) return false
  return [1, 4, 7, 10].includes(mFrom)
}

/**
 * Snap invalid range to nearest supported FTA quarter or full year.
 * Returns null if we should not snap.
 */
function snapToSupportedVatPeriod(fromStr, toStr) {
  if (!fromStr || !toStr || !/^\d{4}-\d{2}-\d{2}$/.test(fromStr) || !/^\d{4}-\d{2}-\d{2}$/.test(toStr)) return null
  const from = new Date(fromStr)
  const to = new Date(toStr)
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) return null
  const daysDiff = Math.round((to - from) / 86400000)
  const fromYear = from.getFullYear()
  const toYear = to.getFullYear()

  // Cross-year: likely FTA Q4 (Nov-Jan)
  if (fromYear !== toYear) {
    if (toYear === fromYear + 1 && from.getMonth() === 10 && to.getMonth() === 0 && daysDiff >= 60 && daysDiff <= 95) {
      return { from: `${fromYear}-11-01`, to: `${toYear}-01-31` }
    }
    // Old logic: Dec-Mar snap to Q1 (Jan-Mar) - keep for backward compat
    if (toYear === fromYear + 1 && from.getMonth() === 11 && to.getMonth() <= 2 && daysDiff <= 93) {
      return quarterToRangeFta(1, toYear) // FTA Q1 = Feb-Apr
    }
    return null
  }

  const y = fromYear
  if (daysDiff >= 300) return { from: `${y}-01-01`, to: `${y}-12-31` }
  if (daysDiff > 93) return null
  // Same year: snap to FTA quarter containing the range end
  const toMonth = to.getMonth() + 1
  let q = 1
  if (toMonth >= 2 && toMonth <= 4) q = 1
  else if (toMonth >= 5 && toMonth <= 7) q = 2
  else if (toMonth >= 8 && toMonth <= 10) q = 3
  else if (toMonth === 11 || toMonth === 12 || toMonth === 1) q = 4
  return quarterToRangeFta(q, toMonth === 1 ? y : (toMonth >= 11 ? y + 1 : y))
}

const VatReturnPage = () => {
  const [askConfirm, confirmDialog] = useConfirmDialog()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const now = new Date()
  const { quarter: initQ, year: initY } = getFtaQuarterForMonth(now.getMonth(), now.getFullYear())
  const initRange = quarterToRangeFta(initQ, initY)
  const [fromDate, setFromDate] = useState(() => {
    const from = searchParams.get('from')
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) return from
    return initRange.from
  })
  const [toDate, setToDate] = useState(() => {
    const to = searchParams.get('to')
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) return to
    return initRange.to
  })
  const [quarter, setQuarter] = useState(initQ)
  const [year, setYear] = useState(initY)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null) // null | 'access' | { message: string }
  const [copiedCorrelationId, setCopiedCorrelationId] = useState(false)
  const [vatReturn, setVatReturn] = useState(null)
  const [actionAcknowledgement, setActionAcknowledgement] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [ledgerFallback, setLedgerFallback] = useState(null) // { totalSalesNet, totalSalesVat } when VAT return has 0 sales but ledger has data
  const [validationExpanded, setValidationExpanded] = useState(false)
  const [trackingExpanded, setTrackingExpanded] = useState(false)
  const requestIdRef = useRef(0)
  const inFlightRef = useRef(false)
  const lastLoadRef = useRef({ key: null, at: NaN })
  const [refreshNote, setRefreshNote] = useState(null) // background refresh failed; previous figures kept

  const isValidDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)

  const fetchVatReturn = useCallback(async (fromOverride, toOverride, options = {}) => {
    const background = options.background === true
    if (background && !shouldRunBackgroundRefresh({
      inFlight: inFlightRef.current,
      lastKey: lastLoadRef.current.key,
      lastAt: lastLoadRef.current.at,
      key: vatPeriodKey(fromOverride ?? fromDate, toOverride ?? toDate),
      now: Date.now(),
    })) return
    const requestId = ++requestIdRef.current
    const f = fromOverride ?? fromDate
    const t = toOverride ?? toDate
    if (!f || !t) {
      setLoadError({ message: 'Please select a valid date range.', status: null, url: null })
      setVatReturn(null)
      setLoading(false)
      return
    }
    if (!isValidDate(f) || !isValidDate(t)) {
      setLoadError({ message: 'Please select a valid date range (YYYY-MM-DD).', status: null, url: null })
      setVatReturn(null)
      setLoading(false)
      return
    }
    if (f > t) {
      setLoadError({ message: 'From date must be before or equal to To date.', status: null, url: null })
      setVatReturn(null)
      setLoading(false)
      return
    }
    let fromFinal = f
    let toFinal = t
    if (!isSupportedVatPeriod(f, t)) {
      const snap = snapToSupportedVatPeriod(f, t)
      if (snap) {
        fromFinal = snap.from
        toFinal = snap.to
        setFromDate(snap.from)
        setToDate(snap.to)
        const snapFrom = new Date(snap.from)
        const snapTo = new Date(snap.to)
        const mFrom = snapFrom.getMonth() + 1
        const mTo = snapTo.getMonth() + 1
        const snapQ = (mFrom === 2 && mTo === 4) ? 1 : (mFrom === 5 && mTo === 7) ? 2 : (mFrom === 8 && mTo === 10) ? 3 : (mFrom === 11 && mTo === 1) ? 4 : 1
        const snapY = snapQ === 4 ? snapTo.getFullYear() : snapFrom.getFullYear()
        setQuarter(snapQ)
        setYear(snapY)
        setSearchParams({ from: snap.from, to: snap.to })
        toast.success(`Adjusted to full quarter: ${snap.from} to ${snap.to}`)
      } else {
        setLoadError({
          message: 'VAT period must be a full quarter (Q1–Q4: Feb-Apr, May-Jul, Aug-Oct, Nov-Jan) or a full calendar year (01-Jan to 31-Dec).',
          status: 400,
          url: null
        })
        setVatReturn(null)
        setLoading(false)
        return
      }
    }
    setLoadError(null)
    setRefreshNote(null)
    if (!background) setLoading(true)
    inFlightRef.current = true
    try {
      const params = { from: fromFinal, to: toFinal }
      const res = await reportsAPI.getVatReturn(params)
      // CRITICAL: Unwrap inner DTO (API returns { success, data: dto } or nested { data: { data: dto } })
      const dto = res?.data?.data ?? res?.data ?? null
      const success = res?.success !== false && dto != null
      if (requestId !== requestIdRef.current) return
      if (success) {
        lastLoadRef.current = { key: vatPeriodKey(fromFinal, toFinal), at: Date.now() }
        setVatReturn(dto)
        setLoadError(null)
        if (import.meta.env.DEV) {
          const ins = Array.isArray(dto?.inputLines) ? dto.inputLines : (Array.isArray(dto?.InputLines) ? dto.InputLines : [])
          const outs = Array.isArray(dto?.outputLines) ? dto.outputLines : (Array.isArray(dto?.OutputLines) ? dto.OutputLines : [])
          console.debug('[VAT Return] Loaded', { period: `${fromFinal}–${toFinal}`, inputLines: ins.length, outputLines: outs.length, box1a: dto?.box1a ?? dto?.Box1a, box12: dto?.box12 ?? dto?.Box12 })
        }
        // When VAT return has 0 sales but we have a period, fetch Sales Ledger for same period so Overview shows real totals
        const hasNoSales = !(dto.outputLines?.length || dto.OutputLines?.length) && (Number(dto.box1a ?? dto.Box1a ?? 0) === 0)
        if (hasNoSales && fromFinal && toFinal) {
          try {
            const ledgerRes = await reportsAPI.getComprehensiveSalesLedger({ fromDate: fromFinal, toDate: toFinal })
            if (requestId !== requestIdRef.current) return
            const summary = ledgerRes?.data?.summary ?? ledgerRes?.data?.Summary ?? ledgerRes?.summary ?? null
            if (summary) {
              const totalSales = Number(summary.totalSales ?? summary.TotalSales ?? 0)
              const totalSalesVat = Number(summary.totalSalesVat ?? summary.TotalSalesVat ?? 0)
              if (totalSales > 0 || totalSalesVat > 0) {
                const net = totalSales - totalSalesVat
                setLedgerFallback({ totalSalesNet: net >= 0 ? net : totalSales, totalSalesVat: totalSalesVat })
              } else setLedgerFallback(null)
            } else setLedgerFallback(null)
          } catch (_) { setLedgerFallback(null) }
        } else setLedgerFallback(null)
      } else {
        setVatReturn(dto ?? null)
        setLedgerFallback(null)
        if (!res?.success && res?.message) {
          setLoadError({ message: res.message, status: res?.status ?? null, url: null })
        } else {
          setLoadError(null)
        }
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return
      // A failed load counts toward the throttle, otherwise every focus/visibility event refetches and re-toasts.
      lastLoadRef.current = { key: vatPeriodKey(fromFinal, toFinal), at: Date.now() }
      if (background) {
        // Keep what the user is reading; tell them the refresh failed instead of blanking the report.
        setRefreshNote('Could not refresh VAT figures. Showing the last loaded data.')
        return
      }
      const status = err?.response?.status
      const data = err?.response?.data
      const msg = data?.message || 'Failed to load VAT return'
      const errors = data?.errors
      const url = err?.config?.url ?? err?.config?.baseURL ?? '(request URL not available)'
      if (status === 403) {
        setLoadError('access')
        if (!err?._handledByInterceptor) toast.error("You don't have permission to view VAT Return.")
      } else {
        const responseHeaders = err?.response?.headers
        const correlationId = data?.correlationId ?? data?.CorrelationId
          ?? responseHeaders?.['x-correlation-id'] ?? responseHeaders?.['X-Correlation-ID']
        setLoadError({
          message: msg,
          errors: Array.isArray(errors) ? errors : undefined,
          status: status ?? null,
          url: typeof url === 'string' && url !== '(request URL not available)' ? url : null,
          correlationId: typeof correlationId === 'string' ? correlationId : null
        })
        if (!err?._handledByInterceptor) toast.error(msg)
      }
      setVatReturn(null)
      setLedgerFallback(null)
    } finally {
      if (requestId === requestIdRef.current) {
        inFlightRef.current = false
        setLoading(false)
      }
    }
  }, [fromDate, toDate])

  // On first load: if URL has invalid VAT period, try snap-to-quarter else fall back to current quarter
  useEffect(() => {
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    if (from && to && !isSupportedVatPeriod(from, to)) {
      const snap = snapToSupportedVatPeriod(from, to)
      if (snap) {
        setFromDate(snap.from)
        setToDate(snap.to)
        const snapFrom = new Date(snap.from)
        const snapTo = new Date(snap.to)
        const m = snapFrom.getMonth() + 1
        const snapQ = m === 2 ? 1 : m === 5 ? 2 : m === 8 ? 3 : m === 11 ? 4 : 1
        setQuarter(snapQ)
        setYear(snapQ === 4 ? snapTo.getFullYear() : snapFrom.getFullYear())
        setSearchParams({ from: snap.from, to: snap.to })
        fetchVatReturn(snap.from, snap.to)
      } else {
        const { quarter: q, year: y } = getFtaQuarterForMonth(now.getMonth(), now.getFullYear())
        const { from: f, to: t } = quarterToRangeFta(q, y)
        setFromDate(f)
        setToDate(t)
        setQuarter(q)
        setYear(y)
        setSearchParams({ from: f, to: t })
        fetchVatReturn(f, t)
      }
      return
    }
    if (fromDate && toDate) fetchVatReturn(fromDate, toDate)
  }, [])

  // Sync URL with period
  useEffect(() => {
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    if (from && to) {
      setFromDate(from)
      setToDate(to)
    }
  }, [searchParams.get('from'), searchParams.get('to')])

  // Sync year dropdown when fromDate/toDate represent "This Year" (e.g. 2025-01-01 to 2025-12-31)
  useEffect(() => {
    if (!fromDate || !toDate || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return
    const y = parseInt(fromDate.slice(0, 4), 10)
    if (fromDate === `${y}-01-01` && toDate === `${y}-12-31`) {
      setYear(y)
    }
  }, [fromDate, toDate])

  // Refresh when sales, purchases, or expenses are updated from other pages
  useEffect(() => {
    const handler = () => { if (fromDate && toDate) fetchVatReturn(fromDate, toDate, { background: true }) }
    window.addEventListener('dataUpdated', handler)
    return () => window.removeEventListener('dataUpdated', handler)
  }, [fromDate, toDate, fetchVatReturn])

  // After DB changes outside the app (e.g. psql migration), refetch when user returns to this tab
  useEffect(() => {
    let t
    const debounced = () => {
      clearTimeout(t)
      t = setTimeout(() => {
        if (document.visibilityState === 'visible' && fromDate && toDate) fetchVatReturn(fromDate, toDate, { background: true })
      }, 400)
    }
    document.addEventListener('visibilitychange', debounced)
    window.addEventListener('focus', debounced)
    return () => {
      clearTimeout(t)
      document.removeEventListener('visibilitychange', debounced)
      window.removeEventListener('focus', debounced)
    }
  }, [fromDate, toDate, fetchVatReturn])

  const handlePeriodPreset = (preset) => {
    if (preset.startsWith('Q')) {
      const q = parseInt(preset.slice(1), 10)
      const { from, to } = quarterToRangeFta(q, year)
      setFromDate(from)
      setToDate(to)
      setQuarter(q)
      setSearchParams({ from, to })
      fetchVatReturn(from, to)
    } else if (preset === 'thisYear') {
      const from = `${year}-01-01`
      const to = `${year}-12-31`
      setFromDate(from)
      setToDate(to)
      setSearchParams({ from, to })
      fetchVatReturn(from, to)
    }
  }

  const handleCustomApply = () => {
    if (!fromDate || !toDate) return
    setSearchParams({ from: fromDate, to: toDate })
    fetchVatReturn(fromDate, toDate)
  }

  const handleFromToChange = () => {
    if (fromDate && toDate) {
      setSearchParams({ from: fromDate, to: toDate })
      fetchVatReturn(fromDate, toDate)
    }
  }

  const [activeTab, setActiveTab] = useState('overview') // overview | transactions | sales | purchases | expenses | creditNotes | validation
  const vatTabs = [
    { id: 'overview', label: 'Summary' },
    { id: 'sales', label: 'Sales' },
    { id: 'purchases', label: 'Purchases' },
    { id: 'expenses', label: 'Expenses' },
    { id: 'creditNotes', label: 'Credit Notes' },
    { id: 'returnBoxes', label: 'Return boxes' },
    { id: 'validation', label: 'Checks' }
  ]
  const v = vatReturn
  const isProfitBasis = String(v?.vatCalculationBasis ?? v?.VatCalculationBasis ?? 'SalesBased') === 'ProfitBased'
  const profitSales = Number(v?.profitSales ?? v?.ProfitSales ?? 0)
  const profitCogs = Number(v?.profitCogs ?? v?.ProfitCogs ?? 0)
  const profitExpenses = Number(v?.profitExpenses ?? v?.ProfitExpenses ?? 0)
  const profitAmount = Number(v?.profitAmount ?? v?.ProfitAmount ?? 0)
  const profitVatEstimate = v?.profitVatEstimate ?? v?.ProfitVatEstimate
  // Normalize API response: support both camelCase and PascalCase; coerce to number so totals always display correctly
  const box1a = v != null ? Number(v.box1a ?? v.Box1a ?? 0) : 0
  const box1b = v != null ? Number(v.box1b ?? v.Box1b ?? 0) : 0
  const box2 = v != null ? Number(v.box2 ?? v.Box2 ?? 0) : 0
  const box3 = v != null ? Number(v.box3 ?? v.Box3 ?? 0) : 0
  const box9b = v != null ? Number(v.box9b ?? v.Box9b ?? 0) : 0
  const box12 = v != null ? Number(v.box12 ?? v.Box12 ?? 0) : 0
  const box13a = v != null ? Number(v.box13a ?? v.Box13a ?? 0) : 0
  const box13b = v != null ? Number(v.box13b ?? v.Box13b ?? 0) : 0
  // Defensive: API may return camelCase or PascalCase; ensure arrays so Overview/tabs always show data
  const rawOutputLines = Array.isArray(v?.outputLines) ? v.outputLines : (Array.isArray(v?.OutputLines) ? v.OutputLines : [])
  const rawInputLines = Array.isArray(v?.inputLines) ? v.inputLines : (Array.isArray(v?.InputLines) ? v.InputLines : [])
  const rawCreditNoteLines = Array.isArray(v?.creditNoteLines) ? v.creditNoteLines : (Array.isArray(v?.CreditNoteLines) ? v.CreditNoteLines : [])

  const outputLines = rawOutputLines
  const inputLines = rawInputLines

  const creditNoteLines = rawCreditNoteLines
  const purchaseCountInPeriod = v != null ? (v.purchaseCountInPeriod ?? v.PurchaseCountInPeriod ?? 0) : 0
  const expenseCountInPeriod = v != null ? (v.expenseCountInPeriod ?? v.ExpenseCountInPeriod ?? 0) : 0
  useEffect(() => {
    if (v && box12 === 0 && (purchaseCountInPeriod > 0 || expenseCountInPeriod > 0)) {
      trackVatEvent('ZeroWarning', { periodFrom: fromDate, periodTo: toDate, hasZeros: true, box12: 0, purchaseCount: purchaseCountInPeriod, expenseCount: expenseCountInPeriod })
      setTrackingExpanded(true)
    }
  }, [v?.periodStart, box12, purchaseCountInPeriod, expenseCountInPeriod, fromDate, toDate])
  const purchasesExcludedReasons = v?.purchasesExcludedReasons ?? v?.PurchasesExcludedReasons ?? null
  const expensesExcludedReasons = v?.expensesExcludedReasons ?? v?.ExpensesExcludedReasons ?? null
  const totalInputNet = inputLines.reduce((s, l) => s + (Number(l.netAmount ?? l.NetAmount) || 0), 0)
  // Totals per tab (same filters as tables; coerce to number to avoid wrong/zero from strings)
  const salesLinesForTotal = outputLines.filter(line => ((line.vatScenario ?? line.VatScenario) || '').toLowerCase() !== 'exempt')
  const totalSalesNet = salesLinesForTotal.reduce((s, l) => s + (Number(l.netAmount ?? l.NetAmount) || 0), 0)
  const totalSalesVat = salesLinesForTotal.reduce((s, l) => s + (Number(l.vatAmount ?? l.VatAmount) || 0), 0)
  const purchaseLines = inputLines.filter(l => ((l.type ?? l.Type) ?? '').toString().toLowerCase() === 'purchase')
  const totalPurchasesNet = purchaseLines.reduce((s, l) => s + (Number(l.netAmount ?? l.NetAmount) || 0), 0)
  const totalPurchasesVat = purchaseLines.reduce((s, l) => s + (Number(l.claimableVat ?? l.ClaimableVat) || 0), 0)
  const expenseLines = inputLines.filter(l => ((l.type ?? l.Type) ?? '').toString().toLowerCase() === 'expense')
  const totalExpensesNet = expenseLines.reduce((s, l) => s + (Number(l.netAmount ?? l.NetAmount) || 0), 0)
  const totalExpensesVat = expenseLines.reduce((s, l) => s + (Number(l.claimableVat ?? l.ClaimableVat) || 0), 0)
  const totalCreditNotesNet = creditNoteLines.reduce((s, l) => s + (Number(l.netAmount ?? l.NetAmount) || 0), 0)
  const totalCreditNotesVat = creditNoteLines.reduce((s, l) => s + (Number(l.vatAmount ?? l.VatAmount) || 0), 0)
  const standardOutputNet = Number(v?.standardOutputNet ?? v?.StandardOutputNet ?? box1a)
  const standardOutputVat = Number(v?.standardOutputVat ?? v?.StandardOutputVat ?? box1b)
  const recoverableInputVat = Number(v?.recoverableInputVat ?? v?.RecoverableInputVat ?? box12)
  const netVatPayable = Number(v?.netVatPayable ?? v?.NetVatPayable ?? (standardOutputVat - recoverableInputVat))
  const canFreezeVatReport = v?.canFreezeVatReport === true || v?.CanFreezeVatReport === true
  const hasFta201 = v != null
  const issues = (v?.validationIssues ?? v?.ValidationIssues ?? []).filter(Boolean)
  const blocking = issues.filter(i => (i.severity || '').toString() === 'Blocking')
  const hasV002 = issues.some(i => i.ruleId === 'V002')
  const hasSys001 = issues.some(i => i.ruleId === 'SYS001')
  const [backfilling, setBackfilling] = useState(false)
  const handleBackfillVatScenario = async () => {
    try {
      setBackfilling(true)
      const res = await reportsAPI.backfillVatScenario()
      if (res?.success && res?.data?.updated != null) {
        toast.success(res.message || `Updated ${res.data.updated} sale(s). Recalculating…`)
        await fetchVatReturn(fromDate, toDate)
      } else toast.error(res?.message || 'Backfill failed')
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to fix VatScenario')
    } finally {
      setBackfilling(false)
    }
  }
  // Derive period label from dates when it's a full quarter - prevents wrong API label (e.g. Q4-2025 for Jan-Mar 2026)
  const derivedPeriodLabel = (() => {
    if (!fromDate || !toDate || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return null
    const yFrom = parseInt(fromDate.slice(0, 4), 10)
    const mFrom = parseInt(fromDate.slice(5, 7), 10)
    const dFrom = parseInt(fromDate.slice(8, 10), 10)
    const mTo = parseInt(toDate.slice(5, 7), 10)
    const dTo = parseInt(toDate.slice(8, 10), 10)
    const yTo = parseInt(toDate.slice(0, 4), 10)
    const lastDay = new Date(yTo, mTo, 0).getDate()
    if (dFrom === 1 && dTo === lastDay) {
      if (mFrom === 2 && mTo === 4) return `Q1-${yFrom}`
      if (mFrom === 5 && mTo === 7) return `Q2-${yFrom}`
      if (mFrom === 8 && mTo === 10) return `Q3-${yFrom}`
      if (mFrom === 11 && mTo === 1) return `Q4-${yTo}`
    }
    if (mFrom === 1 && dFrom === 1 && mTo === 12 && dTo === 31) return `${yFrom}`
    return null
  })()
  const periodLabel = derivedPeriodLabel || v?.periodLabel || (fromDate && toDate ? `${fromDate} to ${toDate}` : `Q${quarter} ${year}`)
  const daysUntilDue = v?.dueDate ? Math.ceil((new Date(v.dueDate) - new Date()) / 86400000) : null

  // Which preset (if any) matches current from/to — for button highlight
  const [customOpen, setCustomOpen] = useState(false)
  const fmtDay = (iso) => { const d = iso ? new Date(`${iso}T00:00:00`) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '' }
  const activePreset = (() => {
    if (!fromDate || !toDate || !isSupportedVatPeriod(fromDate, toDate)) return null
    const yFrom = parseInt(fromDate.slice(0, 4), 10)
    const yTo = parseInt(toDate.slice(0, 4), 10)
    if (fromDate === `${yFrom}-01-01` && toDate === `${yFrom}-12-31`) return 'thisYear'
    for (let q = 1; q <= 4; q++) {
      const y = q === 4 ? yTo : yFrom
      const { from, to } = quarterToRangeFta(q, y)
      if (from === fromDate && to === toDate) return `Q${q}`
    }
    return null
  })()
  const showCustom = customOpen || activePreset === null

  const acknowledgeVatAction = (action, report = v) => {
    const now = new Date()
    setActionAcknowledgement({
      action,
      actor: user?.name || user?.displayName || user?.email || 'Current user',
      when: new Intl.DateTimeFormat('en-AE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dubai' }).format(now) + ' GST',
      period: report?.periodLabel ?? report?.PeriodLabel ?? periodLabel,
      net: Number(report?.netVatPayable ?? report?.NetVatPayable ?? netVatPayable),
      reference: report?.periodId ?? report?.PeriodId ?? 'management report'
    })
  }

  const runVatAction = async (operation, fallbackMessage) => {
    setActionError(null)
    setActionAcknowledgement(null)
    try {
      return await operation()
    } catch (err) {
      const data = err?.response?.data
      const headers = err?.response?.headers
      const correlationId = data?.correlationId ?? data?.CorrelationId
        ?? headers?.['x-correlation-id'] ?? headers?.['X-Correlation-ID'] ?? null
      const message = data?.message || data?.errors?.[0] || fallbackMessage
      setActionError({
        message,
        correlationId: typeof correlationId === 'string' ? correlationId : null,
        retry: () => runVatAction(operation, fallbackMessage)
      })
      return null
    }
  }

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0">
        <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[28px]">VAT report</h1>
        <p className="mt-0.5 text-[14px] text-neutral-500 md:text-[15px]">Output and input VAT for a period, with checks. A management report, not an FTA filing.</p>
      </div>
      {vatReturn && !loadError && !(loading && !vatReturn) && (
        <div className="no-print flex flex-wrap items-center gap-2 lg:justify-end">
          <button
            type="button"
            onClick={() => {
              setTrackingExpanded(prev => !prev)
              trackVatEvent('TrackingPanel', { action: trackingExpanded ? 'collapse' : 'expand', periodFrom: fromDate, periodTo: toDate })
            }}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium ${trackingExpanded ? 'bg-primary-50 text-primary-700' : 'bg-neutral-100 text-neutral-900 hover:bg-neutral-200'}`}
          >
            <Activity className="h-4 w-4" /> <span className="max-sm:hidden">VAT</span> Tracking
            {trackingExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!fromDate || !toDate) { toast.error('Set From/To dates then recalculate'); return }
              trackVatEvent('Recalculate', { periodFrom: fromDate, periodTo: toDate })
              await runVatAction(async () => {
                const res = await reportsAPI.calculateVatReturn(fromDate, toDate)
                const dto = res?.data?.data ?? res?.data ?? null
                const ok = res?.success === true || (res?.success !== false && dto != null)
                if (ok && dto) {
                  setVatReturn(dto)
                  acknowledgeVatAction('Calculation', dto)
                  setSearchParams({ from: fromDate, to: toDate })
                  toast.success('Recalculated')
                  // When API returns 0 sales, fetch Sales Ledger for same period so Overview shows real totals
                  const hasNoSales = !(dto.outputLines?.length || dto.OutputLines?.length) && (Number(dto.box1a ?? dto.Box1a ?? 0) === 0)
                  if (hasNoSales && fromDate && toDate) {
                    try {
                      const ledgerRes = await reportsAPI.getComprehensiveSalesLedger({ fromDate, toDate })
                      const summary = ledgerRes?.data?.summary ?? ledgerRes?.data?.Summary ?? ledgerRes?.summary ?? null
                      if (summary && (Number(summary.totalSales ?? summary.TotalSales ?? 0) > 0 || Number(summary.totalSalesVat ?? summary.TotalSalesVat ?? 0) > 0)) {
                        const totalSales = Number(summary.totalSales ?? summary.TotalSales ?? 0)
                        const totalSalesVat = Number(summary.totalSalesVat ?? summary.TotalSalesVat ?? 0)
                        const net = totalSales - totalSalesVat
                        setLedgerFallback({ totalSalesNet: net >= 0 ? net : totalSales, totalSalesVat: totalSalesVat })
                      } else setLedgerFallback(null)
                    } catch (_) { setLedgerFallback(null) }
                  } else setLedgerFallback(null)
                } else throw { response: { data: { message: res?.message || 'Recalculate returned no data' } } }
              }, 'Calculate failed')
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-neutral-100 px-3.5 text-sm font-medium text-neutral-900 hover:bg-neutral-200"
          >
            <RefreshCw className="h-4 w-4" /> Recalculate
          </button>
          {isAdminOrOwner(user) && v.periodId != null && (
            <>
              <button
                type="button"
                onClick={async () => {
                  if (blocking.length > 0) { toast.error('Resolve blocking validation issues before locking'); return }
                  if ((v.status || '').toLowerCase() === 'locked' || (v.status || '').toLowerCase() === 'submitted') { toast.error('Period is already frozen'); return }
                  const company = v.companyName ?? v.CompanyName ?? 'Company not configured'
                  const trn = v.vatTrn ?? v.VatTrn ?? 'Not provided'
                  if (!(await askConfirm({
                    title: 'Freeze this management report?',
                    message: `Company: ${company}\nVAT TRN: ${trn}\nPeriod: ${periodLabel}\nNet VAT payable: ${formatCurrency(netVatPayable)}\n\nNo further transaction changes in this period will be allowed.`,
                    confirmLabel: 'Freeze report',
                  }))) return
                  await runVatAction(async () => {
                    // Interim until the explicit Review step lands in the VAT UI milestone.
                    if (String(v.status ?? v.Status) !== 'Reviewed') await reportsAPI.reviewVatReturnPeriod(v.periodId)
                    const res = await reportsAPI.lockVatReturnPeriod(v.periodId)
                    if (res?.success) { setVatReturn(prev => ({ ...prev, status: 'Locked' })); acknowledgeVatAction('Lock'); toast.success('Report frozen') }
                    else throw { response: { data: { message: res?.message || 'Lock failed' } } }
                  }, 'Lock failed')
                }}
                disabled={blocking.length > 0 || !canFreezeVatReport || ['locked', 'submitted'].includes((v.status || '').toLowerCase())}
                title={!canFreezeVatReport ? 'Add a valid 15-digit non-sample VAT TRN to freeze this report.' : undefined}
                className="inline-flex items-center gap-1 px-3 py-2 border border-warning-border text-warning-fg rounded-md text-sm hover:bg-warning-bg disabled:opacity-50"
              >
                <Lock className="h-4 w-4" /> Lock period
              </button>
              <button
                type="button"
                disabled={(v.status || '').toLowerCase() !== 'locked' || !canFreezeVatReport}
                title={!canFreezeVatReport ? 'Add a valid 15-digit non-sample VAT TRN to mark this report as filed locally.' : undefined}
                onClick={async () => {
                  if ((v.status || '').toLowerCase() !== 'locked') return
                  const company = v.companyName ?? v.CompanyName ?? 'Company not configured'
                  const trn = v.vatTrn ?? v.VatTrn ?? 'Not provided'
                  if (!(await askConfirm({
                    title: 'Mark as filed locally?',
                    message: `This does not file with the FTA.\n\nCompany: ${company}\nVAT TRN: ${trn}\nPeriod: ${periodLabel}\nNet VAT payable: ${formatCurrency(netVatPayable)}`,
                    confirmLabel: 'Mark as filed',
                  }))) return
                  await runVatAction(async () => {
                    const res = await reportsAPI.submitVatReturnPeriod(v.periodId)
                    if (res?.success) { acknowledgeVatAction('Marked as filed locally'); toast.success('Marked as filed locally') }
                    else throw { response: { data: { message: res?.message || 'Submit failed' } } }
                    await fetchVatReturn(fromDate, toDate)
                  }, 'Submit failed')
                }}
                className="inline-flex items-center gap-1 px-3 py-2 border border-success text-success-fg rounded-md text-sm hover:bg-success-bg disabled:opacity-50"
              >
                <Send className="h-4 w-4" /> Mark as filed (local record)
              </button>
            </>
          )}
          <details className="relative [&_summary::-webkit-details-marker]:hidden">
            <summary className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-neutral-100 px-3.5 text-sm font-medium text-neutral-900 hover:bg-neutral-200 cursor-pointer list-none bg-primary-600 text-white hover:bg-primary-700"><Download className="h-4 w-4" aria-hidden="true" /> Export <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /></summary>
            <div className="absolute right-0 z-30 mt-2 flex w-56 flex-col rounded-xl bg-white p-1.5 shadow-lg ring-1 ring-black/5" onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}>
          <button
            type="button"
            onClick={async () => {
              await runVatAction(async () => {
                const blob = await reportsAPI.exportVatManagementExcel(v.periodId != null ? { periodId: v.periodId } : { from: fromDate, to: toDate })
                const url = window.URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `VAT-Management-${periodLabel.replace(/\s/g, '-')}.xlsx`
                a.click()
                window.URL.revokeObjectURL(url)
                acknowledgeVatAction('Excel export')
                toast.success('Excel exported')
              }, 'Excel export failed')
            }}
            className="flex w-full min-h-[40px] items-center gap-2 rounded-lg px-3 text-left text-sm text-neutral-800 hover:bg-neutral-100"
          >
            <Download className="h-4 w-4" /> Export Excel
          </button>
          <button
            type="button"
            onClick={async () => {
              trackVatEvent('ExportCsv', { periodFrom: fromDate, periodTo: toDate })
              await runVatAction(async () => {
                const blob = await reportsAPI.exportVatManagementCsv(v.periodId != null ? { periodId: v.periodId } : { from: fromDate, to: toDate })
                const url = window.URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `VAT-Management-${periodLabel.replace(/\s/g, '-')}.csv`
                a.click()
                window.URL.revokeObjectURL(url)
                acknowledgeVatAction('CSV export')
                toast.success('CSV exported')
              }, 'CSV export failed')
            }}
            className="flex w-full min-h-[40px] items-center gap-2 rounded-lg px-3 text-left text-sm text-neutral-800 hover:bg-neutral-100"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
          <button
            type="button"
            onClick={async () => {
              await runVatAction(async () => {
                const blob = await reportsAPI.exportVatManagementPdf(v.periodId != null
                  ? { periodId: v.periodId }
                  : { from: fromDate, to: toDate })
                const url = window.URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `VAT-Management-${periodLabel.replace(/\s/g, '-')}.pdf`
                a.click()
                window.URL.revokeObjectURL(url)
                acknowledgeVatAction('PDF export')
                toast.success('Management PDF exported')
              }, 'PDF export failed')
            }}
            className="flex w-full min-h-[40px] items-center gap-2 rounded-lg px-3 text-left text-sm text-neutral-800 hover:bg-neutral-100"
          >
            <Download className="h-4 w-4" /> Export PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex w-full min-h-[40px] items-center gap-2 rounded-lg px-3 text-left text-sm text-neutral-800 hover:bg-neutral-100"
          >
            Print / PDF
          </button>
            </div>
          </details>
        </div>

      )}
      </div>
      {actionAcknowledgement && (
        <div role="status" className="rounded-sm border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{actionAcknowledgement.action} complete</p>
              <p>{actionAcknowledgement.actor} · {actionAcknowledgement.when} · {actionAcknowledgement.period} · Net VAT payable {formatCurrency(actionAcknowledgement.net)} · Ref {actionAcknowledgement.reference}</p>
            </div>
            <button type="button" className="min-h-[44px] rounded border border-green-700 px-3 py-2 font-medium" onClick={async () => {
              await runVatAction(async () => {
                const blob = await reportsAPI.exportVatManagementPdf(v?.periodId != null ? { periodId: v.periodId } : { from: fromDate, to: toDate })
                const url = window.URL.createObjectURL(blob)
                const a = document.createElement('a'); a.href = url; a.download = `VAT-Management-${periodLabel.replace(/\s/g, '-')}.pdf`; a.click(); window.URL.revokeObjectURL(url)
                acknowledgeVatAction('PDF export')
              }, 'PDF export failed')
            }}>Download PDF</button>
          </div>
        </div>
      )}
      {actionError && (
        <div role="alert" className="rounded-sm border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">VAT action failed</p>
              <p>{actionError.message}</p>
              {actionError.correlationId && <p className="mt-1 font-mono">Reference ID: {actionError.correlationId}</p>}
            </div>
            <div className="flex items-center gap-2">
              {actionError.correlationId && <button type="button" className="min-h-[44px] rounded border border-red-700 px-3 py-2 font-medium" onClick={async () => {
                try {
                  await copyText(actionError.correlationId)
                  setCopiedCorrelationId(true)
                  window.setTimeout(() => setCopiedCorrelationId(false), 1800)
                } catch (_) { /* Clipboard permissions may be unavailable. */ }
              }}>{copiedCorrelationId ? 'Copied' : 'Copy reference ID'}</button>}
              <button type="button" className="min-h-[44px] rounded bg-red-800 px-3 py-2 font-medium text-white" onClick={actionError.retry}>Retry</button>
            </div>
          </div>
        </div>
      )}

      {/* Reporting period: one card with the period picker, custom dates and the report status */}
      <section className="rounded-2xl bg-white p-4 sm:p-5" aria-label="Reporting period">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-neutral-900">Reporting period <span className="font-normal text-neutral-500">· {periodLabel}{fromDate && toDate ? ` · ${fmtDay(fromDate)} – ${fmtDay(toDate)}` : ''}</span></h2>
          {v && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
              {(v.status || '').toLowerCase() === 'locked' && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">Locked</span>}
              {(v.status || '').toLowerCase() === 'submitted' && <span className="rounded-full bg-green-50 px-2.5 py-1 text-green-700">Filed locally</span>}
              {issues.length === 0
                ? <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2.5 py-1 text-green-700"><CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />Figures checked</span>
                : <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">{issues.length} check{issues.length === 1 ? '' : 's'} to review</span>}
              {!canFreezeVatReport && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800" title="The figures can be checked without a TRN, but you need a valid 15-digit VAT TRN to freeze or file this report.">No VAT TRN: add it in Settings to freeze or file</span>}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
          <select
            aria-label="Year"
            value={year}
            onChange={(e) => setYear(parseInt(e.target.value, 10))}
            className="h-9 shrink-0 rounded-full border-0 bg-[rgba(118,118,128,0.12)] pl-3.5 pr-8 text-sm font-medium text-neutral-800"
          >
            {[2024, 2025, 2026, 2027].map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <div className="inline-flex shrink-0 rounded-xl bg-neutral-100 p-1 max-sm:flex max-sm:w-full max-sm:justify-between" role="radiogroup" aria-label="Period" onClickCapture={() => setCustomOpen(false)}>
          {[1, 2, 3, 4].map(q => (
            <button
              key={q}
              type="button"
              aria-pressed={activePreset === `Q${q}`}
              onClick={() => handlePeriodPreset(`Q${q}`)}
              className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg px-3.5 text-sm font-medium max-sm:px-2 transition-colors ${!customOpen && activePreset === `Q${q}` ? 'bg-white text-neutral-900 shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-neutral-600 hover:text-neutral-900'}`}
            >
              Q{q}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={activePreset === 'thisYear'}
            onClick={() => handlePeriodPreset('thisYear')}
            className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg px-3.5 text-sm font-medium max-sm:px-2 transition-colors ${!customOpen && activePreset === 'thisYear' ? 'bg-white text-neutral-900 shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-neutral-600 hover:text-neutral-900'}`}
          >
            Full year
          </button>
          <button
            type="button"
            aria-pressed={showCustom}
            onClick={() => setCustomOpen(true)}
            className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg px-3.5 text-sm font-medium max-sm:px-2 transition-colors ${showCustom ? 'bg-white text-neutral-900 shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-neutral-600 hover:text-neutral-900'}`}
          >
            Custom
          </button>
          </div>
        </div>
        {showCustom && (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:flex sm:flex-wrap" aria-label="Custom dates">
          <input aria-label="Date"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            onBlur={handleFromToChange}
            className="h-10 min-w-0 rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm"
          />
          <span className="text-sm text-neutral-500">to</span>
          <input aria-label="Date"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            onBlur={handleFromToChange}
            className="h-10 min-w-0 rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3 text-sm"
          />
          <div className="col-span-3 flex gap-2">
            <button
              type="button"
              onClick={handleCustomApply}
              className="inline-flex min-h-[36px] items-center rounded-full bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700"
            >
              Apply
            </button>
            {fromDate && toDate && (
              <button
                type="button"
                onClick={() => fetchVatReturn(fromDate, toDate)}
                disabled={loading}
                className="inline-flex min-h-[36px] items-center rounded-full bg-[rgba(118,118,128,0.12)] px-3.5 text-sm font-medium text-neutral-800 hover:bg-[rgba(118,118,128,0.2)] disabled:opacity-50"
                title="Refresh VAT data"
              >
                {loading ? 'Loading…' : 'Refresh'}
              </button>
            )}
          </div>
        </div>
        )}
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Q1–Q4 = Feb–Apr, May–Jul, Aug–Oct, Nov–Jan. Use a full quarter or full year range.
        </p>
        {loadError && (
          <p className="mt-3 text-sm text-error-fg">
            VAT data could not be loaded. Check your connection and period.
          </p>
        )}
      </section>

      {refreshNote && (
        <p role="status" className="mb-3 rounded-sm border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-800">{refreshNote}</p>
      )}
      {loading && vatReturn && (
        <p role="status" className="mb-3 text-sm text-neutral-500">Updating VAT figures for {fromDate} to {toDate}…</p>
      )}
      {loading && !vatReturn ? (
        <LoadingCard message="Loading VAT return..." />
      ) : loadError === 'access' ? (
        <div className="py-12 text-center">
          <div className="max-w-md mx-auto rounded-lg border border-warning-border bg-warning-bg p-6">
            <p className="text-warning-fg font-medium">You don&apos;t have access to VAT Return</p>
            <p className="mt-2 text-sm text-warning-fg">This report is for Admin, Owner, or Manager.</p>
          </div>
        </div>
      ) : loadError && typeof loadError === 'object' ? (
        <div className="py-12 text-center">
          <div className="max-w-md mx-auto rounded-lg border border-error-border bg-error-bg p-6">
            <p className="text-red-800 font-medium">Error loading VAT return</p>
            <p className="mt-2 text-sm text-error-fg">{loadError.message}</p>
            {loadError.status != null && (
              <p className="mt-1 text-xs text-error-fg font-mono">HTTP {loadError.status}</p>
            )}
            {loadError.correlationId && (
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-error-fg">
                <span className="font-mono">Reference ID: {loadError.correlationId}</span>
                <button
                  type="button"
                  className="min-h-11 rounded border border-red-300 px-3 py-2 font-medium hover:bg-red-100"
                  onClick={async () => {
                    try {
                      await copyText(loadError.correlationId)
                      setCopiedCorrelationId(true)
                    } catch {
                      setCopiedCorrelationId(false)
                    }
                  }}
                >
                  {copiedCorrelationId ? 'Copied' : 'Copy reference ID'}
                </button>
              </div>
            )}
            {loadError.url && (
              <p className="mt-1 text-xs text-error-fg font-mono break-all" title={loadError.url}>{loadError.url}</p>
            )}
            {(loadError.errors && loadError.errors.length > 0) && (
              <p className="mt-2 text-xs text-error-fg font-mono">Details: {loadError.errors[0]}</p>
            )}
            <button
              type="button"
              onClick={() => fetchVatReturn(fromDate, toDate)}
              className="mt-4 px-4 py-2 bg-red-100 text-red-800 rounded-md text-sm hover:bg-red-200"
            >
              Try again
            </button>
          </div>
        </div>
      ) : !vatReturn ? (
        <div className="py-12 text-center bg-white rounded-lg border border-neutral-200">
          <p className="text-neutral-500">No VAT data for this period. Set date range or quarter/year and load.</p>
          <button
            type="button"
            onClick={() => fromDate && toDate && fetchVatReturn(fromDate, toDate)}
            className="mt-4 px-4 py-2 border border-neutral-300 rounded-md text-sm text-neutral-700 hover:bg-neutral-50"
          >
            Refresh / Load report
          </button>
        </div>
      ) : (
        <>
          {/* Key figures first: what you collected, what you can reclaim, what you owe and by when */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr]" aria-label="VAT for this period">
            <div className="rounded-2xl bg-white p-4 sm:p-5">
              <p className="text-[13px] font-medium text-success-fg">Output VAT <span className="font-normal text-neutral-500">· on sales</span></p>
              <p className="mt-1 text-[22px] sm:text-[19px] lg:text-[22px] font-bold tabular-nums tracking-[-0.01em] text-neutral-900">{moneyText(formatCurrency(standardOutputVat))}</p>
            </div>
            <div className="rounded-2xl bg-white p-4 sm:p-5">
              <p className="text-[13px] font-medium text-[#0E7C86]">Input VAT <span className="font-normal text-neutral-500">· on costs</span></p>
              <p className="mt-1 text-[22px] sm:text-[19px] lg:text-[22px] font-bold tabular-nums tracking-[-0.01em] text-neutral-900">{moneyText(formatCurrency(recoverableInputVat))}</p>
            </div>
            <div className="order-first rounded-2xl bg-white p-4 sm:col-span-2 sm:p-5 lg:col-span-1 ring-1 ring-inset ring-black/[0.04]">
              <p className="text-[13px] font-medium text-neutral-500">Net VAT {netVatPayable >= 0 ? 'to pay' : 'to reclaim'}</p>
              <p className={`mt-1 text-[30px] lg:text-[34px] font-bold tabular-nums tracking-[-0.02em] ${daysUntilDue != null && daysUntilDue <= 0 && netVatPayable > 0 ? 'text-error-fg' : netVatPayable < 0 ? 'text-success-fg' : 'text-neutral-900'}`}><Money value={Math.abs(netVatPayable)} /></p>
              <p className="mt-0.5 text-xs text-neutral-500">
                {v?.dueDate ? <>Due {new Date(v.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</> : 'Due date not set'}
                {daysUntilDue != null && daysUntilDue <= 0 && <span className="font-medium text-error-fg"> · overdue</span>}
                {daysUntilDue != null && daysUntilDue > 0 && <> · {daysUntilDue} days left</>}
              </p>
            </div>
          </section>
          {/* SYS001 calculation error banner */}
          {hasSys001 && (
            <div className="rounded-sm border border-neutral-200 bg-white p-4 flex items-start gap-2">
              <AlertTriangle className="h-5 w-5 text-error-fg flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-red-800">Calculation error — partial data shown.</p>
                <p className="text-sm text-error-fg mt-1">{issues.find(i => i.ruleId === 'SYS001')?.message}</p>
              </div>
            </div>
          )}

          {/* Validation issues – compact: group by rule so we don't use huge space for repeated messages */}
          {blocking.length > 0 && !hasSys001 && (() => {
            const grouped = blocking.reduce((acc, i) => {
              const key = `${i.ruleId || 'other'}|${i.message || ''}`
              if (!acc[key]) acc[key] = { ruleId: i.ruleId, message: i.message, count: 0 }
              acc[key].count++
              return acc
            }, {})
            const groups = Object.values(grouped)
            return (
            <div className="rounded-sm border border-neutral-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-red-800">
                  {blocking.length} blocking issue{blocking.length !== 1 ? 's' : ''} — resolve before locking period.
                </p>
                <div className="flex items-center gap-2">
                  {hasV002 && isAdminOrOwner(user) && (
                    <button
                      type="button"
                      onClick={handleBackfillVatScenario}
                      disabled={backfilling}
                      className="px-3 py-1.5 bg-error text-white text-sm font-medium rounded-md hover:bg-red-700 disabled:opacity-50"
                    >
                      {backfilling ? 'Fixing…' : 'Fix missing VatScenario'}
                    </button>
                  )}
                  <button type="button" onClick={() => setValidationExpanded(!validationExpanded)} className="text-error-fg text-xs font-medium">
                    {validationExpanded ? 'Hide details' : 'Show details'}
                  </button>
                </div>
              </div>
              {validationExpanded && (
                <ul className="mt-2 space-y-1 text-sm text-error-fg">
                  {groups.map((g, idx) => (
                    <li key={idx} className="flex items-baseline gap-2">
                      <span className="font-medium text-red-800">{g.ruleId}</span>
                      <span>{g.count > 1 ? `(${g.count})` : ''} {g.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            )
          })()}
          {issues.length > 0 && blocking.length === 0 && !hasSys001 && (
            <div className="rounded-sm border border-neutral-200 bg-white p-4 text-sm text-neutral-800">
              <span className="font-medium">Warnings:</span>
              <ul className="mt-1 list-disc list-inside space-y-0.5">
                {issues.slice(0, 5).map((i, idx) => (
                  <li key={idx}>{i.message}</li>
                ))}
                {issues.length > 5 && (
                  <li className="text-warning-fg">…and {issues.length - 5} more</li>
                )}
              </ul>
            </div>
          )}
          {false && issues.length === 0 && v && (
            <div className="rounded-xl bg-green-50 px-4 py-2.5 flex items-center gap-2">
              <CheckCircle className="h-4 w-4 text-success-fg" aria-hidden="true" />
              <p className="text-sm text-green-800 font-medium">All validation checks passed</p>
            </div>
          )}

          {/* No transactions info – actionable message and period clarity */}
          {v && !outputLines.length && !inputLines.length && (
            <div className="rounded-md border border-primary-200 bg-primary-50 p-4 text-sm text-primary-800">
              <p className="font-medium">No transactions in this period.</p>
              <p className="mt-1 text-primary-700">Showing: {fromDate} – {toDate}. If you have sales/expenses in another year, pick <strong>This Year</strong> for that year and click <strong>Refresh</strong>. Report totals remain zero until the period includes your transaction dates.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await reportsAPI.getVatReturnSuggestPeriod()
                      const d = res?.data?.data ?? res?.data
                      if (d?.from && d?.to) {
                        setFromDate(d.from)
                        setToDate(d.to)
                        setSearchParams({ from: d.from, to: d.to })
                        if (d.label && /^Q\d-\d{4}$/.test(d.label)) {
                          const [, q, y] = d.label.match(/Q(\d)-(\d{4})/)
                          setQuarter(parseInt(q, 10))
                          setYear(parseInt(y, 10))
                        } else if (d.label && /^\d{4}$/.test(d.label)) {
                          setYear(parseInt(d.label, 10))
                        }
                        fetchVatReturn(d.from, d.to)
                        toast.success(`Loaded ${d.label || `${d.from} to ${d.to}`}`)
                      } else toast.error('Could not suggest period')
                    } catch (err) {
                      toast.error(err?.response?.data?.message || 'Failed to load period')
                    }
                  }}
                  className="px-3 py-1.5 bg-primary-600 text-white text-sm font-medium rounded-md hover:bg-primary-700"
                >
                  Load period where I have data
                </button>
                <button
                  type="button"
                  onClick={() => handlePeriodPreset('thisYear')}
                  className="px-3 py-1.5 border border-primary-600 text-primary-700 text-sm font-medium rounded-md hover:bg-primary-50"
                >
                  Load This Year ({year || new Date().getFullYear()})
                </button>
                {(year || new Date().getFullYear()) >= 2025 && (
                  <button
                    type="button"
                    onClick={() => {
                      const prevYear = (year || new Date().getFullYear()) - 1
                      const from = `${prevYear}-01-01`
                      const to = `${prevYear}-12-31`
                      setFromDate(from)
                      setToDate(to)
                      setYear(prevYear)
                      setSearchParams({ from, to })
                      fetchVatReturn(from, to)
                    }}
                    className="px-3 py-1.5 border border-primary-600 text-primary-700 text-sm font-medium rounded-md hover:bg-primary-50"
                  >
                    Try previous year ({(year || new Date().getFullYear()) - 1})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Hint when Total Sales is 0: suggest the year that contains the out-of-period invoice dates */}
          {v && standardOutputNet === 0 && standardOutputVat === 0 && (
            <div className="rounded-sm border border-neutral-200 bg-white p-4 text-sm text-neutral-800">
              <p className="font-medium">Total Sales is 0.00 for this period ({fromDate} – {toDate}).</p>
              <p className="mt-1 text-warning-fg">VAT only includes invoices whose <strong>invoice date</strong> falls in this range. If your dashboard shows sales for other dates, pick a period that includes those dates.</p>
              {issues.some(i => (i.message || '').toLowerCase().includes('outside')) && (() => {
                const dateMatch = issues.find(i => (i.message || '').match(/\d{4}-\d{2}-\d{2}/))
                const fullMatch = dateMatch?.message?.match(/(\d{4})-(\d{2})-(\d{2})/)
                const invYear = fullMatch ? parseInt(fullMatch[1], 10) : null
                const invMonth = fullMatch ? parseInt(fullMatch[2], 10) : null
                const y = (Number.isInteger(invYear) && invYear >= 2020 && invYear <= 2030) ? invYear : (year || new Date().getFullYear())
                // Infer FTA quarter from invoice month: Feb-Apr=Q1, May-Jul=Q2, Aug-Oct=Q3, Nov-Jan=Q4
                let ftaQ = null
                let ftaY = y
                if (Number.isInteger(invMonth) && invMonth >= 1 && invMonth <= 12) {
                  if (invMonth >= 2 && invMonth <= 4) { ftaQ = 1; ftaY = invYear }
                  else if (invMonth >= 5 && invMonth <= 7) { ftaQ = 2; ftaY = invYear }
                  else if (invMonth >= 8 && invMonth <= 10) { ftaQ = 3; ftaY = invYear }
                  else if (invMonth === 11 || invMonth === 12) { ftaQ = 4; ftaY = invYear + 1 }
                  else if (invMonth === 1) { ftaQ = 4; ftaY = invYear }
                }
                const ftaRange = ftaQ ? quarterToRangeFta(ftaQ, ftaY) : null
                return (
                  <>
                    <p className="mt-2 text-warning-fg">To include those invoices, choose a period that contains their dates.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ftaRange && (
                        <button
                          type="button"
                          onClick={() => {
                            setFromDate(ftaRange.from)
                            setToDate(ftaRange.to)
                            setQuarter(ftaQ)
                            setYear(ftaY)
                            setSearchParams({ from: ftaRange.from, to: ftaRange.to })
                            fetchVatReturn(ftaRange.from, ftaRange.to)
                          }}
                          className="text-warning-fg font-semibold underline hover:no-underline"
                        >
                          Try: Q{ftaQ} {ftaY} ({ftaRange.from} – {ftaRange.to})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const from = `${y}-01-01`
                          const to = `${y}-12-31`
                          setFromDate(from)
                          setToDate(to)
                          setYear(y)
                          setSearchParams({ from, to })
                          fetchVatReturn(from, to)
                        }}
                        className="text-warning-fg font-semibold underline hover:no-underline"
                      >
                        Or: This Year ({y})
                      </button>
                    </div>
                  </>
                )
              })()}
              {!issues.some(i => (i.message || '').toLowerCase().includes('outside')) && (
                <p className="mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      const y = year || new Date().getFullYear()
                      const from = `${y}-01-01`
                      const to = `${y}-12-31`
                      setFromDate(from)
                      setToDate(to)
                      setSearchParams({ from, to })
                      fetchVatReturn(from, to)
                    }}
                    className="text-warning-fg font-semibold underline hover:no-underline"
                  >
                    Suggest period: This Year ({year || new Date().getFullYear()})
                  </button>
                </p>
              )}
            </div>
          )}

          {/* VAT Tracking Panel – tab status, values, workflow */}
          {trackingExpanded && (
            <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2 mb-3">
                <Activity className="h-4 w-4 text-primary-600" /> VAT Tracking & Workflow
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
                <div className={`p-2 rounded border ${standardOutputNet > 0 || standardOutputVat > 0 ? 'bg-success-bg border-success-border' : 'bg-warning-bg border-warning-border'}`}>
                  <p className="text-xs font-medium text-slate-600">Overview / Sales</p>
                  <p className="text-sm font-bold text-slate-800">{formatCurrency(standardOutputNet)} / {formatCurrency(standardOutputVat)}</p>
                  <span className={`inline-block mt-1 px-1.5 py-0.5 rounded text-xs ${standardOutputVat > 0 ? 'bg-green-200 text-green-800' : 'bg-warning-bg text-warning-fg'}`}>
                    {standardOutputVat > 0 ? 'OK' : 'Zero'}
                  </span>
                </div>
                <div className={`p-2 rounded border ${totalPurchasesVat > 0 ? 'bg-success-bg border-success-border' : 'bg-warning-bg border-warning-border'}`}>
                  <p className="text-xs font-medium text-slate-600">Purchases</p>
                  <p className="text-sm font-bold text-slate-800">{formatCurrency(totalPurchasesVat)}</p>
                  <span className={`inline-block mt-1 px-1.5 py-0.5 rounded text-xs ${totalPurchasesVat > 0 ? 'bg-green-200 text-green-800' : 'bg-warning-bg text-warning-fg'}`}>
                    {totalPurchasesVat > 0 ? 'OK' : purchaseCountInPeriod > 0 ? 'Action' : 'Zero'}
                  </span>
                </div>
                <div className={`p-2 rounded border ${totalExpensesVat > 0 ? 'bg-success-bg border-success-border' : 'bg-warning-bg border-warning-border'}`}>
                  <p className="text-xs font-medium text-slate-600">Expenses</p>
                  <p className="text-sm font-bold text-slate-800">{formatCurrency(totalExpensesVat)}</p>
                  <span className={`inline-block mt-1 px-1.5 py-0.5 rounded text-xs ${totalExpensesVat > 0 ? 'bg-green-200 text-green-800' : 'bg-warning-bg text-warning-fg'}`}>
                    {totalExpensesVat > 0 ? 'OK' : expenseCountInPeriod > 0 ? 'Action' : 'Zero'}
                  </span>
                </div>
                <div className={`p-2 rounded border ${recoverableInputVat > 0 ? 'bg-success-bg border-success-border' : 'bg-warning-bg border-warning-border'}`}>
                  <p className="text-xs font-medium text-slate-600">Box 12 (Input VAT)</p>
                  <p className="text-sm font-bold text-slate-800">{formatCurrency(recoverableInputVat)}</p>
                  <span className={`inline-block mt-1 px-1.5 py-0.5 rounded text-xs ${recoverableInputVat > 0 ? 'bg-green-200 text-green-800' : 'bg-warning-bg text-warning-fg'}`}>
                    {recoverableInputVat > 0 ? 'OK' : 'Zero'}
                  </span>
                </div>
              </div>
              <div className="text-xs text-slate-600 mb-3">Workflow — fix zero values:</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => { navigate('/purchases'); trackVatEvent('WorkflowClick', { step: 'purchases', target: '/purchases' }) }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-300 rounded text-sm hover:bg-slate-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Purchases
                </button>
                <button
                  type="button"
                  onClick={() => { navigate('/expenses'); trackVatEvent('WorkflowClick', { step: 'expenses', target: '/expenses' }) }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-300 rounded text-sm hover:bg-slate-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Expenses
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!fromDate || !toDate) { toast.error('Set From/To dates first'); return }
                    trackVatEvent('WorkflowClick', { step: 'refresh', target: 'fetchVatReturn' })
                    await fetchVatReturn(fromDate, toDate)
                    toast.success('Refreshed')
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-primary-100 border border-primary-300 rounded text-sm text-primary-800 hover:bg-primary-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh
                </button>
                <span className="text-xs text-slate-500 self-center ml-1">Mark ITC on Purchases/Expenses, then Refresh.</span>
              </div>
              {(purchasesExcludedReasons || expensesExcludedReasons) && (
                <p className="mt-2 text-xs text-warning-fg">
                  {[purchasesExcludedReasons?.TaxClaimableNo && `${purchasesExcludedReasons.TaxClaimableNo} ${purchasesExcludedReasons.TaxClaimableNo === 1 ? 'purchase' : 'purchases'} not tax claimable`, purchasesExcludedReasons?.VatZero && `${purchasesExcludedReasons.VatZero} with zero VAT`, expensesExcludedReasons?.TaxClaimableNo && `${expensesExcludedReasons.TaxClaimableNo} ${expensesExcludedReasons.TaxClaimableNo === 1 ? 'expense' : 'expenses'} not tax claimable`].filter(Boolean).join('; ')}
                </p>
              )}
            </div>
          )}

          {/* Content tabs: they switch the detail below, so they sit on top of it as underline tabs (select on phones). */}
          <div className="mt-1 rounded-t-2xl bg-white px-2 pt-1 sm:px-3 border-b border-neutral-200">
            <label className="block sm:hidden">
              <span className="sr-only">VAT section</span>
              <select
                value={activeTab}
                onChange={(event) => setActiveTab(event.target.value)}
                className="my-2 min-h-[40px] w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm font-semibold text-neutral-800"
              >
                {vatTabs.map(tab => <option key={tab.id} value={tab.id}>{tab.label}</option>)}
              </select>
            </label>
            <nav className="hidden flex-wrap gap-x-1 sm:flex" aria-label="VAT tabs" role="tablist">
              {vatTabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative -mb-px min-h-[44px] whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                    activeTab === tab.id
                      ? 'border-primary-600 text-primary-700'
                      : 'border-transparent text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          {/* VAT Return Summary – always rendered for print from any tab; visible in flow when Overview active */}
          <div
            className={`vat-return-print-area !mt-0 bg-white rounded-b-2xl overflow-hidden ${activeTab !== 'overview' ? 'hidden' : ''}`}
          >
            <div className="p-4">
              <h2 className="text-lg font-semibold text-neutral-900 mb-1">Management summary</h2>
              <p className="text-sm font-medium">{v?.companyName ?? v?.CompanyName ?? 'Company'} · TRN: {v?.vatTrn ?? v?.VatTrn ?? 'Not provided'} · {v?.trnStatus ?? v?.TrnStatus ?? 'Registration unverified'}</p>
              {(v?.warnings ?? v?.Warnings ?? []).map((warning, index) => (
                <p key={index} className="mt-2 rounded border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-800">{warning}</p>
              ))}
              <p className="text-xs text-neutral-500 mb-4">Period: {periodLabel} ({fmtDay(fromDate)} – {fmtDay(toDate)})</p>
              <div className="mb-4 hidden grid-cols-1 gap-3 sm:grid-cols-3 print:grid">
                <div className="rounded-lg border bg-white p-3"><p className="text-xs text-neutral-500">Output VAT</p><p className="text-xl font-semibold">{formatCurrency(standardOutputVat)}</p></div>
                <div className="rounded-lg border bg-white p-3"><p className="text-xs text-neutral-500">Input VAT</p><p className="text-xl font-semibold">{formatCurrency(recoverableInputVat)}</p></div>
                <div className="rounded-lg border bg-white p-3"><p className="text-xs text-neutral-500">Net VAT payable</p><p className="text-xl font-semibold">{formatCurrency(netVatPayable)}</p></div>
              </div>
              {!outputLines.length && !inputLines.length && !creditNoteLines.length && (
                <p className="text-neutral-600 py-4 rounded-lg bg-neutral-50 border border-neutral-200 px-4 mb-4">No data for this period.</p>
              )}
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm border border-neutral-200 rounded-lg max-sm:text-[13px] max-sm:[&_td]:px-2 max-sm:[&_th]:px-2">
                  <thead>
                    <tr className="bg-neutral-50">
                      <th className="px-3 py-2 text-left font-medium text-neutral-700 border-b border-neutral-200 max-sm:hidden">S#</th>
                      <th className="px-3 py-2 text-left font-medium text-neutral-700 border-b border-neutral-200">Description</th>
                      <th className="px-3 py-2 text-right font-medium text-neutral-700 border-b border-neutral-200">Amount (AED)</th>
                      <th className="px-3 py-2 text-right font-medium text-neutral-700 border-b border-neutral-200">VAT (AED)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    <tr>
                      <td className="px-3 py-2 font-medium max-sm:hidden">1</td>
                      <td className="px-3 py-2 text-neutral-700">Standard-rated sales</td>
                      <td className="px-3 py-2 text-right font-medium"><Money value={standardOutputNet} /></td>
                      <td className="px-3 py-2 text-right font-medium"><Money value={standardOutputVat} /></td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-medium max-sm:hidden">2</td>
                      <td className="px-3 py-2 text-neutral-700">Total Purchase and Expense (net)</td>
                      <td className="px-3 py-2 text-right font-medium"><Money value={totalInputNet || totalPurchasesNet + totalExpensesNet} /></td>
                      <td className="px-3 py-2 text-right font-medium"><Money value={recoverableInputVat} /></td>
                    </tr>
                    <tr className="bg-neutral-50 font-semibold">
                      <td className="px-3 py-2 font-medium max-sm:hidden">3</td>
                      <td className="px-3 py-2 font-medium">Net VAT to Pay / Refundable</td>
                      <td className="px-3 py-2 text-right font-medium" colSpan="2">
                        <span className="font-bold text-text-primary">
                          <Money value={Math.abs(netVatPayable)} />
                          {netVatPayable >= 0 ? ' (Payable)' : ' (Receivable)'}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <VatProfitEstimateCard report={v} />
              <div className="mt-2 p-2 rounded bg-neutral-50 border border-neutral-200 text-xs text-neutral-700">
                <p className="font-medium text-neutral-800">Management report. Not an FTA filing.</p>
                <p className="mt-1">Summary amounts are returned by the server. Incomplete transaction detail is shown as a check warning and is never substituted into totals.</p>
              </div>
              {(v?.petroleumExcluded ?? 0) > 0 && (
                <p className="mt-3 text-xs text-warning-fg">Petroleum excluded: <Money value={v.petroleumExcluded} /></p>
              )}
            </div>
            <div className="hidden border-t border-neutral-200 bg-neutral-50 px-4 py-4 flex-wrap items-center justify-between gap-4 print:flex">
              <div>
                <p className="text-sm font-medium text-neutral-700">Net VAT {netVatPayable >= 0 ? 'payable' : 'receivable'}</p>
                <p className={`text-2xl font-bold mt-0.5 ${netVatPayable >= 0 ? 'text-error-fg' : 'text-success-fg'}`}>
                  <Money value={Math.abs(netVatPayable)} />
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-medium text-neutral-700">Estimated period deadline</p>
                <p className="text-lg font-semibold text-warning-fg mt-0.5">
                  {v?.dueDate ? new Date(v.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                </p>
                {daysUntilDue != null && daysUntilDue <= 0 && <p className="text-xs font-medium text-error-fg">Overdue</p>}
                {daysUntilDue != null && daysUntilDue > 0 && <p className="text-xs text-neutral-600">{daysUntilDue} days left</p>}
              </div>
            </div>
          </div>

          {activeTab === 'returnBoxes' && (
            <section className="!mt-0 rounded-b-2xl bg-white p-4" aria-label="Draft return boxes">
              <h2 className="font-semibold text-neutral-900">Return boxes (draft — not FTA mapping)</h2>
              <p className="my-2 rounded bg-warning-bg p-3 text-sm text-warning-fg">These legacy box fields are retained for compatibility. They are not an FTA filing projection.</p>
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {[["Box 1a", box1a], ["Box 1b", box1b], ["Box 2", box2], ["Box 3", box3], ["Box 9b", box9b], ["Box 12", box12], ["Box 13a", box13a], ["Box 13b", box13b]].map(([label, amount]) => (
                  <div key={label} className="flex justify-between rounded border p-3"><dt>{label}</dt><dd className="font-medium">{formatCurrency(amount)}</dd></div>
                ))}
              </dl>
            </section>
          )}

          {/* Transactions-related tabs – simple tables, no dashboards */}
          {activeTab === 'transactions' && (
            <div className="!mt-0 bg-white rounded-b-2xl p-4 space-y-4">
              <h2 className="text-[15px] font-semibold text-neutral-900">All VAT Transactions</h2>
              <p className="text-xs text-neutral-500 mb-2">Combined view of sales outputs and purchase/expense inputs used in this VAT period.</p>
              {!outputLines.length && !inputLines.length && (
                <p className="text-neutral-600 py-4 rounded-lg bg-neutral-50 border border-neutral-200 px-4">No data for this period.</p>
              )}
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm tabular-nums">
                  <thead>
                    <tr>
                      <th className="px-3 py-2.5 text-left">Type</th>
                      <th className="px-3 py-2.5 text-left">Reference</th>
                      <th className="px-3 py-2.5 text-left">Date</th>
                      <th className="px-3 py-2.5 text-right">Net</th>
                      <th className="px-3 py-2.5 text-right">VAT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outputLines.map((line, idx) => (
                      <tr key={`out-${idx}`} className="border-t">
                        <td className="px-3 py-2.5 text-neutral-700">Output</td>
                        <td className="px-3 py-2.5">{line.reference ?? line.Reference ?? ''}</td>
                        <td className="px-3 py-2.5">{(line.date ?? line.Date) && new Date(line.date ?? line.Date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(line.netAmount ?? line.NetAmount ?? 0)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(line.vatAmount ?? line.VatAmount ?? 0)}</td>
                      </tr>
                    ))}
                    {inputLines.map((line, idx) => (
                      <tr key={`in-${idx}`} className="border-t">
                        <td className="px-3 py-2.5 text-neutral-700">Input</td>
                        <td className="px-3 py-2.5">{line.reference ?? line.Reference ?? ''}</td>
                        <td className="px-3 py-2.5">{(line.date ?? line.Date) && new Date(line.date ?? line.Date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(line.netAmount ?? line.NetAmount ?? 0)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(line.vatAmount ?? line.VatAmount ?? line.claimableVat ?? line.ClaimableVat ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'sales' && (
            <div className="!mt-0 bg-white rounded-b-2xl p-4">
              <h2 className="text-[15px] font-semibold text-neutral-900">Sales Invoices (Output VAT)</h2>
              {salesLinesForTotal.length === 0 && (
                <p className="mt-2 text-neutral-600 py-4 rounded-lg bg-neutral-50 border border-neutral-200 px-4">No data for this period.</p>
              )}
              <div className="overflow-x-auto mt-2">
                <table className="min-w-full text-sm tabular-nums">
                  <thead>
                    <tr>
                      <th className="px-3 py-2.5 text-left">Invoice</th>
                      <th className="px-3 py-2.5 text-left">Customer</th>
                      <th className="px-3 py-2.5 text-left">Scenario</th>
                      <th className="px-3 py-2.5 text-right">Net</th>
                      <th className="px-3 py-2.5 text-right">VAT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outputLines
                      .filter(line => ((line.vatScenario ?? line.VatScenario) || '').toLowerCase() !== 'exempt')
                      .map((line, idx) => (
                        <tr key={idx} className="border-t">
                          <td className="px-3 py-2.5">{line.reference ?? line.Reference ?? ''}</td>
                          <td className="px-3 py-2.5">{line.customerName ?? line.CustomerName ?? ''}</td>
                          <td className="px-3 py-2.5">{line.vatScenario ?? line.VatScenario ?? ''}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(line.netAmount ?? line.NetAmount ?? 0)}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(line.vatAmount ?? line.VatAmount ?? 0)}</td>
                        </tr>
                      ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-neutral-300 bg-neutral-100 font-semibold">
                      <td className="px-2 py-2" colSpan={3}>Total</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalSalesNet)}</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalSalesVat)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'purchases' && (
            <div className="!mt-0 bg-white rounded-b-2xl p-4">
              <h2 className="text-[15px] font-semibold text-neutral-900">Purchases (Input VAT)</h2>
              {purchaseLines.length === 0 && (
                <>
                  <p className="mt-2 text-neutral-600 py-4 rounded-lg bg-neutral-50 border border-neutral-200 px-4">No data for this period.</p>
                  <p className="mt-2 text-xs text-neutral-600">Only purchases in this period with <strong>Tax claimable</strong> and VAT &gt; 0 appear. Check that purchase dates fall in {fromDate} – {toDate} and that items are marked tax claimable on the Purchases page.</p>
                  {purchaseCountInPeriod > 0 && purchasesExcludedReasons && Object.keys(purchasesExcludedReasons).length > 0 && (
                    <p className="mt-2 text-xs text-warning-fg bg-warning-bg border border-warning-border rounded-md px-3 py-2">
                      {purchaseCountInPeriod} purchase(s) in this period: {[
                        purchasesExcludedReasons.TaxClaimableNo > 0 && `${purchasesExcludedReasons.TaxClaimableNo} not marked Tax claimable`,
                        purchasesExcludedReasons.VatZero > 0 && `${purchasesExcludedReasons.VatZero} with zero VAT`
                      ].filter(Boolean).join('; ')}. Edit on the <strong>Purchases</strong> page (set ITC = Yes).
                    </p>
                  )}
                </>
              )}
              <div className="overflow-x-auto mt-2">
                <table className="min-w-full text-sm tabular-nums">
                  <thead>
                    <tr>
                      <th className="px-3 py-2.5 text-left">Bill</th>
                      <th className="px-3 py-2.5 text-left">Supplier</th>
                      <th className="px-3 py-2.5 text-left">Tax Type</th>
                      <th className="px-3 py-2.5 text-right">Net</th>
                      <th className="px-3 py-2.5 text-right">Claimable VAT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseLines.map((line, idx) => (
                        <tr key={idx} className="border-t">
                          <td className="px-3 py-2.5">{line.reference ?? line.Reference ?? ''}</td>
                          <td className="px-3 py-2.5">{line.supplierName ?? line.SupplierName ?? ''}</td>
                          <td className="px-3 py-2.5">{line.taxType ?? line.TaxType ?? ''}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(line.netAmount ?? line.NetAmount ?? 0)}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(line.claimableVat ?? line.ClaimableVat ?? 0)}</td>
                        </tr>
                      ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-neutral-300 bg-neutral-100 font-semibold">
                      <td className="px-2 py-2" colSpan={3}>Total</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalPurchasesNet)}</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalPurchasesVat)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'expenses' && (
            <div className="!mt-0 bg-white rounded-b-2xl p-4">
              <h2 className="text-[15px] font-semibold text-neutral-900">Expenses (Input VAT)</h2>
              {expenseLines.length === 0 && (
                <>
                  <p className="mt-2 text-neutral-600 py-4 rounded-lg bg-neutral-50 border border-neutral-200 px-4">No claimable expenses found for this period.</p>
                </>
              )}
              {expenseCountInPeriod > 0 && (
                <div className="mt-3 bg-primary-50 border border-primary-200 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold text-primary-900">
                      {expenseCountInPeriod} {expenseCountInPeriod === 1 ? 'expense' : 'expenses'} in this period
                    </h3>
                    <a
                      href={`/expenses?from=${fromDate}&to=${toDate}`}
                      className="text-xs font-medium text-primary-700 hover:text-primary-900 underline"
                    >
                      View in Expenses page →
                    </a>
                  </div>
                  {expensesExcludedReasons && Object.keys(expensesExcludedReasons).length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
                      {expensesExcludedReasons.TaxClaimableNo > 0 && (
                        <div className="flex items-center gap-2 bg-white rounded px-3 py-2 border border-error-border">
                          <span className="w-6 h-6 rounded-full bg-red-100 text-error-fg flex items-center justify-center text-xs font-bold">{expensesExcludedReasons.TaxClaimableNo}</span>
                          <div>
                            <p className="text-xs font-medium text-red-800">Not Tax Claimable</p>
                            <p className="text-micro text-error-fg">Mark as ITC on Expenses page</p>
                          </div>
                        </div>
                      )}
                      {expensesExcludedReasons.ClaimableZero > 0 && (
                        <div className="flex items-center gap-2 bg-white rounded px-3 py-2 border border-warning-border">
                          <span className="w-6 h-6 rounded-full bg-warning-bg text-warning-fg flex items-center justify-center text-xs font-bold">{expensesExcludedReasons.ClaimableZero}</span>
                          <div>
                            <p className="text-xs font-medium text-warning-fg">Zero Claimable VAT</p>
                            <p className="text-micro text-warning-fg">Enable VAT on these expenses</p>
                          </div>
                        </div>
                      )}
                      {expensesExcludedReasons.Petroleum > 0 && (
                        <div className="flex items-center gap-2 bg-white rounded px-3 py-2 border border-neutral-200">
                          <span className="w-6 h-6 rounded-full bg-neutral-100 text-neutral-700 flex items-center justify-center text-xs font-bold">{expensesExcludedReasons.Petroleum}</span>
                          <div>
                            <p className="text-xs font-medium text-neutral-800">Petroleum</p>
                            <p className="text-micro text-neutral-600">Excluded from recoverable input VAT by the current rule</p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {expenseLines.length > 0 && (
                    <p className="mt-2 text-xs text-success-fg">
                      <strong>{expenseLines.length}</strong> {expenseLines.length === 1 ? 'expense' : 'expenses'} included in VAT Return calculation.
                    </p>
                  )}
                </div>
              )}
              <div className="overflow-x-auto mt-2">
                <table className="min-w-full text-sm tabular-nums">
                  <thead>
                    <tr>
                      <th className="px-3 py-2.5 text-left">Expense</th>
                      <th className="px-3 py-2.5 text-left">Category</th>
                      <th className="px-3 py-2.5 text-left">Tax Type</th>
                      <th className="px-3 py-2.5 text-right">Net</th>
                      <th className="px-3 py-2.5 text-right">Claimable VAT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inputLines
                      .filter(line => (line.type ?? line.Type) === 'Expense')
                      .map((line, idx) => (
                        <tr key={idx} className="border-t">
                          <td className="px-3 py-2.5">{line.reference ?? line.Reference ?? ''}</td>
                          <td className="px-3 py-2.5">{line.categoryName ?? line.CategoryName ?? ''}</td>
                          <td className="px-3 py-2.5">{line.taxType ?? line.TaxType ?? ''}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(line.netAmount ?? line.NetAmount ?? 0)}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(line.claimableVat ?? line.ClaimableVat ?? 0)}</td>
                        </tr>
                      ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-neutral-300 bg-neutral-100 font-semibold">
                      <td className="px-2 py-2" colSpan={3}>Total</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalExpensesNet)}</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalExpensesVat)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'creditNotes' && (
            <div className="!mt-0 bg-white rounded-b-2xl p-4">
              <h2 className="text-[15px] font-semibold text-neutral-900">Credit Notes (Sales & Purchases)</h2>
              {creditNoteLines.length === 0 && (
                <p className="mt-2 text-neutral-600 py-4 rounded-lg bg-neutral-50 border border-neutral-200 px-4">No data for this period.</p>
              )}
              <div className="overflow-x-auto mt-2">
                <table className="min-w-full text-sm tabular-nums">
                  <thead>
                    <tr>
                      <th className="px-3 py-2.5 text-left">Reference</th>
                      <th className="px-3 py-2.5 text-left">Side</th>
                      <th className="px-3 py-2.5 text-left">Date</th>
                      <th className="px-3 py-2.5 text-right">Net</th>
                      <th className="px-3 py-2.5 text-right">VAT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {creditNoteLines.map((line, idx) => (
                      <tr key={idx} className="border-t">
                        <td className="px-3 py-2.5">{line.reference ?? line.Reference ?? ''}</td>
                        <td className="px-3 py-2.5">{line.side ?? line.Side ?? ''}</td>
                        <td className="px-3 py-2.5">{(line.date ?? line.Date) && new Date(line.date ?? line.Date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(line.netAmount ?? line.NetAmount ?? 0)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(line.vatAmount ?? line.VatAmount ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-neutral-300 bg-neutral-100 font-semibold">
                      <td className="px-2 py-2" colSpan={3}>Total</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalCreditNotesNet)}</td>
                      <td className="px-2 py-2 text-right">{formatCurrency(totalCreditNotesVat)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {isProfitBasis && activeTab === 'profit' && (
            <div className="!mt-0 bg-white rounded-b-2xl p-4">
              <h2 className="text-sm font-semibold text-warning-fg">Estimate, not for filing</h2>
              <p className="text-xs text-warning-fg mt-1 mb-3">Sales minus cost of goods minus expenses. This is an operating estimate only — not UAE VAT. Use the Standard VAT boxes for filing.</p>
              <table className="min-w-full text-sm border border-warning-border rounded-lg">
                <tbody className="divide-y divide-amber-100">
                  <tr><td className="px-3 py-2">Sales</td><td className="px-3 py-2 text-right">{formatCurrency(profitSales)}</td></tr>
                  <tr><td className="px-3 py-2">Cost of goods</td><td className="px-3 py-2 text-right">{formatCurrency(profitCogs)}</td></tr>
                  <tr><td className="px-3 py-2">Expenses</td><td className="px-3 py-2 text-right">{formatCurrency(profitExpenses)}</td></tr>
                  <tr><td className="px-3 py-2 font-medium">Profit estimate</td><td className="px-3 py-2 text-right font-medium">{formatCurrency(profitAmount)}</td></tr>
                  <tr><td className="px-3 py-2 font-medium">5% profit estimate — not for filing</td><td className="px-3 py-2 text-right font-medium">{profitVatEstimate != null && Number.isFinite(Number(profitVatEstimate)) ? formatCurrency(Number(profitVatEstimate)) : 'Refresh to load estimate'}</td></tr>
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'validation' && (
            <div className="mt-4">
              {/* Reuse the existing validation banner + details for this tab as the main content */}
              {blocking.length > 0 || hasSys001 || issues.length > 0 ? (
                <div className="space-y-3">
                  {/* existing banners already rendered above; just show a short reminder here */}
                  <p className="text-sm text-neutral-600">
                    Validation issues for this VAT period are shown above. Resolve all <span className="font-medium">Blocking</span> items before locking or submitting.
                  </p>
                </div>
              ) : (
                <div className="bg-white rounded-lg border border-success-border p-4 text-sm text-green-800">
                  <p className="font-medium">No validation issues for this period.</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {confirmDialog}
    </div>
  )
}

export default VatReturnPage
