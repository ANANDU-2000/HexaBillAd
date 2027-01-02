/**
 * One line about the payment that made "possible duplicate" appear, from the payments already loaded,
 * so nobody has to search the list for its bill or reference. Empty when it is not in the list.
 */
export function describeSameDayPayment (payments, { amount, date }) {
  const day = String(date || '').slice(0, 10)
  const found = (payments || [])
    .filter((p) => String(p.status || '').toUpperCase() !== 'VOID' &&
      Math.abs(Number(p.amount) - Number(amount)) < 0.01 && String(p.paymentDate || '').slice(0, 10) === day)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0]
  if (!found) return ''
  const bill = found.invoiceNo || found.legacyInvoiceNumber
  const entered = found.createdAt ? new Date(found.createdAt) : null
  return [
    bill ? `for bill ${bill}` : 'without a bill',
    found.mode,
    found.reference ? `ref ${found.reference}` : '',
    entered && !Number.isNaN(entered.getTime()) ? `entered ${entered.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '',
  ].filter(Boolean).join(', ')
}
