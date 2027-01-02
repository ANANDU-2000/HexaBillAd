import test from 'node:test'
import assert from 'node:assert/strict'
import { reminderNumber, paymentReminder } from '../src/utils/paymentReminder.js'
import { scopeKey, readStored, writeStored, restoreSearch } from '../src/utils/deviceMemory.js'
import { pageForPath, pushRecent, splitRecent } from '../src/utils/recentPages.js'
import { setupProgress } from '../src/utils/setupGuide.js'
import { dayCloseAttention, describeDailyClose } from '../src/features/dashboard/dailyCloseStatus.js'

const memory = () => {
  const map = new Map()
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map }
}

test('reminder numbers get the UAE code only for local forms', () => {
  assert.equal(reminderNumber('050 123 4567'), '971501234567')
  assert.equal(reminderNumber('501234567'), '971501234567')
  assert.equal(reminderNumber('+971 50 123 4567'), '971501234567')
  assert.equal(reminderNumber('00971501234567'), '971501234567')
  assert.equal(reminderNumber('+91 98765 43210'), '919876543210')
  assert.equal(reminderNumber('123'), null)
  assert.equal(reminderNumber(''), null)
})

test('a reminder states the balance shown and only for a customer who owes money', () => {
  const r = paymentReminder({ name: 'Al Noor', phone: '0501234567', balance: 1234.5, companyName: 'Gulf Foods' })
  assert.match(r.message, /Al Noor/)
  assert.match(r.message, /from Gulf Foods/)
  assert.match(r.message, /1,234\.50 AED/)
  assert.ok(r.url.startsWith('https://wa.me/971501234567?text='))
  assert.equal(paymentReminder({ name: 'A', phone: '0501234567', balance: 0 }), null)
  assert.equal(paymentReminder({ name: 'A', phone: '0501234567', balance: -20 }), null)
  assert.equal(paymentReminder({ name: 'A', phone: '', balance: 20 }), null)
  assert.doesNotMatch(paymentReminder({ name: 'A', phone: '0501234567', balance: 20 }).message, /from/)
})

test('remembered choices are kept apart by company and person', () => {
  assert.notEqual(scopeKey({ tenantId: 1, id: 5 }, 'customers'), scopeKey({ tenantId: 2, id: 5 }, 'customers'))
  assert.notEqual(scopeKey({ tenantId: 1, id: 5 }, 'customers'), scopeKey({ tenantId: 1, id: 6 }, 'customers'))
  assert.notEqual(scopeKey({ tenantId: 1, id: 5 }, 'customers', 9), scopeKey({ tenantId: 1, id: 5 }, 'customers'))
})

test('stored values survive bad data and blocked storage', () => {
  const s = memory()
  writeStored('k', { tab: 'overdue' }, s)
  assert.deepEqual(readStored('k', s), { tab: 'overdue' })
  writeStored('k', { tab: '' }, s)
  assert.equal(s.map.has('k'), false)
  s.setItem('k', '{oops')
  assert.equal(readStored('k', s), null)
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } }
  assert.equal(readStored('k', blocked), null)
  writeStored('k', { tab: 'x' }, blocked)
})

test('a remembered choice is restored only when the link asks for nothing', () => {
  assert.equal(restoreSearch('', { tab: 'overdue' }, ['tab']), '?tab=overdue')
  assert.equal(restoreSearch('?search=ali', { tab: 'overdue' }, ['tab']), '')
  assert.equal(restoreSearch('', null, ['tab']), '')
  assert.equal(restoreSearch('', { tab: 'overdue', edit: '4' }, ['tab']), '?tab=overdue')
  assert.equal(restoreSearch('', { today: '1', status: 'pending' }, ['status', 'today'], '2027-01-01'), '?status=pending&fromDate=2027-01-01&toDate=2027-01-01')
})

const pages = [
  { id: 'customers', href: '/customers' },
  { id: 'ledger', href: '/ledger' },
  { id: 'products', href: '/products' },
  { id: 'returns-create', href: '/returns/create' },
]

test('a visited address maps to its menu page', () => {
  assert.equal(pageForPath(pages, '/customers/12').id, 'customers')
  assert.equal(pageForPath(pages, '/returns/create').id, 'returns-create')
  assert.equal(pageForPath(pages, '/customersx'), null)
})

test('recent pages are newest first, without repeats, and never the page you are on', () => {
  assert.deepEqual(pushRecent(['/ledger', '/customers'], '/customers'), ['/customers', '/ledger'])
  assert.equal(pushRecent(['/a', '/b', '/c', '/d', '/e'], '/f').length, 5)
  const { recent, rest } = splitRecent(pages, ['/customers', '/gone', '/products'], '/customers')
  assert.deepEqual(recent.map((p) => p.id), ['products'])
  assert.deepEqual(rest.map((p) => p.id), ['customers', 'ledger', 'returns-create'])
})

test('setup progress counts only what the server says is done', () => {
  const p = setupProgress({ hasBranch: true, hasRoute: false, productCount: 3, customerCount: 0 })
  assert.equal(p.total, 7)
  assert.equal(p.done, 2)
  assert.equal(p.next.label, 'Add route')
  assert.equal(setupProgress(null).done, 0)
})

test('the day is listed as not closed only when the server has not closed it', () => {
  assert.equal(dayCloseAttention(describeDailyClose({ current: null })).key, 'dayclose')
  assert.equal(dayCloseAttention(describeDailyClose({ current: { status: 'Draft' } })).action, 'Close day')
  assert.equal(dayCloseAttention(describeDailyClose({ current: { status: 'Closed', variance: 0 } })), null)
  assert.equal(dayCloseAttention(describeDailyClose({ error: true })), null)
  assert.equal(dayCloseAttention(null), null)
})
