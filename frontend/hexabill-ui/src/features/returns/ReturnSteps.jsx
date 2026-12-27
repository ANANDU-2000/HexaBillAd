const STEPS = ['Choose the invoice', 'Pick items', 'Confirm']

/** Where a return stands: 1 choose the invoice, 2 pick items, 3 confirm. */
export default function ReturnSteps({ current = 1 }) {
  return (
    <ol className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Return steps">
      {STEPS.map((label, i) => {
        const n = i + 1
        const state = n < current ? 'done' : n === current ? 'current' : 'next'
        return (
          <li key={label} className="contents">
            {i > 0 && <span aria-hidden="true" className="text-neutral-300">—</span>}
            <span aria-current={state === 'current' ? 'step' : undefined} className={`inline-flex items-center gap-2 ${state === 'current' ? 'font-semibold text-primary-700' : state === 'done' ? 'text-text-primary' : 'text-neutral-500'}`}>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${state === 'next' ? 'bg-neutral-200 text-neutral-600' : 'bg-primary-600 text-white'}`}>{state === 'done' ? '✓' : n}</span>
              {label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
