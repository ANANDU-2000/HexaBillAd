import test from 'node:test'
import assert from 'node:assert/strict'
import {
  patchInvoicesAfterPayment,
  paymentCustomerFromResponse,
  updatedInvoicesFromPaymentResponse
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
