import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { reportsAPI } from '../../services'
import Money from '../../components/ui/Money'
import { describeAppActivity } from '../../utils/appActivity'
import { STAFF_ACTIVITY_RANGES, staffActivityRange } from '../../utils/staffActivityRange'
import EmptyState from '../../components/ui/EmptyState'
import LoadingSkeleton from '../../components/ui/LoadingSkeleton'

/**
 * P1-02: what each person did in HexaBill (Owner/Admin). App activity only — never attendance,
 * presence or location. Figures come from the server, attributed to the user who saved each record.
 */
export default function StaffActivityPanel () {
  const [rangeId, setRangeId] = useState('7d')
  const [state, setState] = useState({ status: 'loading', data: null, message: '' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    const days = STAFF_ACTIVITY_RANGES.find(r => r.id === rangeId)?.days ?? 7
    setState(s => ({ ...s, status: 'loading', message: '' }))
    reportsAPI.getStaffActivity(staffActivityRange(days))
      .then(res => {
        if (cancelled) return
        if (res?.success && res.data) setState({ status: 'ok', data: res.data, message: '' })
        else setState({ status: 'error', data: null, message: res?.message || 'Staff activity could not be loaded.' })
      })
      .catch(err => {
        if (!cancelled) setState({ status: 'error', data: null, message: err?.response?.data?.message || 'Staff activity could not be loaded. Try again.' })
      })
    return () => { cancelled = true }
  }, [rangeId, reloadKey])

  const rows = state.data?.rows || []

  return (
    <section className="rounded-2xl bg-white shadow-card" aria-labelledby="staff-activity-title">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <div>
          <h2 id="staff-activity-title" className="text-[17px] font-semibold tracking-tight text-text-primary">Staff activity</h2>
          <p className="text-[13px] text-neutral-500">
            {state.data?.note || 'App activity recorded in HexaBill. This is not attendance, presence at work, or location.'}
            {state.data?.timeZone ? ` Dates: ${state.data.timeZone}.` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-[10px] bg-[rgba(118,118,128,0.12)] p-0.5" role="group" aria-label="Date range">
          {STAFF_ACTIVITY_RANGES.map(r => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRangeId(r.id)}
              aria-pressed={rangeId === r.id}
              className={`min-h-9 px-3 rounded-[8px] text-[13px] font-medium ${rangeId === r.id ? 'bg-white text-text-primary shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'text-neutral-600 hover:text-text-primary'}`}
            >
              {r.label}
            </button>
          ))}
          <button type="button" onClick={() => setReloadKey(k => k + 1)} className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-full text-neutral-600 hover:bg-black/[0.05]" aria-label="Refresh staff activity">
            <RefreshCw className={`h-4 w-4 ${state.status === 'loading' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="px-4 pb-4 pt-3">
        {state.status === 'error' && <p role="alert" className="text-sm text-error-fg">{state.message}</p>}
        {state.status === 'loading' && !state.data && <LoadingSkeleton variant="line" count={4} label="Loading staff activity" />}
        {state.status !== 'error' && state.data && rows.length === 0 && <EmptyState compact title="No users yet." />}
        {rows.length > 0 && (
          <ul className="xl:hidden" aria-label="Staff activity by person">
            {rows.map(r => {
              const app = describeAppActivity(r.lastActiveAt)
              const places = [...(r.branches || []), ...(r.routes || [])]
              return (
                <li key={r.userId} className="border-b border-black/[0.06] py-3 last:border-b-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-neutral-900 break-words">{r.name}</p>
                      <p className="text-xs text-neutral-500">
                        {[r.jobTitle, r.role].filter(Boolean).join(' · ')}{r.isActive === false ? ' · sign-in disabled' : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-neutral-600" title={app.exact || undefined}>{app.label}</span>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-neutral-500">Invoices</dt>
                    <dd className="text-right tabular-nums">{r.invoicesCreated} · {r.invoicesEdited} edited · {r.invoicesCancelled} cancelled</dd>
                    <dt className="text-neutral-500">Invoice total</dt>
                    <dd className="text-right tabular-nums"><Money value={r.invoicesTotal} /></dd>
                    <dt className="text-neutral-500">Payments received</dt>
                    <dd className="text-right tabular-nums">{r.paymentsReceived} · <Money value={r.paymentsAmount} kind="paid" /></dd>
                    <dt className="text-neutral-500">Expenses</dt>
                    <dd className="text-right tabular-nums">{r.expensesRecorded} · <Money value={r.expensesAmount} kind="out" /></dd>
                    {r.cashMovements > 0 && (<>
                      <dt className="text-neutral-500">Cash moves</dt>
                      <dd className="text-right tabular-nums">{r.cashMovements} · <Money value={r.cashNetIntoDrawer} /></dd>
                    </>)}
                  </dl>
                  {places.length > 0 && <p className="mt-2 text-xs text-neutral-600">{places.join(', ')}</p>}
                </li>
              )
            })}
          </ul>
        )}
        {rows.length > 0 && (
          <div className="hidden xl:block overflow-x-auto -mx-4 px-4">
            <table className="min-w-[860px] w-full text-sm">
              <thead className="border-b border-black/[0.07] text-[13px] text-neutral-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium min-w-[160px]">Person</th>
                  <th className="px-3 py-2 text-left font-medium">Last used the app</th>
                  <th className="px-3 py-2 text-right font-medium" title="Created · edited · cancelled">Invoices</th>
                  <th className="px-3 py-2 text-right font-medium" title="Invoices created in the range and not cancelled">Invoice total</th>
                  <th className="px-3 py-2 text-right font-medium">Payments received</th>
                  <th className="px-3 py-2 text-right font-medium">Expenses</th>
                  <th className="px-3 py-2 text-right font-medium" title="Net into the cash drawer">Cash moves</th>
                  <th className="px-3 py-2 text-left font-medium">Branch / route</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map(r => {
                  const app = describeAppActivity(r.lastActiveAt)
                  const places = [...(r.branches || []), ...(r.routes || [])]
                  return (
                    <tr key={r.userId}>
                      <td className="px-3 py-2">
                        <span className="font-medium text-neutral-900">{r.name}</span>
                        <span className="block text-xs text-neutral-500">
                          {[r.jobTitle, r.role].filter(Boolean).join(' · ')}{r.isActive === false ? ' · sign-in disabled' : ''}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-600 whitespace-nowrap" title={app.exact || undefined}>{app.label}</td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {r.invoicesCreated}
                        <span className="text-xs text-neutral-500"> · {r.invoicesEdited} edited · {r.invoicesCancelled} cancelled</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap"><Money value={r.invoicesTotal} /></td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {r.paymentsReceived}<span className="text-xs text-neutral-500"> · <Money value={r.paymentsAmount} kind="paid" /></span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {r.expensesRecorded}<span className="text-xs text-neutral-500"> · <Money value={r.expensesAmount} kind="out" /></span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {r.cashMovements}{r.cashMovements > 0 && <span className="text-xs text-neutral-500"> · <Money value={r.cashNetIntoDrawer} /></span>}
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-600">{places.length ? places.join(', ') : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
