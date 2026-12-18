import test from 'node:test'
import assert from 'node:assert/strict'
import { canDeleteInvoices } from '../src/utils/roles.js'

test('default workspaces: Admin and Owner can delete invoices, Staff cannot', () => {
  assert.equal(canDeleteInvoices({ role: 'Owner' }), true)
  assert.equal(canDeleteInvoices({ role: 'Admin' }), true)
  assert.equal(canDeleteInvoices({ role: 'Staff' }), false)
  assert.equal(canDeleteInvoices(null), false)
  assert.equal(canDeleteInvoices({}), false)
})

test('owner-only workspaces: only Owner (and SystemAdmin) can delete invoices', () => {
  assert.equal(canDeleteInvoices({ role: 'Owner' }, true), true)
  assert.equal(canDeleteInvoices({ role: 'SystemAdmin' }, true), true)
  assert.equal(canDeleteInvoices({ role: 'Admin' }, true), false)
  assert.equal(canDeleteInvoices({ role: 'Staff' }, true), false)
})
