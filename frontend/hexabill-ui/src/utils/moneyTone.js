// Money colour rules from docs/uiux/DESIGN-SYSTEM.md, in one place so every page agrees.
//   due / overdue  a customer owes you        red   "Due" / "Overdue"
//   payable        you owe a supplier         red   "To pay"
//   paid           money received or paid     green
//   out            money going out            red   shown with a minus sign
//   profit         profit                     green; a loss is red with "Loss"
//   credit         credit or advance          green "Credit"
//   anything else  totals, prices, sales, VAT black
//   zero / unknown                            quiet neutral
// A word or a sign always goes with the colour, so colour is never the only signal.
export function moneyTone (kind, value) {
  const n = Number(value) || 0
  if (n === 0) return 'text-neutral-500'
  if (kind === 'paid') return n > 0 ? 'text-success-fg' : 'text-neutral-800'
  if (kind === 'due' || kind === 'payable') return n > 0 ? 'text-error-fg' : 'text-success-fg'
  if (kind === 'overdue') return n > 0 ? 'text-error-fg' : 'text-neutral-800'
  if (kind === 'profit') return n > 0 ? 'text-success-fg' : 'text-error-fg'
  if (kind === 'out') return 'text-error-fg'
  if (kind === 'credit') return 'text-success-fg'
  return 'text-neutral-800'
}

// Short word shown beside a coloured amount. Empty when the amount is zero.
export function moneyWord (kind, value) {
  const n = Number(value) || 0
  if (n === 0) return ''
  if (kind === 'due') return n > 0 ? 'Due' : 'Credit'
  if (kind === 'payable') return n > 0 ? 'To pay' : 'Credit'
  if (kind === 'overdue') return n > 0 ? 'Overdue' : ''
  if (kind === 'profit') return n < 0 ? 'Loss' : ''
  if (kind === 'credit') return 'Credit'
  return ''
}
