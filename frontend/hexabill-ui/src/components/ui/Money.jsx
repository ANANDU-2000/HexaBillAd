/**
 * Clarity money display: small grey currency code before a tabular figure with thousands separators.
 * Presentation only; the value passed in is shown exactly (2 decimals unless `decimals` says otherwise).
 */
export function formatMoneyNumber(value, decimals = 2) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  return safe.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

export default function Money({ value, currency = 'AED', decimals = 2, className = '', codeClassName = '', signed = false }) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  const negative = safe < 0
  return (
    <span className={`hb-num whitespace-nowrap ${className}`}>
      <span className={`me-[0.25em] align-baseline text-[0.56em] font-semibold tracking-normal text-neutral-500 ${codeClassName}`}>{currency}</span>
      {negative ? '\u2212' : signed && safe > 0 ? '+' : ''}
      {formatMoneyNumber(Math.abs(safe), decimals)}
    </span>
  )
}
