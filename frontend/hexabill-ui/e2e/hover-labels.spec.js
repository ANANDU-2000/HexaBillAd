// Every side-menu hover label must be fully on screen and not drawn under the menu.
import { test, expect } from '@playwright/test'
import { signIn, feOrigin, ownerPassword, API, EDGE } from './session.js'

const SLUG = process.env.HEXABILL_E2E_SLUG || 'demo-company-1'
const ADMIN_PASSWORD = process.env.HEXABILL_E2E_ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD || ownerPassword()

async function signInAdmin (page) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-HexaBill-Original-Host': 'admin.localhost', 'X-HexaBill-Edge-Secret': EDGE },
    body: JSON.stringify({ email: 'admin@hexabill.com', password: ADMIN_PASSWORD })
  })
  const data = (await res.json()).data
  await page.goto(`${feOrigin('admin')}/login`, { waitUntil: 'domcontentloaded' })
  await page.evaluate((d) => {
    localStorage.setItem('token', d.token)
    localStorage.setItem('user', JSON.stringify({ id: d.userId, role: d.role, name: d.name, tenantId: d.tenantId ?? 0, companyName: d.companyName }))
  }, data)
}

async function checkMenuLabels (page) {
  const items = page.locator('[data-side-nav] :is([data-tip], nav a)').filter({ visible: true })
  test.skip(!(await items.first().boundingBox())?.x && !(await items.count()), 'no side menu')
  const count = await items.count()
  expect(count).toBeGreaterThan(3)
  for (let i = 0; i < count; i += 1) {
    const item = items.nth(i)
    const label = await item.evaluate((el) => el.dataset.tip || el.getAttribute('title') || el.dataset.tipTitle)
    await item.hover()
    const tip = page.getByRole('tooltip')
    await expect(tip).toHaveText(label)
    await expect(tip).toBeVisible()
    const covered = await tip.evaluate((el) => {
      const r = el.getBoundingClientRect()
      el.style.pointerEvents = 'auto'
      const points = [[r.left + 2, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2]]
      const hidden = points.some(([x, y]) => !el.contains(document.elementFromPoint(x, y)))
      el.style.pointerEvents = ''
      return hidden || r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight || el.scrollWidth > el.clientWidth + 1
    })
    expect(covered, `label "${label}" is cut or covered`).toBe(false)
  }
}

test('side menu hover labels are whole and on top', async ({ page }) => {
  // Phones and upright tablets use the bottom bar, which has words.
  test.skip(page.viewportSize().width < 768, 'no side menu at this width')
  await page.addInitScript(() => localStorage.setItem('sidebar_collapsed_v3', 'true'))
  await signIn(page, SLUG)
  await page.goto(`${feOrigin(SLUG)}/sales-ledger`, { waitUntil: 'networkidle' })
  await checkMenuLabels(page)
})

test('super admin menu hover labels are whole and on top', async ({ page }) => {
  test.skip(page.viewportSize().width < 1024, 'the super admin menu is a drawer at this width')
  await signInAdmin(page)
  await page.goto(`${feOrigin('admin')}/superadmin/dashboard`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await checkMenuLabels(page)
})
