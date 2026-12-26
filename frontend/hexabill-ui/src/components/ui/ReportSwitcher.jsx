import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * One-row report picker. Group buttons open a list of that group's reports; the active group's
 * reports also sit beside them as an underlined tab strip. Phones get a single grouped select.
 *
 * groups: [{ label, tabs: [{ id, name, shortLabel }] }]
 */
export default function ReportSwitcher({ groups, activeId, onChange, right = null }) {
  const [openGroup, setOpenGroup] = useState(null)
  const rootRef = useRef(null)
  const activeGroup = groups.find((g) => g.tabs.some((t) => t.id === activeId)) || groups[0]

  useEffect(() => {
    if (!openGroup) return
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) setOpenGroup(null) }
    const onKey = (e) => { if (e.key === 'Escape') setOpenGroup(null) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [openGroup])

  const pick = (id) => { setOpenGroup(null); onChange(id) }

  return (
    <div ref={rootRef} className="flex flex-wrap items-center gap-2">
      {/* Phones: one grouped select */}
      <select
        aria-label="Report"
        value={activeId}
        onChange={(e) => pick(e.target.value)}
        className="min-h-11 flex-1 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[16px] font-medium text-text-primary md:hidden"
      >
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.tabs.map((t) => <option key={t.id} value={t.id} data-short={t.shortLabel || t.name}>{t.name}</option>)}
          </optgroup>
        ))}
      </select>

      {/* Tablet and up */}
      <div className="hidden items-center gap-1.5 md:flex">
        {groups.map((g) => {
          const isActive = g === activeGroup
          return (
            <div key={g.label} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openGroup === g.label}
                onClick={() => setOpenGroup(openGroup === g.label ? null : g.label)}
                className={`inline-flex h-9 items-center gap-1 rounded-full px-3.5 text-[14px] font-medium ${isActive ? 'bg-primary-50 text-primary-700' : 'bg-[rgba(118,118,128,0.12)] text-text-primary hover:bg-[rgba(118,118,128,0.18)]'}`}
              >
                {g.label}
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              </button>
              {openGroup === g.label && (
                <div role="menu" className="absolute left-0 top-full z-40 mt-1.5 min-w-[13rem] overflow-hidden rounded-xl bg-white/95 p-1 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.3)] ring-1 ring-black/[0.06] backdrop-blur-xl">
                  {g.tabs.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="menuitem"
                      aria-label={t.shortLabel || t.name}
                      onClick={() => pick(t.id)}
                      className={`block w-full rounded-lg px-3 py-2 text-left text-[14px] hover:bg-black/[0.05] ${t.id === activeId ? 'font-semibold text-primary-700' : 'text-text-primary'}`}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      

      <div role="tablist" aria-label={`${activeGroup?.label} reports`} className="order-2 hidden min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-[10px] bg-[rgba(118,118,128,0.12)] p-0.5 lg:flex xl:order-none">
        {activeGroup?.tabs.map((t) => {
          const active = t.id === activeId
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => pick(t.id)}
              className={`h-8 shrink-0 rounded-lg px-3 text-[13px] font-medium ${active ? 'hb-seg-on text-text-primary' : 'text-neutral-600 hover:text-text-primary'}`}
            >
              {t.shortLabel || t.name}
            </button>
          )
        })}
      </div>

      {right && <div className="ms-auto flex shrink-0 items-center gap-1">{right}</div>}
    </div>
  )
}
