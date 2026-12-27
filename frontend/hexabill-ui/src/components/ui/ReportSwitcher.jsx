/**
 * Report picker in two levels, both always visible on tablet and desktop:
 * 1. Report areas (Sales, Receivables, ...) as underline tabs: they are navigation, so they sit at the top.
 * 2. The reports inside the active area as quiet text pills right under them, tied to the area above;
 *    the period and filters share that row on the right, so the whole picker is two rows.
 * Phones get a single grouped select.
 *
 * groups: [{ label, tabs: [{ id, name, shortLabel }] }]
 * right: optional controls for the end of the second row (for example the period picker).
 */
export default function ReportSwitcher({ groups, activeId, onChange, right = null }) {
  const activeGroup = groups.find((g) => g.tabs.some((t) => t.id === activeId)) || groups[0]
  const pick = (id) => onChange(id)

  return (
    <div className="flex flex-col gap-2">
      {/* Phones: one grouped select */}
      <select
        aria-label="Report"
        value={activeId}
        onChange={(e) => pick(e.target.value)}
        className="min-h-11 w-full rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[16px] font-medium text-text-primary md:hidden"
      >
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.tabs.map((t) => <option key={t.id} value={t.id} data-short={t.shortLabel || t.name}>{t.name}</option>)}
          </optgroup>
        ))}
      </select>

      {/* Tablet and up, level 1: report areas */}
      <div role="tablist" aria-label="Report areas" className="hidden flex-wrap gap-x-1 border-b border-neutral-200 md:flex">
        {groups.map((g) => {
          const isActive = g === activeGroup
          return (
            <button
              key={g.label}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => { if (!isActive) pick(g.tabs[0].id) }}
              className={`relative -mb-px min-h-[44px] whitespace-nowrap border-b-2 px-3 text-[15px] font-medium transition-colors ${isActive ? 'border-primary-600 text-primary-700' : 'border-transparent text-neutral-600 hover:text-neutral-900'}`}
            >
              {g.label}
            </button>
          )
        })}
      </div>

      {/* Level 2: reports in the active area, then optional controls on the right */}
      <div className="hidden flex-wrap items-center gap-x-3 gap-y-2 md:flex">
        <div role="tablist" aria-label={`${activeGroup?.label} reports`} className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {activeGroup?.tabs.map((t) => {
            const active = t.id === activeId
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={t.shortLabel || t.name}
                onClick={() => pick(t.id)}
                className={`h-8 shrink-0 rounded-full px-3 text-[13px] font-medium transition-colors duration-150 ${active ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-black/[0.05] hover:text-text-primary'}`}
              >
                {t.shortLabel || t.name}
              </button>
            )
          })}
        </div>
        {right && <div className="ms-auto flex shrink-0 items-center gap-1">{right}</div>}
      </div>
      {right && <div className="flex items-center gap-1 md:hidden">{right}</div>}
    </div>
  )
}
