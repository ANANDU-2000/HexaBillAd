import { useEffect, useMemo, useState } from 'react'
import { BarChart3, PieChart, TrendingUp, TrendingDown } from 'lucide-react'
import { reportsAPI } from '../../services/index'
import { localDateString } from '../../utils/dateFormat'
import Money, { formatMoneyNumber } from '../../components/ui/Money'

/**
 * Clarity dashboard analytics (Dec 2026): "Sales this month" bar chart plus "How bills stand".
 * Read-only. Uses the same /reports/summary endpoint as the KPI cards, for its own window
 * (last 7 days, this month or this year) and the matching earlier window for the change figure.
 * Plain divs instead of recharts so the landing page stays light.
 */
const WINDOW_KEY = 'hexabill_dashboard_chart_window'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

export function buildWindow(kind, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (kind === 'week') {
    const from = addDays(today, -6)
    return {
      kind, from, to: today, last: today,
      prevFrom: addDays(from, -7), prevTo: addDays(today, -7),
      title: 'Sales this week', prevLabel: 'the week before',
    }
  }
  if (kind === 'year') {
    const from = new Date(today.getFullYear(), 0, 1)
    return {
      kind, from, to: today, last: new Date(today.getFullYear(), 11, 31),
      prevFrom: new Date(today.getFullYear() - 1, 0, 1), prevTo: new Date(today.getFullYear() - 1, today.getMonth(), today.getDate()),
      title: 'Sales this year', prevLabel: String(today.getFullYear() - 1),
    }
  }
  const from = new Date(today.getFullYear(), today.getMonth(), 1)
  const last = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  const prevFrom = new Date(today.getFullYear(), today.getMonth() - 1, 1)
  const prevLast = new Date(today.getFullYear(), today.getMonth(), 0)
  const prevTo = new Date(prevFrom.getFullYear(), prevFrom.getMonth(), Math.min(today.getDate(), prevLast.getDate()))
  return {
    kind: 'month', from, to: today, last, prevFrom, prevTo,
    title: 'Sales this month', prevLabel: prevFrom.toLocaleString('en-GB', { month: 'long' }),
  }
}

/** Turns the API's daily points into the bars to draw (days for week/month, months for year). */
export function buildBars(win, trend) {
  const byDate = new Map()
  for (const p of trend || []) byDate.set(String(p.date).slice(0, 10), { sales: num(p.sales), count: num(p.invoiceCount) })
  const todayKey = localDateString(win.to)
  if (win.kind === 'year') {
    const bars = []
    for (let m = 0; m < 12; m++) {
      let sales = 0; let count = 0
      for (const [key, v] of byDate) {
        const [y, mm] = key.split('-').map(Number)
        if (y === win.from.getFullYear() && mm === m + 1) { sales += v.sales; count += v.count }
      }
      const future = m > win.to.getMonth()
      bars.push({ key: `m${m}`, label: MONTHS[m], long: `${MONTHS[m]} ${win.from.getFullYear()}`, sales, count, future, today: m === win.to.getMonth() })
    }
    return bars
  }
  const bars = []
  for (let d = new Date(win.from); d <= win.last; d = addDays(d, 1)) {
    const key = localDateString(d)
    const v = byDate.get(key) || { sales: 0, count: 0 }
    bars.push({
      key, label: win.kind === 'week' ? WEEKDAYS[d.getDay()] : String(d.getDate()),
      long: `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`,
      sales: v.sales, count: v.count, future: d > win.to, today: key === todayKey,
    })
  }
  return bars
}

function Segmented({ value, onChange, options }) {
  return (
    <div className="hb-seg" role="tablist" aria-label="Chart period">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-[32px] px-3.5 text-sm font-medium text-neutral-900 transition-colors ${value === o.id ? 'hb-seg-on font-semibold' : 'hover:bg-white/60'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function SalesAnalyticsCard({ branchId = null, showProfit = false, refreshKey = 0 }) {
  const [kind, setKind] = useState(() => {
    try { return localStorage.getItem(WINDOW_KEY) || 'month' } catch { return 'month' }
  })
  const [state, setState] = useState({ loading: true, error: false, cur: null, prev: null })
  const win = useMemo(() => buildWindow(kind), [kind])

  useEffect(() => {
    try { localStorage.setItem(WINDOW_KEY, kind) } catch { /* ignore */ }
    const controller = new AbortController()
    const params = (f, t) => {
      const p = { fromDate: localDateString(f), toDate: localDateString(t) }
      if (branchId) p.branchId = branchId
      return p
    }
    setState((s) => ({ ...s, loading: true, error: false }))
    Promise.all([
      reportsAPI.getSummaryReport(params(win.from, win.to), { signal: controller.signal }),
      reportsAPI.getSummaryReport(params(win.prevFrom, win.prevTo), { signal: controller.signal }).catch(() => null),
    ]).then(([cur, prev]) => {
      if (controller.signal.aborted) return
      setState({ loading: false, error: !cur?.success, cur: cur?.data || null, prev: prev?.data || null })
    }).catch(() => {
      if (!controller.signal.aborted) setState({ loading: false, error: true, cur: null, prev: null })
    })
    return () => controller.abort()
  }, [win, branchId, refreshKey])

  const cur = state.cur
  const bars = useMemo(() => buildBars(win, cur?.dailySalesTrend), [win, cur])
  const total = num(cur?.netSalesToday ?? cur?.salesToday)
  const prevTotal = state.prev ? num(state.prev.netSalesToday ?? state.prev.salesToday) : null
  const change = prevTotal && prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : null
  const elapsed = bars.filter((b) => !b.future)
  const avg = elapsed.length ? elapsed.reduce((s, b) => s + b.sales, 0) / elapsed.length : 0
  const best = elapsed.reduce((m, b) => (b.sales > (m?.sales ?? 0) ? b : m), null)
  const max = Math.max(1, ...bars.map((b) => b.sales))
  const unit = win.kind === 'year' ? 'month' : 'day'
  const billCount = bars.reduce((s, b) => s + b.count, 0)

  const paid = num(cur?.paidBillsAmount)
  const overdue = num(cur?.overdueAmountTotal)
  const due = Math.max(0, num(cur?.pendingBillsAmount) - overdue)
  const owedTotal = paid + due + overdue
  const pct = (v) => (owedTotal > 0 ? (v / owedTotal) * 100 : 0)
  const grossPct = total > 0 ? (num(cur?.profitToday) / total) * 100 : null

  const labelEvery = win.kind === 'month' ? 7 : 1

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5" aria-label="Sales analytics">
      <div className="min-w-0 rounded-2xl bg-white p-4 shadow-card sm:p-5 lg:col-span-2 lg:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-neutral-900">
              <BarChart3 className="h-[18px] w-[18px] text-neutral-500" strokeWidth={1.9} aria-hidden />
              {win.title}
            </h2>
            {state.loading && !cur ? (
              <div className="skeleton mt-3 h-10 w-56 rounded-lg" aria-hidden />
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <Money value={total} className="text-[32px] font-bold leading-[1.15] tracking-tight text-neutral-900 sm:text-[40px]" />
                {change !== null && (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold ${change >= 0 ? 'bg-success-bg text-success-fg' : 'bg-error-bg text-error-fg'}`}>
                    {change >= 0 ? <TrendingUp className="h-4 w-4" aria-hidden /> : <TrendingDown className="h-4 w-4" aria-hidden />}
                    {Math.abs(change).toFixed(0)}%
                  </span>
                )}
              </div>
            )}
            {!state.loading && prevTotal !== null && (
              <p className="mt-1 text-[15px] text-neutral-600">
                AED {formatMoneyNumber(Math.abs(total - prevTotal), 0)} {total >= prevTotal ? 'more' : 'less'} than {win.prevLabel}
                {win.kind !== 'year' ? ` · ${elapsed.length} ${elapsed.length === 1 ? 'day' : 'days'}` : ''}
              </p>
            )}
          </div>
          <Segmented value={kind} onChange={setKind} options={[{ id: 'week', label: 'Week' }, { id: 'month', label: 'Month' }, { id: 'year', label: 'Year' }]} />
        </div>

        {state.error ? (
          <p className="mt-6 text-sm text-neutral-600">Could not load the chart. Use refresh to try again.</p>
        ) : (
          <div
            className="relative mt-6 sm:pt-14"
            role="img"
            aria-label={`${win.title}: AED ${formatMoneyNumber(total)}. ${best ? `Best ${unit} ${best.long}, AED ${formatMoneyNumber(best.sales)}.` : ''} ${unit === 'day' ? 'Daily' : 'Monthly'} average AED ${formatMoneyNumber(avg, 0)}.`}
          >
            <div className="relative h-[170px] sm:h-[220px]">
              {/* grid lines */}
              {[0.25, 0.5, 0.75, 1].map((f) => (
                <div key={f} className="absolute inset-x-0 border-t border-neutral-100" style={{ bottom: `${f * 100}%` }} aria-hidden />
              ))}
              {/* average line */}
              {avg > 0 && (
                <div className="pointer-events-none absolute inset-x-0 z-10" style={{ bottom: `${(avg / max) * 100}%` }} aria-hidden>
                  <div className="border-t border-dashed border-neutral-400" />
                  <span className="absolute -top-6 right-0 rounded-md bg-white/90 px-1.5 text-[13px] font-medium text-neutral-500">
                    {unit === 'day' ? 'Daily' : 'Monthly'} average AED {formatMoneyNumber(avg, 0)}
                  </span>
                </div>
              )}
              <div className="absolute inset-0 flex items-end gap-[3px] sm:gap-1.5" aria-hidden>
                {bars.map((b, idx) => {
                  const h = b.future ? 0 : Math.max(b.sales > 0 ? 3 : 0, (b.sales / max) * 100)
                  const isBest = best && b.key === best.key && b.sales > 0
                  const nearLeft = idx < Math.max(2, Math.floor(bars.length * 0.2))
                  const nearRight = idx > bars.length - Math.max(3, Math.ceil(bars.length * 0.22))
                  const tipAlign = nearRight ? 'right-0' : nearLeft ? 'left-0' : 'left-1/2 -translate-x-1/2'
                  return (
                    <div key={b.key} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end" title={`${b.long}: AED ${formatMoneyNumber(b.sales)}${b.count ? ` · ${b.count} bills` : ''}`}>
                      {isBest && (
                        <div className={`absolute z-20 mb-1 hidden whitespace-nowrap rounded-xl bg-white px-3 py-1.5 text-center shadow-md ring-1 ring-inset ring-black/[0.05] sm:block ${tipAlign}`} style={{ bottom: `calc(${h}% + 6px)` }}>
                          <p className="text-[12.5px] text-neutral-500">Best {unit} · {b.long}</p>
                          <Money value={b.sales} className="text-[15px] font-bold text-neutral-900" />
                        </div>
                      )}
                      {b.future ? (
                        <div className="mx-auto h-[3px] w-full max-w-[22px] rounded-full bg-neutral-200" />
                      ) : (
                        <div
                          className={`mx-auto w-full max-w-[22px] rounded-t-[6px] rounded-b-[3px] transition-[height] duration-500 ${b.today || isBest ? 'bg-[#34C759]' : 'bg-[#34C759]/35 group-hover:bg-[#34C759]/60'}`}
                          style={{ height: `${h}%` }}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
            <div className="mt-2 flex gap-[3px] sm:gap-1.5" aria-hidden>
              {bars.map((b, i) => (
                <span key={b.key} className={`min-w-0 flex-1 whitespace-nowrap text-center text-[13px] tabular-nums ${b.today ? 'font-semibold text-success-fg' : 'text-neutral-600'}`}>
                  {win.kind === 'month' ? ((i % labelEvery === 0 || (i === bars.length - 1 && (bars.length - 1) % labelEvery > 3)) ? b.label : '') : (win.kind === 'year' ? <span className="hidden sm:inline">{b.label}</span> : b.label)}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="min-w-0 rounded-2xl bg-white p-4 shadow-card sm:p-5 lg:p-6">
        <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-neutral-900">
          <PieChart className="h-[18px] w-[18px] text-neutral-500" strokeWidth={1.9} aria-hidden />
          How bills stand
        </h2>
        {state.loading && !cur ? (
          <div className="mt-4 space-y-3" aria-hidden>
            <div className="skeleton h-3 rounded-full" />
            <div className="skeleton h-24 rounded-xl" />
          </div>
        ) : (
          <>
            <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-neutral-100" role="img" aria-label={`Paid AED ${formatMoneyNumber(paid)}, due AED ${formatMoneyNumber(due)}, overdue AED ${formatMoneyNumber(overdue)}`}>
              <div className="h-full bg-[#34C759]" style={{ width: `${pct(paid)}%` }} />
              <div className="h-full bg-[#FF9500]" style={{ width: `${pct(due)}%` }} />
              <div className="h-full bg-[#FF3B30]" style={{ width: `${pct(overdue)}%` }} />
            </div>
            <ul className="mt-3 divide-y divide-neutral-100">
              {[
                { label: 'Paid', sub: `${num(cur?.paidBills)} ${num(cur?.paidBills) === 1 ? 'bill' : 'bills'}`, value: paid, color: '#34C759' },
                { label: 'Not paid yet', sub: `${num(cur?.pendingBills)} ${num(cur?.pendingBills) === 1 ? 'bill' : 'bills'}`, value: due, color: '#FF9500' },
                { label: 'Overdue', sub: `${num(cur?.overdueCustomersCount)} customers`, value: overdue, color: '#FF3B30' },
              ].map((r) => (
                <li key={r.label} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: r.color }} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-[15px] font-medium text-neutral-900">{r.label}</span>
                      <span className="block text-[13px] text-neutral-600">{r.sub}</span>
                    </span>
                  </span>
                  <span className="flex items-baseline gap-2">
                    <Money value={r.value} className="text-[15px] font-semibold text-neutral-900" />
                    <span className="w-9 text-right text-[13px] tabular-nums text-neutral-600">{pct(r.value).toFixed(0)}%</span>
                  </span>
                </li>
              ))}
            </ul>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-neutral-100 pt-4">
              <div>
                <dt className="text-[13px] text-neutral-600">Bills</dt>
                <dd className="hb-num text-[22px] font-bold text-neutral-900">{billCount.toLocaleString('en-US')}</dd>
              </div>
              <div>
                <dt className="text-[13px] text-neutral-600">Average bill</dt>
                <dd><Money value={billCount ? total / billCount : 0} className="text-[22px] font-bold text-neutral-900" /></dd>
              </div>
              {showProfit && grossPct !== null && (
                <div>
                  <dt className="text-[13px] text-neutral-600">Gross profit</dt>
                  <dd className={`hb-num text-[22px] font-bold ${grossPct >= 0 ? 'text-success-fg' : 'text-error-fg'}`}>{grossPct.toFixed(1)}%</dd>
                </div>
              )}
              <div>
                <dt className="text-[13px] text-neutral-600">Returns</dt>
                <dd><Money value={num(cur?.returnsToday)} className="text-[22px] font-bold text-neutral-900" /></dd>
              </div>
            </dl>
          </>
        )}
      </div>
    </section>
  )
}
