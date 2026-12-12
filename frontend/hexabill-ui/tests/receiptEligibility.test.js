import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canReceiveLegacyReceipt,
  canReceivePaymentReceipt,
  currentReceiptSelection,
  normalizePaymentForReceipt,
  paymentFromCustomerLedgerEntry,
  receiptIneligibilityReason,
  paymentStatusLabel, receiptSelectionSummary, toggleVisibleReceiptSelection, mergeSelectedPaymentRecords
} from '../src/utils/receiptEligibility.js'

const payment = { id: 1, status: 'CLEARED', mode: 'CASH', amount: 1330 }
test('receipt selection accepts cleared incoming funds and rejects other entries', () => {
  assert.equal(canReceivePaymentReceipt(payment), true)
  for (const changes of [{ status: 'PENDING' }, { status: 'VOID' }, { status: 'RETURNED' },
    { status: undefined }, { amount: 0 }, { amount: -1 }, { amount: 'bad' },
    { mode: 'CREDIT' }, { mode: 'unknown' }, { saleReturnId: 5 }, { isRefund: true }, { id: null },
    { isSettlementAdjustment: true }]) {
    assert.equal(canReceivePaymentReceipt({ ...payment, ...changes }), false)
  }
  assert.equal(canReceivePaymentReceipt({ ...payment, mode: 'CHEQUE' }), true)
})
test('normalizePaymentForReceipt accepts PascalCase API rows', () => {
  assert.deepEqual(
    normalizePaymentForReceipt({ Id: 9, Status: 'CLEARED', Mode: 'CASH', Amount: 50 }),
    { id: 9, status: 'CLEARED', mode: 'CASH', amount: 50, saleReturnId: null, isRefund: false, isSettlementAdjustment: false, isLegacy: false }
  )
  assert.equal(canReceivePaymentReceipt({ Id: 9, Status: 'CLEARED', Mode: 'CASH', Amount: 50 }), true)
})

test('Starplus legacy rows never enter the modern receipt batch', () => {
  const legacy = { ...payment, id: 2001, isLegacy: true }
  assert.equal(canReceivePaymentReceipt(legacy), false)
  assert.equal(canReceiveLegacyReceipt(legacy), true)
  assert.equal(canReceiveLegacyReceipt({ ...legacy, status: 'Cleared' }), true)
  assert.equal(canReceiveLegacyReceipt({ ...legacy, status: 'VOID' }), false)
  assert.equal(canReceiveLegacyReceipt({ ...legacy, amount: 0 }), false)
  assert.equal(canReceiveLegacyReceipt(payment), false)
  assert.deepEqual(currentReceiptSelection([legacy, payment], [2001, 1]), [1])
  assert.match(receiptIneligibilityReason(legacy), /starplus/i)
})

test('legacy ledger rows keep their own id and never masquerade as a modern payment id', () => {
  const legacy = paymentFromCustomerLedgerEntry({
    type: 'Payment', isLegacy: true, legacyPaymentId: 2001, credit: 1179.99,
    paymentMode: 'CASH', paymentLineStatus: 'CLEARED'
  })
  assert.equal(legacy.id, 2001)
  assert.equal(legacy.isLegacy, true)
  assert.equal(canReceivePaymentReceipt(legacy), false)
  assert.equal(canReceiveLegacyReceipt(legacy), true)
})

test('paymentFromCustomerLedgerEntry blocks settlement adjustment rows', () => {
  const row = {
    type: 'Payment',
    paymentId: 9,
    credit: 1,
    paymentMode: 'CASH',
    paymentLineStatus: 'CLEARED',
    isSettlementAdjustment: true
  }
  const payment = paymentFromCustomerLedgerEntry(row)
  assert.equal(canReceivePaymentReceipt(payment), false)
  assert.match(receiptIneligibilityReason(payment), /settlement adjustment/i)
})

test('receiptIneligibilityReason explains settlement adjustments', () => {
  assert.match(
    receiptIneligibilityReason({ ...payment, isSettlementAdjustment: true }),
    /settlement adjustment/i
  )
})

test('selection drops old customer IDs and payments that become ineligible before submission', () => {
  const current = [payment, { ...payment, id: 2, status: 'VOID' }, { ...payment, id: 3 }]
  assert.deepEqual(currentReceiptSelection(current, [1, 1, 2, 99]), [1])
  assert.deepEqual(currentReceiptSelection([{ ...payment, id: 10 }], [1, 3]), [])
})

test('ledger display label never overrides authoritative receipt state or adjustment flag', () => {
  const row = {type:'Payment',paymentId:9,realGotPayment:50,paymentMode:'CASH',status:'Paid',paymentLineStatus:'CLEARED'}
  assert.equal(canReceivePaymentReceipt(paymentFromCustomerLedgerEntry(row)),true)
  assert.equal(canReceivePaymentReceipt(paymentFromCustomerLedgerEntry({...row,paymentLineStatus:'PENDING'})),false)
  assert.equal(canReceivePaymentReceipt(paymentFromCustomerLedgerEntry({...row,isSettlementAdjustment:true})),false)
  assert.equal(canReceivePaymentReceipt(paymentFromCustomerLedgerEntry({...row,paymentLineStatus:undefined})),false)
})

test('Cancelled and unknown cash states never display completed; pending credit remains pending',()=>{
  assert.equal(paymentStatusLabel({...payment,status:'VOID'}),'Cancelled')
  assert.equal(paymentStatusLabel({...payment,status:undefined}),'Unknown')
  assert.equal(paymentStatusLabel({...payment,status:'PENDING',mode:'CREDIT'}),'Pending')
  assert.equal(paymentStatusLabel({...payment,status:'RETURNED',mode:'CHEQUE'}),'Returned')
})

test('filtered receipt selection keeps hidden amounts and tests visible membership rather than counts',()=>{
  const all=[{...payment,amount:'50',customerId:1},{...payment,id:2,amount:30,customerId:1},{...payment,id:3,amount:99,customerId:2}]
  const selected=receiptSelectionSummary(all,[1,2],[all[1]])
  assert.equal(selected.total,80)
  assert.equal(selected.customerCount,1)
  assert.equal(selected.allVisibleSelected,true)
  assert.equal(receiptSelectionSummary(all,[1],[all[1]]).allVisibleSelected,false)
  assert.equal(receiptSelectionSummary(all,[1,3]).customerCount,2)
  assert.deepEqual(toggleVisibleReceiptSelection([1],[2]),[1,2])
  assert.deepEqual(toggleVisibleReceiptSelection([1,2],[2]),[1])
})

test('receipt selection preserves selected rows across pages without retaining unrelated previous rows', () => {
  const previous = [payment, { ...payment, id: 2 }]
  const current = [{ ...payment, id: 3, amount: 20 }]
  const rows = mergeSelectedPaymentRecords(previous, current, [1])
  assert.deepEqual(rows.map(row => row.id), [1, 3])
  assert.equal(receiptSelectionSummary(rows, [1, 3], current).total, 1350)
})

test('fresh row metadata replaces selected cached amounts and removes newly ineligible selections', () => {
  const rows = mergeSelectedPaymentRecords([payment], [{ ...payment, amount: 40, status: 'VOID' }], [1])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].amount, 40)
  assert.deepEqual(currentReceiptSelection(rows, [1]), [])
  assert.deepEqual(mergeSelectedPaymentRecords(rows, [], []), [])
})
