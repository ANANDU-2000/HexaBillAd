import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, ShoppingCart, Wallet, Receipt, Truck, Banknote, UserPlus, PackagePlus, ChevronDown, ChevronRight } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { getQuickCreateActions } from '../navigation/quickCreate.js'
import MobileSheet from './mobile/MobileSheet'

const ICONS = { ShoppingCart, Wallet, Receipt, Truck, Banknote, UserPlus, PackagePlus }

function ActionList ({ actions, onPick, variant }) {
  const sheet = variant !== 'menu'
  return (
    <ul className={sheet ? 'divide-y divide-neutral-100' : 'py-1'} role={sheet ? undefined : 'none'}>
      {actions.map((a) => {
        const Icon = ICONS[a.icon] || Plus
        return (
          <li key={a.id} role={sheet ? undefined : 'none'}>
            <button
              type="button"
              role={sheet ? undefined : 'menuitem'}
              onClick={() => onPick(a)}
              className={sheet
                ? 'group flex min-h-[60px] w-full items-center gap-3.5 px-4 py-2.5 text-left transition-colors hover:bg-neutral-50 active:bg-neutral-100 focus-visible:bg-neutral-50'
                : 'flex min-h-[48px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-neutral-50 focus-visible:bg-neutral-50'}
              data-quick-create={a.id}
            >
              <span className={sheet
                ? 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-neutral-700 transition-colors group-hover:bg-white'
                : 'shrink-0'}>
                <Icon className={sheet ? 'h-5 w-5' : 'h-5 w-5 text-neutral-500'} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className={sheet ? 'block text-[15px] font-semibold leading-snug text-text-primary' : 'block text-sm font-medium text-text-primary'}>{a.label}</span>
                <span className="block truncate text-xs text-neutral-500">{a.hint}</span>
              </span>
              {sheet && <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300" strokeWidth={2} aria-hidden />}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Phone: bottom sheet opened from the bottom navigation. */
export function QuickCreateSheet ({ open, onClose }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const actions = getQuickCreateActions(user)
  const pick = (a) => { onClose(); navigate(a.href) }
  return (
    <MobileSheet open={open} onClose={onClose} title="Create" size="sm">
      <ActionList actions={actions} onPick={pick} variant="sheet" />
    </MobileSheet>
  )
}

/** Tablet/desktop: "New" menu in the top bar. */
// quiet: a plain "+" for pages that already have their own main button on the same line.
export function QuickCreateMenu ({ quiet = false }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const actions = getQuickCreateActions(user)

  useEffect(() => {
    if (!open) return undefined
    const onDoc = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (actions.length === 0) return null
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={quiet
          ? 'flex h-9 w-9 items-center justify-center rounded-full bg-[rgba(118,118,128,0.14)] text-neutral-800 transition-colors hover:bg-[rgba(118,118,128,0.22)]'
          : 'btn btn-primary h-9 min-h-[36px] gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold'}
        aria-label={quiet ? 'New' : undefined}
        title={quiet ? 'New' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden />{!quiet && <> New <ChevronDown className="h-3.5 w-3.5 opacity-80" aria-hidden /></>}
      </button>
      {open && (
        <div role="menu" aria-label="Create" className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-2xl bg-white/95 p-1.5 shadow-lg backdrop-blur-xl">
          <ActionList actions={actions} onPick={(a) => { setOpen(false); navigate(a.href) }} variant="menu" />
        </div>
      )}
    </div>
  )
}
