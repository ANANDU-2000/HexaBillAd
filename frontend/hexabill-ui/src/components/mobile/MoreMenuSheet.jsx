import { navTileColor } from '../../navigation/navTiles'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, Search } from 'lucide-react'
import MobileSheet from './MobileSheet'
import { useAuth } from '../../hooks/useAuth'
import { openAssistant } from '../../features/assistant/assistantStore'
import { visibleMoreMenu, isItemActive } from '../../navigation/moreMenuConfig'

/**
 * MoreMenuSheet — the "More" bottom sheet (mobile primary >5-tab overflow).
 *
 * Lists every remaining tenant route (grouped: MAIN / BUSINESS / OPERATIONS /
 * INSIGHTS / SYSTEM / ACCOUNT) from the shared moreMenuConfig, with a search
 * field, active-route highlighting and a Sign out action. Built on MobileSheet
 * (Escape + backdrop + docs scroll-lock handled there).
 *
 * Android hardware back: a `pushState` sentinel is pushed while open; popping
 * it closes the sheet. Navigation away (route or Sign out) disarms the sentinel
 * so the pop doesn't yank the user back.
 */
const MoreMenuSheet = ({ open, onClose }) => {
  const { user, logout, impersonatedTenantId } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [query, setQuery] = useState('')
  const sentinelRef = useRef(false)

  const groups = visibleMoreMenu(user, {
    isImpersonating: !!impersonatedTenantId,
    hideBottomNav: true,
  })

  // Android back: push a sentinel entry while open; popping it closes the sheet.
  useEffect(() => {
    if (!open) return
    history.pushState(null, '')
    sentinelRef.current = true
    const onPop = () => {
      if (sentinelRef.current) {
        sentinelRef.current = false
        onClose && onClose()
      }
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (sentinelRef.current) {
        sentinelRef.current = false
        history.back()
      }
    }
  }, [open, onClose])

  // Fresh search each time the sheet opens
  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  const close = () => onClose && onClose()

  /** Navigate to a route: disarm the sentinel first so back() doesn't revert the navigation. */
  const go = (href) => {
    sentinelRef.current = false
    navigate(href)
    close()
  }

  const signOut = () => {
    sentinelRef.current = false
    logout()
    close()
  }

  const q = query.trim().toLowerCase()
  const visible = q
    ? groups
        .map((g) => ({ ...g, items: g.items.filter((it) => `${it.label} ${it.description || ''}`.toLowerCase().includes(q)) }))
        .filter((g) => g.items.length)
    : groups

  const box = (active) =>
    `flex items-center gap-3 min-h-14 px-3.5 py-2.5 transition-colors active:bg-neutral-100 ${
      active ? 'bg-primary-50' : 'bg-white'
    }`

  return (
    <MobileSheet
      open={open}
      onClose={close}
      title="More"
      ariaLabel="More options"
    >
      <div>
        {/* Sticky search */}
        <div className="sticky top-0 z-10 bg-white border-b border-neutral-100 px-4 pt-3 pb-3">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" aria-hidden />
            <input aria-label="Search for a section"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search for a section…"
              autoFocus
              className="w-full pl-10 pr-4 min-h-[44px] text-base border border-transparent rounded-xl bg-[rgba(118,118,128,0.12)] focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
            />
          </div>
        </div>

        {!q && (
          <div className="px-4 pt-3">
            <button
              type="button"
              data-testid="more-ask-agent"
              onClick={() => { sentinelRef.current = false; close(); openAssistant() }}
              className="flex w-full items-center justify-between min-h-14 px-3 py-2.5 rounded-xl border border-primary-300 bg-primary-50 text-left"
            >
              <span>
                <span className="block text-sm font-medium text-text-primary">Ask the agent</span>
                <span className="block text-xs text-text-secondary">Find a customer, check a balance, draft an entry</span>
              </span>
              <ChevronRight className="h-4 w-4 text-neutral-400" aria-hidden />
            </button>
          </div>
        )}

        {visible.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-text-secondary">No results match your search.</p>
        ) : (
          <div className="space-y-5 bg-neutral-50 px-4 py-3">
            {visible.map((group) => (
              <section key={group.id}>
                <h2 className="mb-1.5 px-4 text-[13px] font-normal text-neutral-500">
                  {group.label}
                </h2>
                <ul className="flex flex-col divide-y divide-neutral-100 overflow-hidden rounded-2xl bg-white shadow-card">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const active = isItemActive(pathname, item)
                    const isSignOut = item.action?.type === 'signOut'
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => (isSignOut ? signOut() : go(item.href))}
                          className={`${box(active)} w-full text-left`}
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]" style={{ backgroundColor: `${navTileColor(item.id)}1F`, color: navTileColor(item.id) }}>
                            <Icon className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block text-[15px] ${isSignOut ? 'font-medium text-error' : active ? 'font-semibold text-primary-700' : 'font-normal text-text-primary'}`}
                            >
                              {item.label}
                            </span>
                            {item.description && (
                              <span className="block text-[13px] leading-snug text-text-secondary">{item.description}</span>
                            )}
                          </span>
                          {!isSignOut && <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
            {/* Safe-area spacer (home indicator) */}
            <div aria-hidden style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }} />
          </div>
        )}
      </div>
    </MobileSheet>
  )
}

export default MoreMenuSheet