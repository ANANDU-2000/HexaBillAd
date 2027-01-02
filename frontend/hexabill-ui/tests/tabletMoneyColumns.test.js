import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// UX-04: on tablet portrait wide money tables must not push amounts off-screen. The client staff tablet is 752 px,
// where the compact Sales Ledger table fits. Below 700 px it must switch to cards (the sticky Actions column would
// otherwise cover Status).
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('UX-04: Sales Ledger shows the compact table from 700 px and cards below it', () => {
  const s = src('features/sales/SalesLedgerPage.jsx')
  assert.match(s, /<div className="hidden min-\[700px\]:flex min-\[700px\]:flex-col min-\[700px\]:min-h-0 w-full">/)
  assert.match(s, /<div className="min-\[700px\]:hidden space-y-2\.5">/)
  // Extra columns wait for wider screens, so the tablet table has no forced minimum width.
  assert.match(s, /<table className="w-full min-w-0 xl:min-w-\[1040px\]/)
  // The whole page scrolls; an inner scroll box squeezed the list on tablets.
  assert.match(s, /<div className="flex flex-col gap-3 md:gap-4 bg-neutral-50" data-testid="sales-ledger-scroll">/)
})

test('one scroll rule: only the register and the route map are locked to the screen height', () => {
  const s = src('components/Layout.jsx')
  assert.match(s, /const isViewportShellRoute = isPosRoute \|\| location\.pathname === '\/route-map'\r?\n/)
  assert.ok(!s.includes("h-[100dvh]' : 'min-h-screen"), 'no list page may be capped at the screen height')
})

test('UX-04: Outstanding Bills report shows the wide table only from 1280 px (sidebar open)', () => {
  const s = src('features/reports/ReportsPage.jsx')
  const i = s.indexOf('min-w-[900px] w-full divide-y')
  assert.ok(i > 0)
  assert.match(s.slice(i - 200, i), /hidden xl:block overflow-x-auto/)
  assert.match(s, /<div className="xl:hidden divide-y divide-neutral-100">/)
})
