import { moneyText } from './Money'

/**
 * A few headline figures in one surface, separated by hairlines (not a box per number).
 * items: [{ label, value (node), hint?, tone?: 'danger' | 'positive' | 'muted' }]. Currency strings get the shared figure style. Wraps to two columns on phones.
 */
export default function StatStrip({ items = [], className = '' }) {
  const shown = items.filter(Boolean)
  const cols = shown.length === 3 ? 3 : 2
  return (
    <dl className={`grid ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'} overflow-hidden rounded-2xl bg-white shadow-card sm:flex sm:divide-x sm:divide-black/[0.06] ${className}`}>
      {shown.map((it, i) => (
        <div key={it.label} className={`min-w-0 px-3.5 py-3 sm:px-4 sm:flex-1 sm:px-5 ${i % cols !== 0 ? 'max-sm:border-l max-sm:border-black/[0.06]' : ''} ${i >= cols ? 'max-sm:border-t max-sm:border-black/[0.06]' : ''}`}>
          <dt className="truncate text-[13px] font-medium" style={{ color: it.color || '#6E6E73' }}>{it.label}</dt>
          <dd className={`mt-0.5 text-[18px] font-bold sm:text-[22px] tabular-nums tracking-[-0.02em] ${it.tone === 'danger' ? 'text-error-fg' : it.tone === 'positive' ? 'text-success-fg' : it.tone === 'muted' ? 'text-neutral-500' : 'text-text-primary'}`}>{moneyText(it.value)}</dd>
          {it.hint && <dd className="mt-0.5 truncate text-[12.5px] text-neutral-500">{it.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}
