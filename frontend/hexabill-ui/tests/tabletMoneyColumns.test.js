import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// UX-04: on tablet portrait (768–1023 px; the client staff tablet is 752 px) wide money tables pushed every
// amount off-screen. Below the lg breakpoint (1024 px) these pages must use their card layout instead.
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('UX-04: Sales Ledger shows the table only from 1024 px and cards below it', () => {
  const s = src('features/sales/SalesLedgerPage.jsx')
  assert.match(s, /<div className="hidden lg:flex lg:flex-col lg:flex-1 lg:min-h-0 w-full">/)
  assert.match(s, /<div className="lg:hidden space-y-2.5">/)
  assert.doesNotMatch(s, /<div className="hidden md:flex md:flex-col md:flex-1 md:min-h-0 w-full">/)
  // The page itself must scroll on tablets, otherwise the card list would be clipped.
  assert.match(s, /overflow-y-auto overscroll-contain lg:overflow-hidden bg-neutral-50`\} data-testid="sales-ledger-scroll"/)
})

test('UX-04: Outstanding Bills report shows the wide table only from 1280 px (sidebar open)', () => {
  const s = src('features/reports/ReportsPage.jsx')
  const i = s.indexOf('min-w-[900px] w-full divide-y')
  assert.ok(i > 0)
  assert.match(s.slice(i - 200, i), /hidden xl:block overflow-x-auto/)
  assert.match(s, /<div className="xl:hidden divide-y divide-neutral-100">/)
})
