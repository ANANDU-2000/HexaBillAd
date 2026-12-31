import { useEffect, useState, useCallback, useId } from 'react'
import { createPortal } from 'react-dom'
import { Cloud, X } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { isAdminOrOwner } from '../utils/roles'
import { isSystemAdmin } from '../utils/superAdmin'

const MONTHLY_AED = 240

function isPenultimateOrLastDayOfMonth(date) {
  const y = date.getFullYear()
  const m = date.getMonth()
  const lastDay = new Date(y, m + 1, 0).getDate()
  const d = date.getDate()
  return d >= lastDay - 1
}

function currentAckMonthKey() {
  const now = new Date()
  const y = now.getFullYear()
  const mo = String(now.getMonth() + 1).padStart(2, '0')
  return `${y}-${mo}`
}

/**
 * End-of-month reminder for tenant admins: cloud hosting maintenance (fixed AED amount).
 * Shown on the last two calendar days of each month until acknowledged (OK).
 */
export default function CloudHostingCostReminder() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const titleId = useId()

  const storageKey = useCallback(() => {
    const uid = user?.id != null ? String(user.id) : 'user'
    return `hexabill.cloudCostAck.${uid}.${currentAckMonthKey()}`
  }, [user?.id])

  useEffect(() => {
    if (!user) return
    if (!isAdminOrOwner(user)) return
    if (isSystemAdmin(user)) return
    if (!isPenultimateOrLastDayOfMonth(new Date())) return
    try {
      if (localStorage.getItem(storageKey()) === '1') return
    } catch {
      return
    }
    setOpen(true)
  }, [user, storageKey])

  const handleAck = useCallback(() => {
    try {
      localStorage.setItem(storageKey(), '1')
    } catch {
      /* ignore */
    }
    setOpen(false)
  }, [storageKey])

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e) => {
      if (e.key === 'Escape') handleAck()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [open, handleAck])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5">
      {/* Frosted scrim */}
      <div className="hb-fade-in fixed inset-0 bg-black/28 backdrop-blur-[10px]" aria-hidden />

      {/* Apple-style centered reminder sheet */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="hb-dialog-in relative w-full max-w-[400px] overflow-hidden rounded-t-[28px] bg-white/[0.97] px-6 pt-3 pb-[max(1.75rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_28px_72px_-16px_rgba(0,0,0,0.28),0_10px_24px_-12px_rgba(0,0,0,0.12)] backdrop-blur-2xl sm:rounded-[26px] sm:p-7"
      >
        {/* Mobile grab handle */}
        <div className="mb-4 flex justify-center sm:hidden" aria-hidden>
          <span className="h-1 w-9 rounded-full bg-neutral-300/90" />
        </div>

        {/* Quiet top-right dismiss */}
        <button
          type="button"
          onClick={handleAck}
          aria-label="Close"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-600 transition-colors hover:bg-[rgba(118,118,128,0.2)] hover:text-neutral-900 max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:right-3 max-sm:top-3"
        >
          <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
        </button>

        {/* Icon badge */}
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] bg-gradient-to-b from-[#3399FF] to-[#0066CC] text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.45),0_6px_16px_-6px_rgba(0,102,204,0.55)]">
            <Cloud className="h-6 w-6" strokeWidth={2} aria-hidden />
          </div>

          <h2
            id={titleId}
            className="text-[20px] font-semibold leading-[1.25] tracking-[-0.022em] text-neutral-900 text-balance"
          >
            Monthly cloud hosting reminder
          </h2>

          <p className="mt-2.5 text-[14.5px] leading-[1.48] text-neutral-600 text-pretty">
            Please plan for HexaBill cloud hosting and infrastructure to keep backups, updates, and service running smoothly.
          </p>
        </div>

        {/* Structured amount row (tabular-nums) */}
        <div className="mt-5 flex items-center justify-between rounded-[14px] bg-[#F5F5F7] px-4 py-3.5 ring-1 ring-inset ring-black/[0.04]">
          <span className="text-[13.5px] font-medium text-neutral-600">Monthly plan</span>
          <span className="text-[17px] font-semibold tracking-[-0.015em] text-neutral-900 tabular-nums">
            {MONTHLY_AED} AED
            <span className="ml-1 text-[13px] font-normal text-neutral-500">/ month</span>
          </span>
        </div>

        <p className="mt-4 text-center text-[13px] leading-[1.45] text-neutral-500 text-pretty">
          Already arranged payment for this month? Tap OK to confirm you have seen this reminder.
        </p>

        {/* Full-width pill CTA */}
        <button
          type="button"
          onClick={handleAck}
          className="mt-5 flex min-h-[46px] w-full items-center justify-center rounded-full bg-primary-600 px-6 text-[15px] font-semibold tracking-[-0.01em] text-white shadow-[0_1px_2px_rgba(0,102,204,0.28)] transition-colors hover:bg-primary-700"
        >
          OK
        </button>
      </div>
    </div>,
    document.body
  )
}
