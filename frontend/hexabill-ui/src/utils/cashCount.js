/**
 * P1-04: optional note and coin counter for the daily close.
 * Pure helpers so the arithmetic is tested without React. Totals are computed in fils
 * (integer hundredths) so 0.25 + 0.50 coins never drift.
 */
export const AED_DENOMINATIONS = [
  { value: 1000, label: '1000', kind: 'note' },
  { value: 500, label: '500', kind: 'note' },
  { value: 200, label: '200', kind: 'note' },
  { value: 100, label: '100', kind: 'note' },
  { value: 50, label: '50', kind: 'note' },
  { value: 20, label: '20', kind: 'note' },
  { value: 10, label: '10', kind: 'note' },
  { value: 5, label: '5', kind: 'note' },
  { value: 1, label: '1', kind: 'coin' },
  { value: 0.5, label: '0.50', kind: 'coin' },
  { value: 0.25, label: '0.25', kind: 'coin' }
]

/** Parses a typed quantity. Empty, negative, fractional or non-numeric input counts as 0. */
export function parseQuantity(raw) {
  if (raw == null || raw === '') return 0
  const n = Number(String(raw).trim())
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return 0
  return n
}

/** Total of a { [denominationValue]: quantity } map, rounded to 2 decimals. */
export function cashCountTotal(quantities, denominations = AED_DENOMINATIONS) {
  if (!quantities) return 0
  let fils = 0
  for (const d of denominations) {
    const qty = parseQuantity(quantities[d.value] ?? quantities[String(d.value)])
    fils += qty * Math.round(d.value * 100)
  }
  return fils / 100
}

/** True when at least one denomination has a positive quantity. */
export function hasCashCount(quantities, denominations = AED_DENOMINATIONS) {
  if (!quantities) return false
  return denominations.some((d) => parseQuantity(quantities[d.value] ?? quantities[String(d.value)]) > 0)
}

/** Opening cash differs from the carried-over value (only when there is a previous close). */
export function openingDiffersFromCarryOver(openingCash, preview) {
  if (!preview || preview.suggestedFromCloseId == null) return false
  const typed = Number(openingCash)
  const value = Number.isFinite(typed) ? typed : 0
  return Math.abs(value - Number(preview.suggestedOpeningCash || 0)) > 0.005
}
