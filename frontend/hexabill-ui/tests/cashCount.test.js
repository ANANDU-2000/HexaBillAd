import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AED_DENOMINATIONS,
  cashCountTotal,
  hasCashCount,
  openingDiffersFromCarryOver,
  parseQuantity
} from '../src/utils/cashCount.js'

test('empty counter totals zero', () => {
  assert.equal(cashCountTotal({}), 0)
  assert.equal(cashCountTotal(null), 0)
  assert.equal(hasCashCount({}), false)
})

test('notes and coins add up exactly, including quarter and half coins', () => {
  const q = { 1000: '2', 500: '1', 200: '3', 100: '4', 50: '1', 20: '2', 10: '1', 5: '3', 1: '7', 0.5: '3', 0.25: '5' }
  // 2000 + 500 + 600 + 400 + 50 + 40 + 10 + 15 + 7 + 1.50 + 1.25
  assert.equal(cashCountTotal(q), 3624.75)
  assert.equal(hasCashCount(q), true)
})

test('many small coins do not drift', () => {
  assert.equal(cashCountTotal({ 0.25: 3 }), 0.75)
  assert.equal(cashCountTotal({ 0.25: 1001, 0.5: 333 }), 416.75)
})

test('bad quantities count as zero', () => {
  assert.equal(parseQuantity(''), 0)
  assert.equal(parseQuantity('-3'), 0)
  assert.equal(parseQuantity('2.5'), 0)
  assert.equal(parseQuantity('abc'), 0)
  assert.equal(parseQuantity(' 4 '), 4)
  assert.equal(cashCountTotal({ 100: '-1', 50: 'x', 20: '2' }), 40)
})

test('denomination list covers AED notes and coins in descending order', () => {
  const values = AED_DENOMINATIONS.map((d) => d.value)
  assert.deepEqual(values, [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.5, 0.25])
  assert.equal(AED_DENOMINATIONS.filter((d) => d.kind === 'coin').length, 3)
})

test('opening cash needs a reason only when it differs from a real previous close', () => {
  const carried = { suggestedOpeningCash: 1250, suggestedFromCloseId: 9 }
  assert.equal(openingDiffersFromCarryOver('1250', carried), false)
  assert.equal(openingDiffersFromCarryOver('1250.004', carried), false)
  assert.equal(openingDiffersFromCarryOver('1200', carried), true)
  assert.equal(openingDiffersFromCarryOver('', carried), true)
  assert.equal(openingDiffersFromCarryOver('500', { suggestedOpeningCash: 0, suggestedFromCloseId: null }), false)
  assert.equal(openingDiffersFromCarryOver('500', null), false)
})
