import test from 'node:test'
import assert from 'node:assert/strict'
import { moneyTone, moneyWord } from '../src/utils/moneyTone.js'

test('owed money is red, received money is green, zero is quiet', () => {
  assert.equal(moneyTone('due', 120), 'text-error-fg')
  assert.equal(moneyTone('overdue', 5), 'text-error-fg')
  assert.equal(moneyTone('paid', 78), 'text-success-fg')
  assert.equal(moneyTone('due', 0), 'text-neutral-500')
  assert.equal(moneyTone('paid', undefined), 'text-neutral-500')
})

test('a supplier credit (negative payable) is green, not black', () => {
  assert.equal(moneyTone('due', -79.5), 'text-success-fg')
})

test('colour always comes with a word', () => {
  assert.equal(moneyWord('due', 10), 'Due')
  assert.equal(moneyWord('due', -79.5), 'Credit')
  assert.equal(moneyWord('overdue', 3), 'Overdue')
  assert.equal(moneyWord('due', 0), '')
  assert.equal(moneyWord('paid', 50), '')
})

test('suppliers, losses, money going out and credits', () => {
  assert.equal(moneyTone('payable', 40), 'text-error-fg')
  assert.equal(moneyWord('payable', 40), 'To pay')
  assert.equal(moneyTone('profit', 40), 'text-success-fg')
  assert.equal(moneyTone('profit', -40), 'text-error-fg')
  assert.equal(moneyWord('profit', -40), 'Loss')
  assert.equal(moneyTone('out', 40), 'text-error-fg')
  assert.equal(moneyTone('credit', 40), 'text-success-fg')
  assert.equal(moneyWord('credit', 40), 'Credit')
})

test('totals, prices and sales stay black; any zero is grey', () => {
  assert.equal(moneyTone(undefined, 900), 'text-neutral-800')
  for (const kind of ['due', 'payable', 'paid', 'profit', 'out', 'credit', undefined]) {
    assert.equal(moneyTone(kind, 0), 'text-neutral-500')
    assert.equal(moneyWord(kind, 0), '')
  }
})
