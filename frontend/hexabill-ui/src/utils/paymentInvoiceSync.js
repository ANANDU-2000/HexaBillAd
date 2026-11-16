// Instant, optimistic invoice patching after a confirmed payment.
// The server response is authoritative; this only avoids waiting for a full ledger reload.

function numberOrNull (value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function updatedInvoicesFromPaymentResponse (response) {
  const data = response?.data ?? response
  const list = data?.updatedInvoices ?? data?.UpdatedInvoices
  if (Array.isArray(list) && list.length > 0) return list
  const single = data?.invoice ?? data?.Invoice
  return single ? [single] : []
}

function normalizedInvoice (invoice) {
  const id = invoice?.id ?? invoice?.Id
  const invoiceNo = invoice?.invoiceNo ?? invoice?.InvoiceNo
  const paid = numberOrNull(invoice?.paidAmount ?? invoice?.PaidAmount)
  const outstanding = numberOrNull(invoice?.outstandingAmount ?? invoice?.OutstandingAmount)
  const status = String(invoice?.status ?? invoice?.Status ?? '')
  return {
    id: id == null ? null : String(id),
    invoiceNo: invoiceNo == null ? null : String(invoiceNo),
    paid,
    outstanding,
    status
  }
}

/**
 * Patch one invoice list in place. Rows may use camelCase or PascalCase and may be
 * current invoices (`grandTotal`) or outstanding rows (`balanceAmount`).
 */
export function patchInvoicesAfterPayment (rows, updatedInvoices) {
  if (!Array.isArray(rows) || rows.length === 0) return rows
  const updates = (updatedInvoices || []).map(normalizedInvoice).filter(Boolean)
  if (updates.length === 0) return rows
  const byId = new Map(updates.filter(u => u.id != null).map(u => [u.id, u]))
  const byNo = new Map(updates.filter(u => u.invoiceNo).map(u => [u.invoiceNo, u]))

  return rows.map(row => {
    if (!row || typeof row !== 'object') return row
    const rowId = row.id ?? row.Id
    const rowNo = row.invoiceNo ?? row.InvoiceNo ?? row.invoiceNumber ?? row.InvoiceNumber ?? row.legacyInvoiceNumber
    const update = (rowId != null ? byId.get(String(rowId)) : null) || (rowNo ? byNo.get(String(rowNo)) : null)
    if (!update) return row

    const paid = update.paid ?? numberOrNull(row.paidAmount ?? row.PaidAmount) ?? 0
    const total = numberOrNull(row.grandTotal ?? row.GrandTotal ?? row.total ?? row.Total) ?? 0
    const returned = numberOrNull(row.returnedAmount ?? row.ReturnedAmount) ?? 0
    const outstanding = update.outstanding != null
      ? update.outstanding
      : Math.max(0, total - paid - returned)
    const status = update.status || (outstanding <= 0.005 ? 'Paid' : paid > 0 ? 'Partial' : 'Pending')

    return {
      ...row,
      paidAmount: paid,
      balanceAmount: outstanding,
      outstandingAmount: outstanding,
      paymentStatus: status
    }
  })
}

/** Header/customer summaries stay in sync with the same response. */
export function paymentCustomerFromResponse (response) {
  const data = response?.data ?? response
  const customer = data?.customer ?? data?.Customer
  if (!customer) return null
  return {
    ...customer,
    id: customer.id ?? customer.Id,
    balance: customer.balance ?? customer.Balance
  }
}

function findInvoiceUpdate (row, updates) {
  if (!row || !Array.isArray(updates) || updates.length === 0) return null
  const rowIds = [row.id, row.saleId, row.operatingSaleId, row.legacyInvoiceId]
    .filter(v => v != null)
    .map(v => String(v))
  const rowNo = row.invoiceNo ?? row.invoiceNumber ?? row.legacyInvoiceNumber
  for (const update of updates) {
    const updateId = update?.id ?? update?.Id
    if (updateId != null) {
      const id = String(updateId)
      if (rowIds.includes(id) || rowIds.includes(String(-Number(id)))) return update
    }
    const updateNo = update?.invoiceNo ?? update?.InvoiceNo
    if (rowNo && updateNo && String(rowNo) === String(updateNo)) return update
  }
  return null
}

function statusFor (paid, outstanding) {
  return outstanding <= 0.005 ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid'
}

/** Sales Ledger rows use paidAmount / realPending / status. */
export function patchSalesLedgerAfterPayment (rows, updates, customer = null) {
  if (!Array.isArray(rows) || updates.length === 0) return rows
  return rows.map(row => {
    if (!row || row.type !== 'Sale') return row
    const update = findInvoiceUpdate(row, updates)
    if (!update) return row
    const paid = update.paid ?? update.paidAmount ?? update.PaidAmount ?? (Number(row.paidAmount) || 0)
    const outstanding = update.outstanding ?? update.outstandingAmount ?? update.OutstandingAmount
      ?? Math.max(0, (Number(row.grandTotal) || 0) - Number(paid))
    return {
      ...row,
      paidAmount: paid,
      realPending: outstanding,
      realGotPayment: paid,
      status: update.status || statusFor(paid, outstanding),
      customerBalance: customer?.balance ?? row.customerBalance
    }
  })
}

/** Billing History rows use paidAmount / outstandingBalance / paymentStatus. */
export function patchBillingHistoryAfterPayment (rows, updates) {
  if (!Array.isArray(rows) || updates.length === 0) return rows
  return rows.map(row => {
    if (!row || row.isDeleted) return row
    const update = findInvoiceUpdate(row, updates)
    if (!update) return row
    const paid = update.paid ?? update.paidAmount ?? update.PaidAmount ?? (Number(row.paidAmount) || 0)
    const outstanding = update.outstanding ?? update.outstandingAmount ?? update.OutstandingAmount
      ?? Math.max(0, (Number(row.grandTotal) || 0) - Number(paid))
    return {
      ...row,
      paidAmount: paid,
      outstandingBalance: outstanding,
      paymentStatus: update.status || statusFor(paid, outstanding)
    }
  })
}

/** Pending Bills rows group bills under a customer; remove cleared bills and recompute the total. */
export function patchPendingBillsAfterPayment (rows, updates) {
  if (!Array.isArray(rows) || updates.length === 0) return rows
  return rows.map(row => {
    if (!row || !Array.isArray(row.bills)) return row
    const bills = row.bills.map(bill => {
      const update = findInvoiceUpdate(bill, updates)
      if (!update) return bill
      const paid = update.paid ?? update.paidAmount ?? (Number(bill.paidAmount) || 0)
      const outstanding = update.outstanding ?? update.outstandingAmount
        ?? Math.max(0, (Number(bill.grandTotal) || 0) - Number(paid))
      return { ...bill, paidAmount: paid, balanceDue: outstanding }
    }).filter(bill => (Number(bill.balanceDue) || 0) > 0.005)
    return {
      ...row,
      bills,
      pendingBillCount: bills.length,
      totalOutstanding: Math.round(bills.reduce((sum, bill) => sum + (Number(bill.balanceDue) || 0), 0) * 100) / 100
    }
  }).filter(row => (Number(row.totalOutstanding) || 0) > 0.005 || (row.bills?.length || 0) > 0)
}

/** Payments page: insert the committed row immediately, or replace it when it is already present. */
export function upsertSavedPayment (rows, payment) {
  if (!Array.isArray(rows) || !payment) return rows
  const id = payment.id ?? payment.Id
  if (id == null) return rows
  const normalized = {
    ...payment,
    id,
    customerId: payment.customerId ?? payment.CustomerId,
    customerName: payment.customerName ?? payment.CustomerName,
    amount: payment.amount ?? payment.Amount,
    mode: payment.mode ?? payment.Mode ?? payment.method ?? payment.Method,
    status: payment.status ?? payment.Status,
    paymentDate: payment.paymentDate ?? payment.PaymentDate,
    reference: payment.reference ?? payment.Reference,
    invoiceNo: payment.invoiceNo ?? payment.InvoiceNo
  }
  const index = rows.findIndex(row => String(row?.id) === String(id))
  if (index < 0) return [normalized, ...rows]
  const copy = rows.slice()
  copy[index] = { ...copy[index], ...normalized }
  return copy
}
