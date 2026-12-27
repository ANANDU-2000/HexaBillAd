import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronRight, Search } from 'lucide-react'
import { navTileColor } from '../../navigation/navTiles'
import { useAuth } from '../../hooks/useAuth'
import { visibleMoreMenu, isItemActive } from '../../navigation/moreMenuConfig'

/** Every tool in one searchable index, grouped like the sidebar, so nothing is hard to find. */
const MorePage = () => {
  const { user, impersonatedTenantId } = useAuth()
  const { pathname } = useLocation()

  const [q, setQ] = useState('')
  const all = visibleMoreMenu(user, {
    isImpersonating: !!impersonatedTenantId,
    hideShell: true,
  })
  const needle = q.trim().toLowerCase()
  const groups = all
    .map((g) => ({ ...g, items: g.items.filter((i) => !needle || `${i.label} ${i.description || ''}`.toLowerCase().includes(needle)) }))
    .filter((g) => g.items.length > 0)

  return (
    <div className="w-full max-w-5xl">
      <header className="mb-4">
        <h1 className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary">All tools</h1>
        <p className="mt-0.5 text-[15px] text-neutral-500">Every part of HexaBill in one place. Search or pick a tool.</p>
      </header>
      <label className="relative mb-6 block max-w-md">
        <span className="sr-only">Search tools</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tools" className="min-h-[44px] w-full rounded-xl border-0 bg-[rgba(118,118,128,0.12)] pl-9 pr-3 text-[16px] focus:outline-none focus:ring-2 focus:ring-primary-500/40" />
      </label>

      {groups.length === 0 ? (
        <p className="text-sm text-text-secondary">No tools match your search.</p>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`more-${group.id}`}>
              <h2
                id={`more-${group.id}`}
                className="mb-2 text-[13px] font-semibold text-neutral-500"
              >
                {group.label}
              </h2>
              <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((item) => {
                  const Icon = item.icon
                  const active = isItemActive(pathname, item)
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={`group flex h-full items-center gap-3 rounded-2xl p-3.5 shadow-card transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${active ? 'bg-primary-50' : 'bg-white hover:bg-neutral-50'}`}
                      >
                        <span className="hb-navtile !h-10 !w-10 !rounded-[11px]" style={{ '--c': navTileColor(item.id) }}>
                          <Icon className="h-5 w-5" strokeWidth={2.2} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-sm font-semibold ${active ? 'text-primary-700' : 'text-text-primary'}`}>
                            {item.label}
                          </span>
                          {item.description && (
                            <span className="mt-0.5 block text-xs leading-snug text-text-secondary">
                              {item.description}
                            </span>
                          )}
                        </span>
                        <ChevronRight
                          className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-hover:translate-x-0.5 group-hover:text-primary-600"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

export default MorePage
