import test from 'node:test'
import assert from 'node:assert/strict'
import { oldestUnpaidDays } from '../src/utils/oldestUnpaidDays.js'

test('age of the oldest unpaid bill, ignoring rows without a date', () => {
  const now = Date.parse('2027-01-02T12:00:00Z')
  assert.equal(oldestUnpaidDays([{ invoiceDate: '2026-12-23T12:00:00Z' }, { date: '2027-01-01T12:00:00Z' }, {}], now), 10)
  assert.equal(oldestUnpaidDays([], now), 0)
  assert.equal(oldestUnpaidDays(undefined, now), 0)
})
