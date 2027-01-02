import { useCallback, useEffect, useRef, useState } from 'react'
import Money, { moneyText } from '../../components/ui/Money'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft , RefreshCw } from 'lucide-react'
import { useRequestControl } from '../../hooks/useRequestControl'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import { AED_DENOMINATIONS, cashCountTotal, hasCashCount, openingDiffersFromCarryOver } from '../../utils/cashCount'
import { getReturnLabel } from '../../utils/returnNavigation'
import toast from 'react-hot-toast'
import { dailyCloseAPI, subscriptionAPI } from '../../services'
import { formatCurrency, getCurrencySymbol } from '../../utils/currency'
import { useBranding } from '../../tenant/TenantBrandingContext'
import { localDateString } from '../../utils/dateFormat'
import { LoadingCard, LoadingButton } from '../../components/Loading'
import { useAuth } from '../../hooks/useAuth'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { isAdminOrOwner } from '../../utils/roles'
import { readDailyCloseStateFromParams, syncDailyCloseSearchParams } from '../../utils/dailyCloseUrl'

const FEATURE = 'daily_close'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2026-12-04T00:00:00" -> "04 Dec 2026" without timezone shifts (business dates are date-only). */
function formatBusinessDay(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''))
  if (!m) return String(value || '')
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] || m[2]} ${m[1]}`
}

const TENDER_LABELS = {
  CASH: 'Cash',
  CHEQUE: 'Cheque',
  ONLINE: 'Bank transfer / online',
  DEBIT: 'Card / debit',
  CREDIT: 'On credit'
}
const tenderLabel = (t) => {
  const base = TENDER_LABELS[t.mode] || t.mode
  return t.status === 'PENDING' ? `${base} (pending)` : base
}

function StepHead({ n, id, title }) {
  return (
    <h2 id={id} className="flex items-center gap-2.5 text-[17px] font-semibold text-neutral-900">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-[13px] font-semibold text-white" aria-hidden>{n}</span>
      <span><span className="sr-only">Step {n} of 3: </span>{title}</span>
    </h2>
  )
}

const DailyClosePage = () => {
  const { user } = useAuth()
  const { currency: tenantCurrency = 'AED' } = useBranding()
  const money = (value) => formatCurrency(value, tenantCurrency)
  // Money in reads green with a plus, money out red with a minus.
  const flow = (value, kind) => <Money value={value} currency={tenantCurrency} kind={kind} signed={kind === 'paid'} />
  const cashUnit = getCurrencySymbol(tenantCurrency)
  const { branches } = useBranchesRoutes()
  const location = useLocation()
  const navigate = useNavigate()
  const returnTo = typeof location.state?.returnTo === 'string' ? location.state.returnTo : null
  const [searchParams, setSearchParams] = useSearchParams()
  const canManageClose = isAdminOrOwner(user)
  const [branchId, setBranchId] = useState(() => searchParams.get('branchId') || '')
  const branchParam = branchId ? parseInt(branchId, 10) : null
  const [enabled, setEnabled] = useState(null)
  const [businessDate, setBusinessDate] = useState(
    () => searchParams.get('date') || localDateString(new Date())
  )
  const [openingCash, setOpeningCash] = useState('0')
  // P1-04: opening cash carries over from the last submitted close. Only prefill while the user
  // has not typed a value and no draft exists for the day.
  const openingTouchedRef = useRef(false)
  const [openingCashReason, setOpeningCashReason] = useState('')
  const [previewError, setPreviewError] = useState(null)
  const [coinCounts, setCoinCounts] = useState({})
  const previewRc = useRequestControl()
  const [countedCash, setCountedCash] = useState('')
  const [varianceReason, setVarianceReason] = useState('')
  const [comment, setComment] = useState('')
  const [preview, setPreview] = useState(null)
  const [history, setHistory] = useState([])
  const [dayStatus, setDayStatus] = useState(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reopenReason, setReopenReason] = useState('')
  const [movements, setMovements] = useState([])
  const [movementKind, setMovementKind] = useState('OwnerCapitalIn')
  const [movementAmount, setMovementAmount] = useState('')
  const [movementNote, setMovementNote] = useState('')

  useEffect(() => {
    subscriptionAPI.checkFeature(FEATURE)
      .then((res) => setEnabled(Boolean(res?.success && res?.data)))
      .catch(() => setEnabled(false))
  }, [])

  useEffect(() => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      syncDailyCloseSearchParams(params, { businessDate, branchId })
      return params
    }, { replace: true })
  }, [businessDate, branchId, setSearchParams])

  useEffect(() => {
    const parsed = readDailyCloseStateFromParams(searchParams)
    if (parsed.businessDate) {
      setBusinessDate((d) => (d === parsed.businessDate ? d : parsed.businessDate))
    }
    setBranchId((b) => (b === parsed.branchId ? b : parsed.branchId))
  }, [searchParams])

  const { start: startPreviewRequest } = previewRc
  const loadPreview = useCallback(async () => {
    if (!enabled) return
    const t = startPreviewRequest()
    setLoading(true)
    setPreviewError(null)
    try {
      const res = await dailyCloseAPI.getPreview(businessDate, parseFloat(openingCash) || 0, branchParam, { signal: t.signal })
      if (!t.isCurrent()) return
      if (res?.success) {
        setPreview(res.data)
        const suggested = res.data?.suggestedOpeningCash
        if (!openingTouchedRef.current && suggested != null && String(suggested) !== openingCash) {
          setOpeningCash(String(suggested))
        }
      } else {
        setPreview(null)
        setPreviewError(res?.message || 'Could not load expected cash')
      }
    } catch (e) {
      const kind = t.classify(e)
      if (kind === 'superseded') return
      setPreview(null)
      if (kind === 'error') setPreviewError(e?.response?.data?.message || 'Could not load expected cash')
    } finally {
      if (t.isCurrent()) setLoading(false)
      t.finish()
    }
  }, [enabled, businessDate, openingCash, branchParam, startPreviewRequest])

  const loadHistory = useCallback(async () => {
    if (!enabled) return
    try {
      const res = await dailyCloseAPI.getHistory(null, null, branchParam)
      if (res?.success) setHistory(res.data || [])
    } catch {
      /* optional */
    }
  }, [enabled, branchParam])

  const loadMovements = useCallback(async () => {
    if (!enabled) return
    try {
      const res = await dailyCloseAPI.getMovements(businessDate, branchParam)
      if (res?.success) setMovements(res.data || [])
    } catch {
      /* optional */
    }
  }, [enabled, businessDate, branchParam])

  const loadStatus = useCallback(async () => {
    if (!enabled) return
    try {
      const res = await dailyCloseAPI.getStatus(businessDate, branchParam)
      if (!res?.success) return
      setDayStatus(res.data)
      const cur = res.data?.current
      if (cur?.status === 'Draft') {
        openingTouchedRef.current = true
        setOpeningCash(String(cur.openingCash ?? 0))
        setOpeningCashReason(cur.openingCashReason || '')
        setCountedCash(cur.countedCash != null ? String(cur.countedCash) : '')
        setVarianceReason(cur.varianceReason || '')
        setComment(cur.comment || '')
      } else if (!res.data?.isLocked) {
        setCountedCash('')
        setVarianceReason('')
        setComment('')
      }
    } catch {
      /* optional */
    }
  }, [enabled, businessDate, branchParam])

  // New day or branch: forget the typed opening cash so the carried-over value can prefill.
  // Declared before the preview effect so the reset happens before that request starts.
  useEffect(() => {
    openingTouchedRef.current = false
    setOpeningCashReason('')
    setCoinCounts({})
  }, [businessDate, branchParam])

  useEffect(() => {
    if (enabled) {
      loadStatus()
      loadHistory()
      loadMovements()
    }
  }, [enabled, businessDate, branchParam, loadStatus, loadHistory, loadMovements])

  useEffect(() => {
    if (enabled) loadPreview()
  }, [enabled, loadPreview])

  const submit = async (submitClose) => {
    const counted = parseFloat(countedCash)
    if (submitClose && (isNaN(counted) || counted < 0)) {
      toast.error('Enter counted cash')
      return
    }
    const openingDiffers = openingDiffersFromCarryOver(openingCash, preview)
    if (submitClose && openingDiffers && openingCashReason.trim().length < 3) {
      toast.error('Say why opening cash differs from the last close')
      return
    }
    setSaving(true)
    try {
      const res = await dailyCloseAPI.save({
        businessDate,
        branchId: branchParam,
        openingCash: parseFloat(openingCash) || 0,
        openingCashReason: openingDiffers ? openingCashReason.trim() || null : null,
        countedCash: isNaN(counted) ? 0 : counted,
        varianceReason,
        comment,
        submitClose
      })
      if (res?.success) {
        toast.success(res.message || 'Saved')
        await loadPreview()
        await loadHistory()
        await loadStatus()
      } else toast.error(res?.message || 'Save failed')
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Save failed')
    } finally {
      setSaving(false)
    }
  }

  if (enabled === null) return <LoadingCard message="Loading daily close…" />
  if (!enabled) {
    return (
      <div className="p-4 max-w-lg">
        <h1 className="text-xl font-semibold text-neutral-900">Daily Close</h1>
        <p className="mt-2 text-sm text-neutral-600">Daily close is not enabled for this workspace. Ask your platform admin to turn on the feature after staging verification.</p>
      </div>
    )
  }

  const variance = preview && countedCash !== ''
    ? (parseFloat(countedCash) || 0) - preview.expectedCash
    : null

  const closedForDate = dayStatus?.isLocked ? dayStatus.current : null
  const openingDiffers = openingDiffersFromCarryOver(openingCash, preview)
  const countTotal = cashCountTotal(coinCounts)
  const tenders = preview?.tenders || []
  const cashiers = preview?.byCashier || []
  const unassigned = preview?.unassignedCashReceipts

  const addMovement = async () => {
    if (!canManageClose) {
      toast.error('Only owner or admin can record capital or transfers')
      return
    }
    const amt = parseFloat(movementAmount)
    if (isNaN(amt) || amt <= 0) {
      toast.error('Enter a valid amount')
      return
    }
    setSaving(true)
    try {
      const res = await dailyCloseAPI.createMovement({
        businessDate,
        branchId: branchParam,
        kind: movementKind,
        amount: amt,
        note: movementNote || null
      })
      if (res?.success) {
        toast.success('Movement recorded')
        setMovementAmount('')
        setMovementNote('')
        await loadMovements()
        await loadPreview()
      } else toast.error(res?.message || 'Could not save movement')
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Could not save movement')
    } finally {
      setSaving(false)
    }
  }

  const removeMovement = async (id) => {
    if (!canManageClose || saving) return
    setSaving(true)
    try {
      const res = await dailyCloseAPI.deleteMovement(id)
      if (res?.success) {
        await loadMovements()
        await loadPreview()
      } else toast.error(res?.message || 'Delete failed')
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Delete failed')
    } finally {
      setSaving(false)
    }
  }

  const handleReopen = async () => {
    if (!canManageClose) {
      toast.error('Only owner or admin can reopen a closed day')
      return
    }
    if (!reopenReason.trim() || reopenReason.trim().length < 3) {
      toast.error('Enter a reopen reason (at least 3 characters)')
      return
    }
    setSaving(true)
    try {
      const res = await dailyCloseAPI.reopen({ businessDate, branchId: branchParam, reason: reopenReason.trim() })
      if (res?.success) {
        toast.success(res.message || 'Day reopened')
        setReopenReason('')
        await loadHistory()
        await loadPreview()
        await loadStatus()
      } else toast.error(res?.message || 'Reopen failed')
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Reopen failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div data-shell-hides-nav className="space-y-5">
      <div data-page-header>
        {returnTo && (
          <button
            type="button"
            onClick={() => navigate(returnTo)}
            className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-primary-700"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden />
            Back to {getReturnLabel(returnTo)}
          </button>
        )}
        <div className="min-w-0">
          <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[28px]">Daily Close</h1>
          <p className="mt-0.5 text-[14px] text-neutral-500 md:text-[15px]">
            {preview ? (
              <>
                <span className="font-semibold tabular-nums text-neutral-900">{moneyText(money(preview.expectedCash))}</span> expected in the drawer
                {closedForDate && <span className="font-medium text-warning-fg"> · day closed</span>}
                {!closedForDate && variance != null && Math.abs(variance) > 0.01 && <span className={`font-medium ${variance < 0 ? 'text-error-fg' : 'text-warning-fg'}`}> · {moneyText(money(variance))} difference</span>}
              </>
            ) : 'Compare the expected cash to your physical count.'}
          </p>
        </div>
      </div>

      <div className="space-y-5 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] xl:items-start xl:gap-5 xl:space-y-0">
        <div className="space-y-5">
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-card sm:p-5" aria-labelledby="day-h">
            <StepHead n={1} id="day-h" title="Set the day" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="block text-sm">
                  <span className="font-medium text-neutral-700">Business date</span>
                  <input type="date" className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} />
                </label>
                <div className="text-sm">
                  <label className="block">
                    <span className="font-medium text-neutral-700">Opening cash ({cashUnit})</span>
                    <input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3"
                      value={openingCash}
                      onChange={(e) => { openingTouchedRef.current = true; setOpeningCash(e.target.value) }}
                      disabled={Boolean(closedForDate)}
                    />
                  </label>
                  {preview && !closedForDate && (
                    <p className="text-xs text-neutral-500 mt-1" data-testid="opening-source">
                      {preview.suggestedFromCloseId != null
                        ? <>From the close of {formatBusinessDay(preview.suggestedFromDate)} ({moneyText(money(preview.suggestedOpeningCash))})</>
                        : <>No earlier close{branchParam ? ' for this branch' : ''}. Enter the cash in the drawer this morning.</>}
                    </p>
                  )}
                </div>
                {openingDiffers && !closedForDate && (
                  <label className="block text-sm sm:col-span-2 lg:col-span-3">
                    <span className="font-medium text-neutral-700">Why is opening cash different? <span className="text-error-fg">*</span></span>
                    <input
                      type="text"
                      maxLength={500}
                      aria-label="Why is opening cash different"
                      className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3"
                      value={openingCashReason}
                      onChange={(e) => setOpeningCashReason(e.target.value)}
                      placeholder={`Last close counted ${money(preview.suggestedOpeningCash)}`}
                    />
                    <span className="text-xs text-neutral-500 mt-1 block">Saved with the close and recorded in the audit log.</span>
                  </label>
                )}
                {branches?.length > 0 && (
                  <label className="block text-sm sm:col-span-2 lg:col-span-1">
                    <span className="block font-medium text-neutral-700">Branch (optional)</span>
                    <select className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                      <option value="">All branches (company cash)</option>
                      {branches.map((b) => (
                        <option key={b.id} value={String(b.id)}>{b.name}</option>
                      ))}
                    </select>
                    <p className="text-xs text-neutral-500 mt-1">A branch close counts only that branch's sale cash. Supplier cash stays in the company close.</p>
                  </label>
                )}
              </div>
          </section>

          <section className="space-y-3" aria-labelledby="expected-h">
            <StepHead n={2} id="expected-h" title="Check the expected cash" />
              <LoadStatusNotice phase={previewRc.phase} onCancel={previewRc.cancel} onRetry={loadPreview} />
              {!loading && previewError && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error-fg">
                  <span>{previewError}. Expected cash is not shown until it loads.</span>
                  <button type="button" onClick={loadPreview} className="min-h-11 rounded-lg border border-neutral-300 bg-white px-4 text-neutral-700">Retry</button>
                </div>
              )}
              {loading && !preview ? <LoadingCard message="Calculating expected cash…" /> : preview && (
                <div className="rounded-2xl bg-white p-4 shadow-card space-y-2 text-sm">
                  <div className="flex justify-between"><span>Customer cash (cleared)</span><strong>{flow(preview.collectionsCashReceived ?? preview.cashReceived, 'paid')}</strong></div>
                  <div className="flex justify-between"><span>Operating cash paid out</span><strong>{flow(preview.collectionsCashPaidOut ?? preview.cashPaidOut, 'out')}</strong></div>
                  <p className="text-xs text-neutral-500">Settlement adjustments are excluded from cash received.</p>
                  <div className="flex items-baseline justify-between border-t border-black/[0.06] pt-2"><span className="font-semibold">Expected in drawer</span><span className="text-[22px] font-semibold tabular-nums">{moneyText(money(preview.expectedCash))}</span></div>
                  <p className="text-xs text-neutral-500">
                    {preview.cashReceiptCount} {preview.cashReceiptCount === 1 ? 'cash receipt' : 'cash receipts'}, {preview.expenseCount} {preview.expenseCount === 1 ? 'expense' : 'expenses'}, {preview.supplierCashPaymentCount} {preview.supplierCashPaymentCount === 1 ? 'supplier cash payment' : 'supplier cash payments'}
                  </p>
                  {(preview.ownerCapitalIn > 0 || preview.ownerDrawing > 0 || preview.bankToDrawer > 0 || preview.drawerToBank > 0) && (
                    <div className="pt-2 mt-2 border-t border-dashed space-y-1 text-xs text-neutral-600">
                      <p className="font-medium text-neutral-700">Capital &amp; drawer transfers</p>
                      {preview.ownerCapitalIn > 0 && <div className="flex justify-between"><span>Owner capital in</span><span>{flow(preview.ownerCapitalIn, 'paid')}</span></div>}
                      {preview.ownerDrawing > 0 && <div className="flex justify-between"><span>Owner drawing</span><span>{flow(preview.ownerDrawing, 'out')}</span></div>}
                      {preview.bankToDrawer > 0 && <div className="flex justify-between"><span>Bank → drawer</span><span>{flow(preview.bankToDrawer, 'paid')}</span></div>}
                      {preview.drawerToBank > 0 && <div className="flex justify-between"><span>Drawer → bank</span><span>{flow(preview.drawerToBank, 'out')}</span></div>}
                    </div>
                  )}
                  {(preview.bankReceived > 0 || preview.bankPaidOut > 0) && (
                    <div className="pt-2 mt-2 border-t border-dashed space-y-1 text-xs text-neutral-600">
                      <p className="font-medium text-neutral-700">Bank / transfer (not in drawer count)</p>
                      <div className="flex justify-between"><span>Received</span><span>{flow(preview.bankReceived, 'paid')}</span></div>
                      <div className="flex justify-between"><span>Paid out</span><span>{flow(preview.bankPaidOut, 'out')}</span></div>
                    </div>
                  )}
                  {loading && <p className="text-xs text-neutral-500" role="status">Updating…</p>}
                </div>
              )}

              {preview && unassigned?.count > 0 && (
                <p className="rounded-lg border border-warning-border bg-warning-bg px-4 py-3 text-sm text-warning-fg" data-testid="unassigned-receipts">
                  {unassigned.count} {unassigned.count === 1 ? 'cash receipt' : 'cash receipts'} totalling {moneyText(money(unassigned.amount))} are from customers with no branch.
                  They are not in this branch&apos;s expected cash; they count in the &quot;All branches&quot; close.
                </p>
              )}
          </section>

          <section className="space-y-3 rounded-2xl bg-white p-4 sm:p-5" aria-labelledby="count-h">
            <StepHead n={3} id="count-h" title="Count the drawer and close" />
            {!closedForDate && (
              <details className="rounded-xl bg-neutral-50 px-3 py-1 text-sm" data-testid="cash-counter">
                <summary className="cursor-pointer font-medium text-neutral-800 min-h-[44px] flex items-center">Count notes and coins (optional)</summary>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                  {AED_DENOMINATIONS.map((d) => (
                    <label key={d.value} className="block">
                      <span className="text-xs text-neutral-600">{d.kind === 'note' ? 'Note' : 'Coin'} {d.label}</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        inputMode="numeric"
                        aria-label={`${d.kind} ${d.label} quantity`}
                        className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3"
                        value={coinCounts[d.value] ?? ''}
                        onChange={(e) => setCoinCounts((prev) => ({ ...prev, [d.value]: e.target.value }))}
                      />
                    </label>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <span>Total <strong className="tabular-nums" data-testid="cash-counter-total">{money(countTotal)}</strong></span>
                  <span className="flex gap-2">
                    <button type="button" className="inline-flex min-h-[40px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-4 text-sm font-medium text-neutral-800 hover:bg-[rgba(118,118,128,0.2)] disabled:opacity-50" onClick={() => setCoinCounts({})}>Clear</button>
                    <button
                      type="button"
                      disabled={!hasCashCount(coinCounts)}
                      className="inline-flex min-h-[40px] items-center rounded-full bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
                      onClick={() => setCountedCash(countTotal.toFixed(2))}
                    >
                      Use this total
                    </button>
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-2">The count is only a helper. It fills counted cash; nothing is saved until you save or submit.</p>
              </details>
            )}
            <label className="block text-sm">
              <span className="font-medium text-neutral-700">Counted cash ({cashUnit})</span>
              <input aria-label="Physical count" type="number" step="0.01" inputMode="decimal" className="mt-1 w-full min-h-[48px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3 text-base" value={countedCash} onChange={(e) => setCountedCash(e.target.value)} placeholder="Physical count" />
            </label>
            {variance != null && Math.abs(variance) > 0.01 && (
              <p className={`text-sm font-medium ${variance < 0 ? 'text-error-fg' : 'text-warning-fg'}`}>
                Variance: {moneyText(money(variance))} — reason required to close
              </p>
            )}
            <label className="block text-sm">
              <span className="font-medium text-neutral-700">Variance reason</span>
              <input type="text" className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3" value={varianceReason} onChange={(e) => setVarianceReason(e.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-neutral-700">Comment</span>
              <textarea className="mt-1 w-full rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3 py-2 min-h-[72px]" value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
          </section>

          {closedForDate && (
            <div className="border border-neutral-200 bg-white rounded-sm p-4 space-y-2">
              <p className="text-sm text-warning-fg font-medium">This business day is closed (v{closedForDate.version}). Reopen to record a corrected close.</p>
              {canManageClose ? (
                <>
                  <input aria-label="Reopen reason (required)"
                    type="text"
                    className="w-full min-h-[44px] border border-warning-border rounded-lg px-3 text-sm"
                    placeholder="Reopen reason (required)"
                    value={reopenReason}
                    onChange={(e) => setReopenReason(e.target.value)}
                  />
                  <LoadingButton type="button" loading={saving} onClick={handleReopen} className="btn btn-secondary">
                    Reopen day
                  </LoadingButton>
                </>
              ) : (
                <p className="text-xs text-warning-fg">Ask an owner or admin to reopen this day.</p>
              )}
            </div>
          )}

          {/* Phones: the actions stay at the bottom of the screen while the count is entered (sticky footer). */}
          <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-neutral-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:static md:mx-0 md:gap-3 md:border-0 md:bg-transparent md:p-0">
            <button
              type="button"
              disabled={loading}
              onClick={loadPreview}
              aria-label="Refresh expected"
              title="Refresh expected"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-sm font-medium text-neutral-800 disabled:opacity-50 md:h-auto md:w-auto md:px-4 md:min-h-[40px]"
            >
              <RefreshCw className="h-4 w-4 md:hidden" aria-hidden />
              <span className="hidden md:inline">{loading ? 'Refreshing…' : 'Refresh expected'}</span>
            </button>
            {!closedForDate && (
              <>
                <button type="button" disabled={saving} onClick={() => submit(false)} className="min-h-[44px] flex-1 rounded-full bg-[rgba(118,118,128,0.12)] px-4 text-sm font-medium text-neutral-800 disabled:opacity-50 md:min-h-[40px] md:flex-none">{saving ? 'Saving…' : 'Save draft'}</button>
                {canManageClose ? (
                  <button type="button" disabled={saving} onClick={() => submit(true)} className="min-h-[44px] flex-1 rounded-full bg-success px-4 text-sm font-semibold text-white disabled:opacity-50 md:min-h-[40px] md:flex-none">{saving ? 'Submitting…' : 'Submit close'}</button>
                ) : (
                  <p className="min-w-0 flex-1 text-xs text-neutral-500 md:flex-none md:self-center">Submit close requires owner or admin.</p>
                )}
              </>
            )}
          </div>
        </div>
        <aside className="space-y-5" aria-label="Cash details">
          {canManageClose && !closedForDate && (
            <div className="rounded-2xl bg-white p-4 shadow-card space-y-3">
              <h2 className="text-[15px] font-semibold text-neutral-900">Owner money and bank moves</h2>
              <p className="text-xs text-neutral-500">Record owner float, drawings, or bank↔drawer moves. These adjust expected cash; they are not sales.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 xl:grid-cols-1">
                <label className="block min-w-0 text-sm">
                  <span className="font-medium text-neutral-700">Type</span>
                  <select className="mt-1 w-full min-w-0 max-w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3" value={movementKind} onChange={(e) => setMovementKind(e.target.value)}>
                    <option value="OwnerCapitalIn">Owner capital in</option>
                    <option value="OwnerDrawing">Owner drawing</option>
                    <option value="BankToDrawer">Bank → drawer</option>
                    <option value="DrawerToBank">Drawer → bank</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-neutral-700">Amount ({cashUnit})</span>
                  <input type="number" step="0.01" inputMode="decimal" className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3" value={movementAmount} onChange={(e) => setMovementAmount(e.target.value)} />
                </label>
                <label className="block text-sm sm:col-span-2 xl:col-span-1">
                  <span className="font-medium text-neutral-700">Note</span>
                  <input type="text" className="mt-1 w-full min-h-[44px] rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3" value={movementNote} onChange={(e) => setMovementNote(e.target.value)} />
                </label>
              </div>
              <LoadingButton type="button" loading={saving} onClick={addMovement} className="inline-flex min-h-[40px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-4 text-sm font-medium !text-neutral-800 hover:bg-[rgba(118,118,128,0.2)] disabled:opacity-50">Add movement</LoadingButton>
              {movements.length > 0 && (
                <ul className="text-sm divide-y divide-black/[0.06] rounded-xl bg-black/[0.03]">
                  {movements.map((m) => (
                    <li key={m.id} className="px-3 py-2 flex justify-between gap-2 items-center">
                      <span>{m.kind} · {flow(m.amount, ['OwnerCapitalIn', 'BankToDrawer'].includes(m.kind) ? 'paid' : 'out')}</span>
                      <button type="button" className="text-error-fg text-xs min-h-[44px] px-2 disabled:opacity-50" disabled={saving} onClick={() => removeMovement(m.id)}>Remove</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {preview && tenders.length > 0 && (
            <section className="rounded-2xl bg-white p-4 shadow-card space-y-2" aria-labelledby="tenders-h">
              <h2 id="tenders-h" className="text-sm font-semibold text-neutral-800">Collected today by method</h2>
              <ul className="divide-y text-sm" data-testid="tender-list">
                {tenders.map((t) => (
                  <li key={`${t.mode}-${t.status}`} className="py-2 flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-neutral-800">{tenderLabel(t)} <span className="text-neutral-500 text-xs">· {t.count}</span></span>
                    <span className="flex items-baseline gap-2">
                      <span className={`text-xs ${t.inDrawer ? 'text-success-fg' : 'text-neutral-500'}`}>{t.inDrawer ? 'in drawer' : 'not in drawer count'}</span>
                      <strong className="tabular-nums">{flow(t.amount, 'paid')}</strong>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-neutral-500">Only cash goes into the drawer count. Pending cheques and card payments are shown so nothing is missed.</p>
            </section>
          )}

          {preview && cashiers.length > 0 && (
            <section className="rounded-2xl bg-white p-4 shadow-card space-y-2" aria-labelledby="cashiers-h">
              <h2 id="cashiers-h" className="text-sm font-semibold text-neutral-800">Cash collected by person</h2>
              <ul className="divide-y text-sm" data-testid="cashier-list">
                {cashiers.map((c) => (
                  <li key={c.userId} className="py-2 flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-neutral-800">
                      {c.name || `User ${c.userId}`}
                      {c.jobTitle && <span className="text-neutral-500 text-xs"> · {c.jobTitle}</span>}
                      <span className="text-neutral-500 text-xs"> · {c.receiptsCount} {c.receiptsCount === 1 ? 'receipt' : 'receipts'}</span>
                    </span>
                    <strong className="tabular-nums">{flow(c.cashIn, 'paid')}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {history.length > 0 && (
            <div>
              <h2 className="text-sm font-semibold text-neutral-800 mb-2">Recent closes</h2>
              <ul className="text-sm divide-y divide-black/[0.06] rounded-2xl bg-white shadow-card">
                {history.slice(0, 10).map((row) => (
                  <li key={row.id} className="px-4 py-2.5">
                    <div className="flex justify-between gap-2">
                      <span>{formatBusinessDay(row.businessDate)} · v{row.version} · {row.status}</span>
                      <span>{moneyText(money(row.countedCash))} / {moneyText(money(row.expectedCash))}</span>
                    </div>
                    {row.openingCashReason && (
                      <p className="text-xs text-neutral-500 mt-0.5">Opening {moneyText(money(row.openingCash))} changed: {row.openingCashReason}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

export default DailyClosePage
