import test from 'node:test'
import assert from 'node:assert/strict'
import { staffActivityRange } from '../src/utils/staffActivityRange.js'

test('staff activity ranges are Dubai business dates, inclusive (P1-02)', () => {
  // 21:30 UTC on 5 Dec is already 6 Dec in Dubai.
  const late = Date.parse('2026-12-05T21:30:00Z')
  assert.deepEqual(staffActivityRange(1, late), { from: '2026-12-06', to: '2026-12-06' })
  assert.deepEqual(staffActivityRange(7, late), { from: '2026-11-30', to: '2026-12-06' })
  const morning = Date.parse('2026-12-05T03:00:00Z')
  assert.deepEqual(staffActivityRange(1, morning), { from: '2026-12-05', to: '2026-12-05' })
  assert.deepEqual(staffActivityRange(30, morning), { from: '2026-11-06', to: '2026-12-05' })
  assert.deepEqual(staffActivityRange(0, morning), { from: '2026-12-05', to: '2026-12-05' })
})
