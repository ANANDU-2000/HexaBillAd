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
