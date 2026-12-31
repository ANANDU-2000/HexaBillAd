/**
 * Subscription Grace Period Banner
 * Shows when tenant is in grace period after subscription expired.
 * Backend sends X-Subscription-Grace-Period and X-Subscription-Grace-End headers.
 */
import { useState, useEffect } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { Link } from 'react-router-dom'

let graceState = { active: false, graceEnd: null }
const listeners = new Set()

const notifyListeners = () => {
  listeners.forEach(fn => fn(graceState))
}

export const setSubscriptionGraceFromResponse = (response) => {
  if (!response?.headers) return
  const header = response.headers['x-subscription-grace-period'] || response.headers['X-Subscription-Grace-Period']
  const graceEnd = response.headers['x-subscription-grace-end'] || response.headers['X-Subscription-Grace-End']
  if (header === 'true' && graceEnd) {
    graceState = { active: true, graceEnd }
    notifyListeners()
  } else {
    if (graceState.active) {
      graceState = { active: false, graceEnd: null }
      notifyListeners()
    }
  }
}

export const clearSubscriptionGrace = () => {
  graceState = { active: false, graceEnd: null }
  notifyListeners()
}

export function SubscriptionGraceBanner() {
  const [state, setState] = useState(graceState)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    const handler = (s) => setState(s)
    listeners.add(handler)
    setState(graceState)
    return () => listeners.delete(handler)
  }, [])

  if (!state.active || dismissed) return null

  const graceEnd = state.graceEnd ? new Date(state.graceEnd) : null
  const daysLeft = graceEnd ? Math.max(0, Math.ceil((graceEnd - new Date()) / (24 * 60 * 60 * 1000))) : null

  return (
    <div
      className="hb-banner-in flex flex-wrap items-center justify-center gap-2.5 border-b border-warning-border bg-warning-bg px-4 py-2.5 text-[13.5px] font-medium text-warning-fg"
      role="alert"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning-fg" strokeWidth={2.2} aria-hidden />
      <span className="text-center text-neutral-900">
        Your subscription has expired.
        {daysLeft !== null && (
          <> You have <strong className="font-semibold tabular-nums">{daysLeft} day{daysLeft !== 1 ? 's' : ''}</strong> of grace period to renew before access is restricted.</>
        )}
      </span>
      <Link
        to="/subscription"
        className="rounded-full bg-warning-fg px-3.5 py-1 text-[13px] font-semibold text-white transition-colors hover:bg-[#964300]"
      >
        Renew now
      </Link>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="flex h-7 w-7 items-center justify-center rounded-full text-warning-fg transition-colors hover:bg-warning-fg/15"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
      </button>
    </div>
  )
}
