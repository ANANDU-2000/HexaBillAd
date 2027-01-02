import test from 'node:test'
import assert from 'node:assert/strict'
import { describeSameDayPayment } from '../src/utils/sameDayPayment.js'

const base = { amount: 10, mode: 'CASH', status: 'CLEARED', paymentDate: '2027-03-04T00:00:00Z' }

test('names the newest matching payment of that day, with its bill and reference', () => {
  const line = describeSameDayPayment([
    { ...base, invoiceNo: '1', createdAt: '2027-03-04T05:00:00Z' },
    { ...base, invoiceNo: '2', reference: 'R9', createdAt: '2027-03-04T06:00:00Z' },
  ], { amount: 10, date: '2027-03-04' })
  assert.match(line, /^for bill 2, CASH, ref R9, entered \d\d:\d\d$/)
})

test('ignores cancelled payments, other amounts and other days', () => {
  assert.equal(describeSameDayPayment([
    { ...base, status: 'VOID' }, { ...base, amount: 11 }, { ...base, paymentDate: '2027-03-03T00:00:00Z' },
  ], { amount: 10, date: '2027-03-04' }), '')
})
