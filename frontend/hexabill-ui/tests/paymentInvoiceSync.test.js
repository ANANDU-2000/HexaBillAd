import test from 'node:test'
import assert from 'node:assert/strict'
import {
  patchBillingHistoryAfterPayment,
  patchInvoicesAfterPayment,
  patchPendingBillsAfterPayment,
  patchSalesLedgerAfterPayment,
  paymentCustomerFromResponse,
  updatedInvoicesFromPaymentResponse,
  upsertSavedPayment
} from '../src/utils/paymentInvoiceSync.js'

test('extracts updated invoices from create and allocation responses', () => {
  const single = { success: true, data: { invoice: { id: 1, invoiceNo: 'A', paidAmount: 10, outstandingAmount: 0, status: 'Paid' } } }
  assert.equal(updatedInvoicesFromPaymentResponse(single).length, 1)
  const batch = { data: { updatedInvoices: [{ id: 1 }, { id: 2 }] } }
  assert.equal(updatedInvoicesFromPaymentResponse(batch).length, 2)
  assert.deepEqual(updatedInvoicesFromPaymentResponse({ success: true, data: {} }), [])
})

test('flips a modern bill from Pending to Paid without a refetch', () => {
  const rows = [{ id: 1, invoiceNo: 'FIXTURE-1', grandTotal: 100, paidAmount: 0, paymentStatus: 'Pending' }]
  const [row] = patchInvoicesAfterPayment(rows, [{ id: 1, paidAmount: 100, outstandingAmount: 0, status: 'Paid' }])
  assert.equal(row.paidAmount, 100)
  assert.equal(row.paymentStatus, 'Paid')
  assert.equal(row.balanceAmount, 0)
})

test('keeps a partial balance and matches legacy rows by invoice number', () => {
  const rows = [{ id: -101, invoiceNo: '2898', grandTotal: 1179.99, paidAmount: 0, balanceAmount: 1179.99, paymentStatus: 'Pending' }]
  const [row] = patchInvoicesAfterPayment(rows, [{ id: 999, invoiceNo: '2898', paidAmount: 500, outstandingAmount: 679.99, status: 'Partial' }])
  assert.equal(row.paidAmount, 500)
  assert.equal(row.balanceAmount, 679.99)
  assert.equal(row.paymentStatus, 'Partial')
})

test('customer balance comes from the same committed response', () => {
  assert.equal(paymentCustomerFromResponse({ data: { customer: { id: 7, balance: 42 } } }).balance, 42)
  assert.equal(paymentCustomerFromResponse({ data: { Customer: { Id: 7, Balance: 40 } } }).balance, 40)
  assert.equal(paymentCustomerFromResponse({ data: {} }), null)
})

test('Sales Ledger pending and status change together', () => {
  const rows = [{ type: 'Sale', saleId: 1, invoiceNo: 'A', grandTotal: 100, paidAmount: 0, realPending: 100, realGotPayment: 0, status: 'Unpaid' }]
  const [row] = patchSalesLedgerAfterPayment(rows, [{ id: 1, paid: 100, outstanding: 0, status: 'Paid' }], { balance: 0 })
  assert.equal(row.realPending, 0)
  assert.equal(row.realGotPayment, 100)
  assert.equal(row.status, 'Paid')
  assert.equal(row.customerBalance, 0)
})

test('Billing History row flips to Paid and keeps a partial balance honest', () => {
  const rows = [
    { operatingSaleId: 3, invoiceNumber: 'B', grandTotal: 100, paidAmount: 0, outstandingBalance: 100, paymentStatus: 'Unpaid' },
    { legacyInvoiceId: 8, invoiceNumber: 'L', grandTotal: 50, paidAmount: 0, outstandingBalance: 50, paymentStatus: 'Unpaid' }
  ]
  const afterFull = patchBillingHistoryAfterPayment(rows, [{ id: 3, paid: 100, outstanding: 0, status: 'Paid' }])
  assert.equal(afterFull[0].outstandingBalance, 0)
  assert.equal(afterFull[0].paymentStatus, 'Paid')
  const afterLegacyPartial = patchBillingHistoryAfterPayment(afterFull, [{ id: -8, invoiceNo: 'L', paid: 20, outstanding: 30, status: 'Partial' }])
  assert.equal(afterLegacyPartial[1].paidAmount, 20)
  assert.equal(afterLegacyPartial[1].outstandingBalance, 30)
  assert.equal(afterLegacyPartial[1].paymentStatus, 'Partial')
})

test('Pending Bills removes a cleared bill and drops the customer when nothing is left', () => {
  const rows = [{ customerId: 1, totalOutstanding: 100, pendingBillCount: 1, bills: [{ saleId: 1, invoiceNo: 'A', grandTotal: 100, paidAmount: 0, balanceDue: 100 }] }]
  const after = patchPendingBillsAfterPayment(rows, [{ id: 1, paid: 100, outstanding: 0, status: 'Paid' }])
  assert.deepEqual(after, [])
  const partial = patchPendingBillsAfterPayment(rows, [{ id: 1, paid: 40, outstanding: 60, status: 'Partial' }])
  assert.equal(partial[0].totalOutstanding, 60)
  assert.equal(partial[0].pendingBillCount, 1)
  assert.equal(partial[0].bills[0].balanceDue, 60)
})

test('Payments page inserts the committed row once and replaces it on a later event', () => {
  const payment = { id: 9, customerId: 1, amount: 100, mode: 'CASH', status: 'CLEARED', paymentDate: '2026-11-16' }
  const once = upsertSavedPayment([], payment)
  const twice = upsertSavedPayment(once, { ...payment, amount: 120 })
  assert.equal(twice.length, 1)
  assert.equal(twice[0].amount, 120)
  assert.equal(twice[0].customerId, 1)
})
