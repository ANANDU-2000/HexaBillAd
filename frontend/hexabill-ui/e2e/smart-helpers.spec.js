// The six smart helpers on phone and tablet. Read-only on the synthetic local tenant: nothing is saved,
// and WhatsApp is never opened for real (window.open is captured).
import { test, expect } from '@playwright/test'
import { signIn, feOrigin } from './session.js'

const SLUG = process.env.HEXABILL_E2E_SLUG || 'gulfharvest'
const SHOTS = process.env.HEXABILL_SHOTS
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` })
}
// Quick page changes can trip the local API rate limit; wait it out and reload so a half-loaded page never decides a result.
async function go (page, route) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    let limited = false
    const watch = (response) => { if (response.status() === 429) limited = true }
    page.on('response', watch)
    await page.goto(`${feOrigin(SLUG)}${route}`, { waitUntil: 'networkidle' })
    page.off('response', watch)
    if (!limited) return
    await page.waitForTimeout(6000 * attempt)
  }
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, SLUG)
  await page.addInitScript(() => { window.__opened = []; window.open = (url) => { window.__opened.push(url); return null } })
})

test('the dashboard list gives each row one button', async ({ page }) => {
  await go(page, '/dashboard')
  const glance = page.getByRole('region', { name: 'Today at a glance' })
  await expect(glance).toBeVisible()
  const rows = glance.getByRole('listitem')
  for (let i = 0; i < await rows.count(); i++) await expect(rows.nth(i).getByRole('button')).toHaveText(/View|Review|Close day/)
  expect(await fits(page)).toBeLessThanOrEqual(1)
  await shot(page, 'today')
})

test('a new company sees the setup guide with progress', async ({ page }) => {
  // Only the setup status is replaced, to look like a company that has just added a branch.
  await page.route('**/api/dashboard/setup-status', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: { hasBranch: true, hasRoute: false, hasStaff: false, productCount: 0, hasPurchase: false, customerCount: 0, hasInvoice: false } }),
  }))
  await go(page, '/dashboard')
  await page.evaluate(() => localStorage.removeItem('hexabill_get_started_dismissed'))
  await page.reload({ waitUntil: 'networkidle' })
  const guide = page.getByTestId('setup-guide')
  await expect(guide).toContainText('1 of 7 done')
  await expect(guide.getByRole('button', { name: /Add route/ })).toContainText('Start')
  expect(await fits(page)).toBeLessThanOrEqual(1)
  await shot(page, 'setup')
  await guide.getByRole('button', { name: /Add route/ }).click()
  await expect(page).toHaveURL(/\/(routes|branches)/)
})

test('a customer who owes money has Collect and a reminder that only opens WhatsApp', async ({ page }) => {
  await go(page, '/customers?tab=outstanding')
  const remind = page.getByRole('button', { name: /^Send a WhatsApp reminder to / }).filter({ visible: true }).first()
  await expect(remind).toBeVisible()
  await expect(page.getByRole('button', { name: /^Collect payment from / }).filter({ visible: true }).first()).toBeVisible()
  // Finger-sized below the desktop width; a mouse screen keeps the compact row button.
  const box = await remind.boundingBox()
  if (page.viewportSize().width < 1024) expect(box.height).toBeGreaterThanOrEqual(39)
  expect(await fits(page)).toBeLessThanOrEqual(1)
  await shot(page, 'collect')
  await remind.click()
  const opened = await page.evaluate(() => window.__opened)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatch(/^https:\/\/wa\.me\/\d+\?text=Hello%20/)
})

test('a list reopens with the filter last chosen', async ({ page }) => {
  await go(page, '/customers')
  // Phones show the list tabs as a dropdown.
  const dropdown = page.getByRole('combobox', { name: 'Customer lists' })
  if (await dropdown.isVisible()) await dropdown.selectOption('outstanding')
  else await page.getByRole('button', { name: /^Owes money/ }).first().click()
  await expect(page).toHaveURL(/tab=outstanding/)
  await go(page, '/products')
  await go(page, '/customers')
  await expect(page).toHaveURL(/tab=outstanding/)

  // Phones also get the most used list tab as a one-tap chip.
  if (page.viewportSize().width < 640) {
    for (const [route, chip, tab] of [['/customers', 'Overdue', 'overdue'], ['/products', 'Low stock', 'lowStock']]) {
      await go(page, route + '?tab=all')
      await page.getByRole('button', { name: chip, exact: true }).click()
      await expect(page).toHaveURL(new RegExp('tab=' + tab))
      await shot(page, 'chip-' + tab)
      await page.getByRole('button', { name: chip, exact: true }).click()
      await go(page, route)
      await expect(page).not.toHaveURL(/tab=/)
    }
  }

  await go(page, '/billing-history')
  const todayChip = page.getByRole('button', { name: 'Today', exact: true })
  const phone = page.viewportSize().width < 640 // the project's md breakpoint
  const toggleToday = async (on) => {
    if (phone) await todayChip.click()
    else await page.getByRole('combobox', { name: 'Date period' }).selectOption(on ? 'today' : '')
  }
  await toggleToday(true)
  await expect(page).toHaveURL(/period=today/)
  await go(page, '/billing-history')
  await expect(page).toHaveURL(/period=today/)
  await shot(page, 'chips')
  await toggleToday(false)
  await go(page, '/billing-history')
  await expect(page).not.toHaveURL(/period=/)

  await go(page, '/payments')
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(page).toHaveURL(/fromDate=.*toDate=/)
  await go(page, '/payments')
  await expect(page).toHaveURL(/fromDate=.*toDate=/)
})

test('Go to shows recent pages first, and amount fields ask for a keypad', async ({ page }) => {
  await go(page, '/suppliers')
  await go(page, '/expenses')
  await go(page, '/dashboard')
  await page.keyboard.press('Control+k')
  const options = page.getByRole('dialog', { name: 'Search and go to' }).getByRole('option')
  await expect(options.nth(0)).toContainText('Expenses')
  await expect(options.nth(0)).toContainText('Recent')
  await expect(options.nth(1)).toContainText('Suppliers')
  await shot(page, 'recent')
  await page.keyboard.press('Escape')
  await go(page, '/pos')
  const missing = await page.locator('input[type="number"]:not([inputmode]):not([min="-1"])').count()
  expect(missing).toBe(0)
})
