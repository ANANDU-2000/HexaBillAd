// A screen error and a refused save on a company's side must reach the platform owner, grouped,
// without names or numbers, and no company account may read them. Synthetic local data only.
import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { signIn, apiLogin, feOrigin, ownerPassword, API, EDGE } from './session.js'

const SLUG = process.env.HEXABILL_E2E_SLUG || 'demo-company-1'
const ADMIN_PASSWORD = process.env.HEXABILL_E2E_ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD || ownerPassword()

const asHost = (slug, token) => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${token}`,
  'X-HexaBill-Original-Host': `${slug}.localhost`,
  'X-HexaBill-Edge-Secret': EDGE,
})

async function signInAdmin (page) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-HexaBill-Original-Host': 'admin.localhost', 'X-HexaBill-Edge-Secret': EDGE },
    body: JSON.stringify({ email: 'admin@hexabill.com', password: ADMIN_PASSWORD }),
  })
  const answer = await res.json()
  const d = answer.data
  expect(res.ok, `platform admin sign-in: ${answer.message}`).toBeTruthy()
  await page.goto(`${feOrigin('admin')}/login`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user, theme }) => {
    localStorage.setItem('hb-theme', theme)
    localStorage.setItem('token', token)
    localStorage.setItem('user', JSON.stringify(user))
  }, { token: d.token, user: { id: d.userId, role: d.role, name: d.name, tenantId: d.tenantId, mustChangePassword: false }, theme: process.env.HEXABILL_E2E_THEME || 'light' })
  return d.token
}

test('errors from a company reach the owner, grouped and without details', async ({ page, browser }) => {
  test.skip(!ADMIN_PASSWORD, 'needs the local platform admin password')
  test.setTimeout(120_000)
  const marker = `probe${Date.now().toString(36)}`

  // Company side: a code error that nothing catches, and a save the server refuses.
  await signIn(page, SLUG)
  await page.goto(`${feOrigin(SLUG)}/dashboard`, { waitUntil: 'networkidle' })
  const sent = []
  page.on('request', (r) => { if (/error-logs\/client/.test(r.url())) sent.push(r.postDataJSON()) })
  await page.evaluate((m) => setTimeout(() => { throw new Error(`${m} for AL NOOR TRADING 0551234567`) }, 0), marker)
  await expect.poll(() => sent.length).toBeGreaterThan(0)
  await page.evaluate(async () => {
    const { default: api } = await import('/src/services/api.js')
    await api.post('/customers', {}).catch(() => {})
  })
  await expect.poll(() => sent.some((p) => p.kind === 'save')).toBeTruthy()

  // A screen that cannot draw at all: the customers screen is swapped for one that throws.
  await page.route(/features\/customers\/CustomersPage\.jsx/, (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `export default function Broken () { throw new Error('${marker} screen') }`,
  }))
  await page.goto(`${feOrigin(SLUG)}/customers`)
  await expect(page.getByText('This page encountered a problem')).toBeVisible()
  await expect.poll(() => sent.some((p) => p.kind === 'screen')).toBeTruthy()
  // Long enough for a second, wrong "code error" copy of the same crash to have gone out.
  await page.waitForTimeout(1500)
  expect(sent.filter((p) => String(p.message).includes(`${marker} screen`)).map((p) => p.kind)).toEqual(['screen'])

  // A company account cannot read the platform list.
  const owner = await apiLogin(SLUG)
  for (const path of ['/api/superadmin/errors', '/api/superadmin/errors/report', '/api/superadmin/errors/webhook']) {
    const res = await fetch(`${API}${path}`, { headers: asHost(SLUG, owner.token) })
    expect([401, 403, 404], `${path} for a company owner`).toContain(res.status)
  }

  // A local receiver stands in for the owner's web address.
  const received = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => { received.push(JSON.parse(body)); res.end('ok') })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  const adminPage = await (await browser.newContext({ viewport: page.viewportSize() })).newPage()
  try {
    await signInAdmin(adminPage)
    await adminPage.goto(`${feOrigin('admin')}/superadmin/error-logs`, { waitUntil: 'networkidle' })
    await expect(adminPage.getByRole('listitem').filter({ hasText: `${marker} screen` })).toContainText('Screen crash')
    const row = adminPage.getByRole('listitem').filter({ hasText: `${marker} for` })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Code error')
    await expect(row).toContainText('/dashboard')
    await expect(row).not.toContainText('NOOR')
    await expect(row).not.toContainText('0551234567')

    // The words shown are the server's own, and nothing in a row is cut off at the side.
    await expect(adminPage.getByRole('listitem').filter({ hasText: 'The Name field is required.' }).first()).toContainText('Save failed')
    const cut = await adminPage.locator('li span').evaluateAll((els) => els
      .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 || (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1))
      .map((el) => el.textContent.slice(0, 60)))
    expect(cut).toEqual([])
    await adminPage.screenshot({ path: `e2e/.results/error-top-${page.viewportSize().width}.png` })

    await adminPage.getByRole('button', { name: /Copy 7-day report/ }).click()
    const report = adminPage.getByRole('textbox', { name: 'Report text' })
    await expect(report).toHaveValue(new RegExp(marker))
    const text = await report.inputValue()
    expect(text).toContain('Save failed')
    expect(text).not.toContain('NOOR')
    expect(text).not.toContain('0551234567')
    await adminPage.screenshot({ path: `e2e/.results/error-page-${page.viewportSize().width}.png`, fullPage: true })

    await adminPage.getByRole('button', { name: 'Send automatically' }).click()
    await adminPage.getByLabel(/Web address/).fill(`http://127.0.0.1:${server.address().port}/hook`)
    await adminPage.getByRole('button', { name: 'Save', exact: true }).click()
    await adminPage.getByRole('button', { name: 'Send now' }).click()
    await expect.poll(() => received.length).toBe(1)
    expect(received[0].text).toContain(marker)

    await row.getByRole('button', { name: 'Fixed' }).click()
    await expect(row).toHaveCount(0)

    // Leave weekly sending off again.
    await adminPage.getByLabel(/Web address/).fill('')
    await adminPage.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(adminPage.getByText('Weekly sending is off.')).toBeVisible()
  } finally {
    server.close()
    await adminPage.context().close()
  }
})
