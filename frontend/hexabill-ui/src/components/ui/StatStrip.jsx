import { moneyText } from './Money'

// Money carries meaning by colour, with the label beside it: green received, orange owed, red overdue.
const TONES = {
  danger: { cell: 'bg-error-bg', figure: 'text-error-fg' },
  warning: { cell: 'bg-warning-bg', figure: 'text-warning-fg' },
  positive: { cell: 'bg-success-bg', figure: 'text-success-fg' },
  muted: { cell: '', figure: 'text-neutral-500' },
}

/**
 * A few headline figures in one surface, separated by hairlines (not a box per number).
 * items: [{ label, value (node), hint?, tone?: 'danger' | 'warning' | 'positive' | 'muted' }]. Currency strings get the shared figure style. Wraps to two columns on phones.
 */
export default function StatStrip({ items = [], className = '' }) {
  const shown = items.filter(Boolean)
  // Phones: two columns. With three figures the first takes the full first row, so no figure is squeezed.
  const odd = shown.length % 2 === 1
  return (
    <dl className={`grid grid-cols-2 overflow-hidden rounded-2xl bg-white shadow-card sm:flex sm:divide-x sm:divide-black/[0.06] ${className}`}>
      {shown.map((it, i) => {
        const pos = odd ? i + 1 : i // position in the phone grid once the first item spans two columns
        const spans = odd && i === 0
        return (
          <div key={it.label} className={`min-w-0 px-3.5 py-2.5 sm:flex-1 sm:px-4 ${TONES[it.tone]?.cell || ''} ${spans ? 'max-sm:col-span-2' : ''} ${!spans && pos % 2 === 1 ? 'max-sm:border-l max-sm:border-black/[0.06]' : ''} ${pos >= 2 ? 'max-sm:border-t max-sm:border-black/[0.06]' : ''}`}>
            <dt className="truncate text-[13px] font-medium" style={{ color: it.color || '#6E6E73' }}>{it.label}</dt>
            <dd className={`mt-0.5 truncate text-[18px] font-bold sm:text-[22px] tabular-nums tracking-[-0.02em] ${TONES[it.tone]?.figure || 'text-text-primary'}`}>{moneyText(it.value)}</dd>
            {it.hint && <dd className="mt-0.5 truncate text-[12.5px] text-neutral-500">{it.hint}</dd>}
          </div>
        )
      })}
    </dl>
  )
}
