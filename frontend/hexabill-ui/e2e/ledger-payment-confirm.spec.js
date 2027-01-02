// A payment that the server saved must show as paid at once, even when the reply reaches the tablet empty
// (seen live through the web relay: the screen said "unconfirmed" and stayed that way until reopened).
import { test, expect } from '@playwright/test'
import { signIn, feOrigin } from './session.js'
import { createOwingCustomer } from './fixtures.js'

const SLUG = 'demo-company-1'

for (const reply of ['normal', 'empty']) {
  test(`ledger payment shows as saved at once (${reply} reply)`, async ({ page }) => {
    test.setTimeout(90000)
    const customer = await createOwingCustomer(SLUG, `Fixture pay ${reply} ${Date.now()}`)
    if (reply === 'empty') {
      await page.route('**/api/payments', async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        // The test runner cannot resolve *.localhost itself; send it to the same server with the tenant's Host.
        const url = new URL(route.request().url())
        const headers = { ...route.request().headers(), host: url.host }
        url.hostname = '127.0.0.1'
        const saved = await route.fetch({ url: url.href, headers })
        expect(saved.status()).toBe(201)
        await route.fulfill({ status: saved.status(), headers: { 'content-type': 'application/json' }, body: '' })
      })
    }
    await signIn(page, SLUG)
    await page.goto(`${feOrigin(SLUG)}/ledger?customerId=${customer.id}&openPayment=1`)
    const dialog = page.getByRole('dialog', { name: 'Record payment' })
    await dialog.locator('input[name="amount"]').fill('50')
    await dialog.getByRole('button', { name: /^Record|^Save/ }).last().click()

    await expect(page.getByText(/Payment Successful/)).toBeVisible({ timeout: 20000 })
    await expect(dialog).toBeHidden()
    await expect(page.getByText(/unconfirmed|Confirmation was not received/i)).toHaveCount(0)
    expect(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)).filter((k) => /payment.*intent/i.test(k)))).toEqual([])
  })
}
