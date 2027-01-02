import { moneyTone, moneyWord } from '../../utils/moneyTone.js'
/**
 * Clarity money display: small grey currency code before a tabular figure with thousands separators.
 * Presentation only; the value passed in is shown exactly (2 decimals unless `decimals` says otherwise).
 */
export function formatMoneyNumber(value, decimals = 2) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  return safe.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

// "1,234.56 AED", "AED 1,234.56", "-12.00 AED", "50.00 AED credit": currency text that screens build
// with formatCurrency. Matched exactly, so labels and sentences are never touched.
const MONEY_TEXT = /^\s*(AED\s*)?([-\u2212])?\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(AED)?(\s+credit)?\s*$/

/** Turn a plain currency string into the shared figure style; anything else is returned as it is. */
export function moneyText(node) {
  if (typeof node !== 'string') return node
  const m = node.match(MONEY_TEXT)
  if (!m || (!m[1] === !m[4])) return node
  const amount = Number(m[3].replace(/,/g, '')) * (m[2] ? -1 : 1)
  const decimals = (m[3].split('.')[1] || '').length
  return (
    <>
      <Money value={amount} decimals={decimals} />
      {m[5] ? <span className="ms-1 text-[0.6em] font-medium text-neutral-500">credit</span> : null}
    </>
  )
}

/**
 * kind: what the figure means ('due' | 'overdue' | 'payable' | 'paid' | 'out' | 'profit' | 'credit'); it sets the
 * colour from utils/moneyTone.js. Leave it out for totals, prices and sales, which stay black.
 * word adds the matching word ("Due", "To pay", "Loss"...) where nothing nearby already says it.
 */
export default function Money({ value, currency = 'AED', decimals = 2, className = '', codeClassName = '', signed = false, kind, word = false }) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  const negative = safe < 0 || (kind === 'out' && safe > 0)
  const label = word ? moneyWord(kind, safe) : ''
  return (
    <span className={`hb-num whitespace-nowrap ${className} ${kind ? moneyTone(kind, safe) : ''}`}>
      <span className={`me-[0.25em] align-baseline text-[max(0.56em,10px)] font-semibold tracking-normal text-neutral-500 ${codeClassName}`}>{currency}</span>
      {negative ? '\u2212' : signed && safe > 0 ? '+' : ''}
      {formatMoneyNumber(Math.abs(safe), decimals)}
      {label ? <span className="ms-1 text-[max(0.56em,11px)] font-semibold tracking-normal">{label}</span> : null}
    </span>
  )
}
