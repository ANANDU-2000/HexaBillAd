import test from 'node:test'
import assert from 'node:assert/strict'
import { describeAppActivity } from '../src/utils/appActivity.js'

const now = Date.parse('2026-12-06T10:00:00Z')
const ago = (minutes) => new Date(now - minutes * 60000).toISOString()

test('last app use is described without implying presence or attendance (P1-02)', () => {
  assert.deepEqual(
    { ...describeAppActivity(null, now), exact: '' },
    { inAppNow: false, label: 'Never', exact: '' })
  assert.equal(describeAppActivity('not a date', now).label, 'Never')
  assert.equal(describeAppActivity(ago(0), now).inAppNow, true)
  assert.equal(describeAppActivity(ago(4), now).label, 'Using the app now')
  assert.equal(describeAppActivity(ago(5), now).label, '5 min ago')
  assert.equal(describeAppActivity(ago(59), now).label, '59 min ago')
  assert.equal(describeAppActivity(ago(60), now).label, '1 h ago')
  assert.equal(describeAppActivity(ago(60 * 24), now).label, 'Yesterday')
  assert.equal(describeAppActivity(ago(60 * 24 * 3), now).label, '3 days ago')
  // A clock skew into the future is treated as "now", never negative.
  assert.equal(describeAppActivity(ago(-2), now).inAppNow, true)
  for (const m of [0, 10, 600, 6000]) {
    assert.doesNotMatch(describeAppActivity(ago(m), now).label, /online|present|at work/i)
  }
})
