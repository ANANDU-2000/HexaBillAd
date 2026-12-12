// UI guidance only; receipt eligibility is checked again by the tenant-scoped server.

/** Normalize API payment rows (camelCase or PascalCase). */
export function normalizePaymentForReceipt (payment) {
  if (!payment || typeof payment !== 'object') return null
  const id = Number(payment.id ?? payment.Id)
  const rawStatus = payment.status ?? payment.Status
  const rawMode = payment.mode ?? payment.Mode ?? payment.method ?? payment.Method
  return {
    id: Number.isFinite(id) ? id : (payment.id ?? payment.Id),
    status: rawStatus == null ? '' : String(rawStatus),
    mode: rawMode == null ? '' : String(rawMode),
    amount: payment.amount ?? payment.Amount,
    saleReturnId: payment.saleReturnId ?? payment.SaleReturnId ?? null,
    isRefund: Boolean(payment.isRefund ?? payment.IsRefund),
    isSettlementAdjustment: Boolean(payment.isSettlementAdjustment ?? payment.IsSettlementAdjustment),
    // Starplus rows use LegacyPayments.Id, a different numeric space from Payments.Id.
    isLegacy: Boolean(payment.isLegacy ?? payment.IsLegacy ?? payment.legacyPaymentId ?? payment.LegacyPaymentId)
  }
}

/** Map a customer-ledger Payment row to a receipt-eligibility shape (camelCase or PascalCase). */
export function paymentFromCustomerLedgerEntry (entry) {
  if (!entry || String(entry.type || '').toLowerCase() !== 'payment') return null
  const isLegacy = Boolean(entry.isLegacy ?? entry.IsLegacy ?? entry.legacyPaymentId ?? entry.LegacyPaymentId)
  const id = entry.paymentId ?? entry.PaymentId ?? entry.legacyPaymentId ?? entry.LegacyPaymentId
  if (id == null || id === '') return null
  const amount = entry.credit ?? entry.amount ?? entry.realGotPayment ?? entry.Credit
  return {
    id,
    amount,
    status: entry.paymentLineStatus ?? entry.paymentStatus ?? entry.status ?? '',
    mode: entry.paymentMode ?? entry.PaymentMode,
    saleReturnId: entry.saleReturnId ?? entry.SaleReturnId,
    isRefund: entry.isRefund ?? entry.IsRefund,
    isSettlementAdjustment: entry.isSettlementAdjustment ?? entry.IsSettlementAdjustment,
    isLegacy
  }
}

export function canReceivePaymentReceipt (payment) {
  const p = normalizePaymentForReceipt(payment)
  if (!p || p.isSettlementAdjustment || p.isLegacy) return false
  const idNum = Number(p.id)
  return Number.isSafeInteger(idNum) && idNum > 0 &&
    p.status.toUpperCase() === 'CLEARED' &&
    Number.isFinite(Number(p.amount)) && Number(p.amount) > 0 &&
    p.saleReturnId == null && !p.isRefund &&
    ['CASH', 'CHEQUE', 'ONLINE', 'DEBIT'].includes(p.mode.toUpperCase())
}

/** Starplus historical rows print from LegacyPayments through the legacy receipt endpoint. */
export function canReceiveLegacyReceipt (payment) {
  const p = normalizePaymentForReceipt(payment)
  if (!p || !p.isLegacy) return false
  const idNum = Number(p.id)
  return Number.isSafeInteger(idNum) && idNum > 0 &&
    p.status.toUpperCase().startsWith('CLEAR') &&
    Number.isFinite(Number(p.amount)) && Number(p.amount) > 0 &&
    !p.isRefund
}

/** User-facing reason when a receipt action is blocked (UI only). */
export function receiptIneligibilityReason (payment) {
  const p = normalizePaymentForReceipt(payment)
  if (!p) return 'Payment not found.'
  if (p.isLegacy) {
    return 'Starplus legacy payment — use the Starplus receipt button on this row.'
  }
  if (p.isSettlementAdjustment) {
    return 'Settlement adjustments do not generate payment receipts.'
  }
  if (p.isRefund || p.saleReturnId != null) {
    return 'Refunds and return credits cannot be printed as payment receipts.'
  }
  const idNum = Number(p.id)
  if (!Number.isFinite(idNum) || idNum <= 0) return 'Save the payment before generating a receipt.'
  if (p.status.toUpperCase() !== 'CLEARED') {
    return `Only cleared payments can produce receipts (current status: ${p.status || 'unknown'}).`
  }
  if (!Number.isFinite(Number(p.amount)) || Number(p.amount) <= 0) {
    return 'Receipts require a positive payment amount.'
  }
  if (!['CASH', 'CHEQUE', 'ONLINE', 'DEBIT'].includes(p.mode.toUpperCase())) {
    return 'This payment mode cannot produce a customer receipt.'
  }
  return 'This payment cannot produce a receipt.'
}

export function currentReceiptSelection(payments, selectedIds) {
  const eligible = new Set(payments.filter(canReceivePaymentReceipt).map(payment => payment.id))
  return [...new Set(selectedIds)].filter(id => eligible.has(id))
}

export function paymentStatusLabel(payment) {
  const p = normalizePaymentForReceipt(payment)
  switch (p?.status.toUpperCase()) {
    case 'CLEARED': return p.mode.toUpperCase() === 'CHEQUE' ? 'Cleared' : 'Completed'
    case 'PENDING': return 'Pending'
    case 'RETURNED': return 'Returned'
    case 'VOID': return 'Cancelled'
    default: return 'Unknown'
  }
}

export function receiptSelectionSummary(payments, selectedIds, visiblePayments = payments) {
  const ids = currentReceiptSelection(payments, selectedIds)
  const selected = payments.filter(payment => ids.includes(payment.id))
  const visibleIds = visiblePayments.filter(canReceivePaymentReceipt).map(payment => payment.id)
  return {
    ids, visibleIds,
    total: Math.round(selected.reduce((sum,payment) => sum + Number(payment.amount),0) * 100) / 100,
    customerCount: new Set(selected.map(payment => String(payment.customerId ?? payment.CustomerId ?? 'cash'))).size,
    allVisibleSelected: visibleIds.length > 0 && visibleIds.every(id => ids.includes(id)),
  }
}

export function toggleVisibleReceiptSelection(selectedIds, visibleIds) {
  if (visibleIds.every(id => selectedIds.includes(id))) return selectedIds.filter(id => !visibleIds.includes(id))
  return [...new Set([...selectedIds,...visibleIds])]
}

// Keep only selected rows from other pages; current server rows replace cached metadata.
// The caller resets this in-memory collection whenever its authenticated scope changes.
export function mergeSelectedPaymentRecords(previous, current, selectedIds) {
  const selected = new Set(selectedIds)
  const rows = new Map(previous.filter(row => selected.has(row.id)).map(row => [row.id, row]))
  for (const row of current) rows.set(row.id, row)
  return [...rows.values()]
}
