import test from 'node:test'
import assert from 'node:assert/strict'
import { previousRange, compare, billStats, share } from '../src/features/dashboard/dashboardInsights.js'

test('today is compared with yesterday, across a year end', () => {
  assert.deepEqual(previousRange('today', '2027-01-01', '2027-01-01'), { from: '2026-12-31', to: '2026-12-31', label: 'yesterday', title: 'Yesterday' })
})

test('week and 30 days step back by their own length', () => {
  assert.equal(previousRange('week', '2027-01-08', '2027-01-14').from, '2027-01-01')
  assert.equal(previousRange('last30', '2027-03-01', '2027-03-30').to, '2027-02-28')
})

test('a month in progress is compared with the same days, capped to a shorter month', () => {
  const march = previousRange('month', '2027-03-01', '2027-03-31')
  assert.deepEqual([march.from, march.to, march.label], ['2027-02-01', '2027-02-28', 'February'])
  assert.equal(previousRange('lastMonth', '2027-02-01', '2027-02-28').to, '2027-01-31')
})

test('custom uses the same number of days before; all time has no comparison', () => {
  const custom = previousRange('custom', '2027-01-11', '2027-01-15')
  assert.deepEqual([custom.from, custom.to], ['2027-01-06', '2027-01-10'])
  assert.equal(previousRange('allTime', '2024-01-01', '2027-01-01'), null)
})

test('change text says the direction and whether it is good', () => {
  assert.deepEqual(compare(150, 100, 'yesterday'), { direction: 'up', tone: 'good', text: '↑ 50% vs yesterday' })
  assert.equal(compare(150, 100, 'yesterday', 'down').tone, 'bad')
  assert.equal(compare(50, 100, 'yesterday', null).tone, 'info')
  assert.equal(compare(10, 0, 'yesterday').text, 'Yesterday was 0')
  assert.equal(compare(0, 0, 'yesterday').text, 'Same as yesterday')
  assert.equal(compare(10, null, 'yesterday'), null)
  assert.equal(compare(-50, 100, 'yesterday').text, '↓ 150% vs yesterday')
})

test('bill count and average come from the daily points, and are hidden for long ranges', () => {
  const trend = [{ sales: 100, invoiceCount: 2 }, { sales: 50, invoiceCount: 1 }]
  assert.deepEqual(billStats(trend, '2027-01-01', '2027-01-02', '2027-01-02'), { count: 3, average: 50 })
  assert.equal(billStats(trend, '2027-01-01', '2027-01-02', '2027-02-01'), null)
  assert.equal(billStats(trend, '2026-01-01', '2027-01-01', '2027-01-01'), null)
  assert.equal(share(25, 100), '25%')
  assert.equal(share(5, 0), '–')
})
