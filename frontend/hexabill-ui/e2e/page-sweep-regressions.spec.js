// Bugs found in the local page sweep of 2026-12-24, checked in the real UI. Read-only. Synthetic local tenants only.
// The platform admin tests need HEXABILL_E2E_EMAIL_ADMIN (and the shared synthetic password).
import { test, expect } from '@playwright/test'
import { signIn, feOrigin, apiLogin, API, EDGE } from './session.js'
import { openReport } from './reportNav.js'

const SLUG = process.env.HEXABILL_E2E_SLUG || 'gulfharvest'
const LISTS = ['dashboard', 'customers', 'products', 'purchases', 'expenses', 'suppliers', 'sales-ledger']

/** Records every toast ever shown, including ones that vanish before an assertion runs. */
const recordToasts = (page) => page.addInitScript(() => {
  window.__toasts = []
  new MutationObserver(() => document.querySelectorAll('[role=status],[role=alert]').forEach((el) => {
    const text = el.innerText?.trim()
    if (text && !window.__toasts.includes(text)) window.__toasts.push(text)
  })).observe(document, { subtree: true, childList: true })
})
const errorToasts = (page) => page.evaluate(() => window.__toasts.filter((t) => /error occurred|failed/i.test(t)))

test('loading a list, or leaving it before it loads, shows no error popup', async ({ page }) => {
  await recordToasts(page)
  await signIn(page, SLUG)
  for (const path of LISTS) {
    await page.goto(`${feOrigin(SLUG)}/${path}`, { waitUntil: 'networkidle' })
    expect(await errorToasts(page), path).toEqual([])
  }
  await page.route('**/api/**', async (r) => { await new Promise((x) => setTimeout(x, 500)); await r.continue().catch(() => {}) })
  await page.goto(`${feOrigin(SLUG)}/customers`, { waitUntil: 'domcontentloaded' })
  for (const path of ['/products', '/expenses']) {
    const canceled = page.waitForEvent('requestfailed', { timeout: 5000 }).catch(() => null)
    await page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)
    await canceled
  }
  await page.waitForTimeout(1500)
  expect(await errorToasts(page), 'after leaving early').toEqual([])
})

test('the archive page shows no other company to a tenant without an archive', async ({ page }) => {
  await signIn(page, SLUG)
  await page.goto(`${feOrigin(SLUG)}/legacy/invoices`, { waitUntil: 'networkidle' })
  await expect(page.getByText('No historical invoices found')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(/starplus|100366253100003|5,109|93 invoices/i)
})

test('Collections lists every customer who owes money and the same total as the API', async ({ page }) => {
  const s = await apiLogin(SLUG)
  const res = await fetch(`${API}/api/reports/outstanding?days=0&pageSize=100`, { headers: { Authorization: `Bearer ${s.token}`, 'X-HexaBill-Original-Host': `${SLUG}.localhost`, 'X-HexaBill-Edge-Secret': EDGE } })
  const debtors = (await res.json()).data.items
  test.skip(debtors.length === 0, 'needs a customer with an unpaid balance')
  await signIn(page, SLUG)
  await page.goto(`${feOrigin(SLUG)}/reports`, { waitUntil: 'networkidle' })
  await openReport(page, 'Collections')
  const table = page.locator('#collections-print')
  await expect(table.locator('tbody tr')).toHaveCount(debtors.length)
  for (const d of debtors) await expect(table).toContainText(d.name)
  const total = debtors.reduce((sum, d) => sum + d.pendingBalance, 0)
  await expect(table.locator('tfoot')).toContainText(total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  await expect(page.getByText('All customer balances are settled')).toHaveCount(0)
})

test('an unknown address says the page was not found', async ({ page }) => {
  await signIn(page, SLUG)
  await page.goto(`${feOrigin(SLUG)}/no-such-page`)
  await expect(page.getByRole('heading', { name: 'Page Not Found' })).toBeVisible()
  await expect(page.getByText('Server Error')).toHaveCount(0)
})

test.describe('platform admin', () => {
  test.skip(!process.env.HEXABILL_E2E_EMAIL_ADMIN, 'needs HEXABILL_E2E_EMAIL_ADMIN')

  test('no settings call fails, and phone buttons and tabs show their whole label', async ({ page }) => {
    await recordToasts(page)
    const calls = []
    page.on('response', (r) => { if (/\/api\/settings/.test(r.url()) || r.status() >= 500) calls.push(`${r.status()} ${r.url()}`) })
    await signIn(page, 'admin')
    // Text wider or taller than its button, or two controls on top of each other, is the bug.
    const broken = (locator) => locator.evaluateAll((els) => {
      const boxes = els.map((el) => ({ name: el.innerText.trim(), clip: el.scrollWidth > el.clientWidth + 1, r: el.getBoundingClientRect() }))
      const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
      return boxes.filter((b, i) => b.clip || boxes.some((o, j) => i !== j && hit(b.r, o.r))).map((b) => b.name)
    })
    await page.goto(`${feOrigin('admin')}/superadmin/tenants/1`, { waitUntil: 'networkidle' })
    const actions = page.getByRole('button', { name: /^(Enter Workspace|Suspend Access|Activate Account|Edit Company)$/ })
    await expect(actions).toHaveCount(3)
    expect(await broken(actions)).toEqual([])
    const width = page.viewportSize().width
    for (const box of await actions.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right))) expect(box).toBeLessThanOrEqual(width)

    await page.goto(`${feOrigin('admin')}/superadmin/settings`, { waitUntil: 'networkidle' })
    const tabs = page.getByRole('button', { name: /^(Platform Defaults|Feature Flags|Communication|Announcement Banner|Security|Help & Support)$/ })
    await expect(tabs).toHaveCount(6)
    expect(await broken(tabs)).toEqual([])
    await tabs.last().click()
    await expect(tabs.last()).toBeInViewport({ ratio: 0.99 })
    expect(calls).toEqual([])
    expect(await errorToasts(page)).toEqual([])
  })
})
