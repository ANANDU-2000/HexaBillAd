// Every page scrolls as one whole page: no list squeezed into a small inner box, nothing cut off with no way
// to reach it, and search/filters and table headings stay under the top bar. Synthetic local tenant only.
// The register, route map and assistant chat are screen-height by design and are not listed here.
// Run with --workers=1: parallel workers trip the API rate limit.
import { test, expect } from '@playwright/test'
import { signIn, feOrigin } from './session.js'

const SLUG = process.env.HEXABILL_E2E_SLUG || 'gulfharvest'
const ROUTES = [
  '/dashboard', '/billing-history', '/sales-ledger', '/ledger', '/payments', '/pending-bills', '/customers',
  '/products', '/pricelist', '/purchases', '/suppliers', '/stock-adjustments', '/expenses', '/daily-close',
  '/reports', '/worksheet', '/profit-history', '/vat-return', '/quotations', '/delivery-notes', '/agreements',
  '/salary-certificates', '/documents', '/branches', '/routes', '/users', '/audit', '/settings', '/backup',
  '/profile', '/help', '/feedback', '/returns/create',
]
// Short screens are where a locked page hides rows. Run once, from the tablet project.
const SHORT_SIZES = [[390, 600], [834, 1194], [1024, 600], [1024, 1366], [1280, 650]]

const problems = (page) => page.evaluate(() => {
  const found = []
  const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`
  for (const el of document.querySelectorAll('#main-content *')) {
    const cs = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    if (box.width > 0 && box.right > window.innerWidth + 4 && cs.position !== 'fixed') {
      let p = el.parentElement
      let reachable = false
      while (p && p.id !== 'main-content') {
        const ps = getComputedStyle(p)
        if (/(auto|scroll|hidden|clip)/.test(ps.overflowX) && p.getBoundingClientRect().right <= window.innerWidth + 4) {
          reachable = /(auto|scroll)/.test(ps.overflowX) || ps.textOverflow === 'ellipsis' || cs.textOverflow === 'ellipsis'
          break
        }
        p = p.parentElement
      }
      if (!reachable) found.push(`off the right edge: ${name(el)}`)
    }
    if (el.tagName === 'TEXTAREA' || el.clientHeight < 40 || el.clientWidth < 200) continue
    const hidden = el.scrollHeight - el.clientHeight
    if (hidden <= 8) continue
    // A list with its own max-height (a picker, a preview) is a deliberate small box.
    if (/(auto|scroll)/.test(cs.overflowY) && cs.maxHeight === 'none') found.push(`inner scroll box (+${hidden}px): ${name(el)}`)
    else if (/(hidden|clip)/.test(cs.overflowY) && hidden > 40 && el.clientHeight > 160) found.push(`cut off (+${hidden}px): ${name(el)}`)
  }
  return found.slice(0, 4)
})

// A page that did not load has nothing to scroll and would pass by accident, so wait out the API rate limit
// and reload. Returns what stopped the page from loading, or null.
async function open (page, route) {
  let limited = false
  const watch = (response) => { if (response.status() === 429) limited = true }
  page.on('response', watch)
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      limited = false
      await page.goto(`${feOrigin(SLUG)}${route}`, { waitUntil: 'networkidle' })
      await page.waitForTimeout(300)
      if (!limited) break
      await page.waitForTimeout(6000 * attempt)
    }
  } finally {
    page.off('response', watch)
  }
  if (limited) return 'rate limited'
  const failed = await page.getByText(/could not be loaded|couldn.t load|failed to load|too many requests/i).count()
  return failed ? 'shows a load error' : null
}

async function checkRoutes (page, label) {
  for (const route of ROUTES) {
    expect.soft(await open(page, route), `${route} did not load ${label}`).toBeNull()
    expect.soft(await problems(page), `${route} ${label}`).toEqual([])
  }
}

test('every page scrolls as one page', async ({ page }) => {
  test.setTimeout(600_000)
  await signIn(page, SLUG)
  const { width, height } = page.viewportSize()
  await checkRoutes(page, `at ${width}x${height}`)
})

test('short and large tablet screens', async ({ page }, info) => {
  test.skip(info.project.name !== 't768', 'runs once')
  test.setTimeout(1_800_000)
  await signIn(page, SLUG)
  for (const [width, height] of SHORT_SIZES) {
    await page.setViewportSize({ width, height })
    await checkRoutes(page, `at ${width}x${height}`)
  }
})

test('search and table headings stay under the top bar', async ({ page }) => {
  const { width, height } = page.viewportSize()
  // Enough rows to scroll on every size, whatever the test tenant holds.
  await page.route(/\/api\/products(\?|$)/, async (route) => {
    // Node does not resolve *.localhost on Windows: call loopback and keep the tenant host header.
    const url = new URL(route.request().url())
    const headers = { ...route.request().headers(), host: url.host }
    url.hostname = '127.0.0.1'
    const response = await route.fetch({ url: url.href, headers })
    const json = await response.json()
    const data = json.data || json.Data
    const items = data?.items || data?.Items
    if (items?.length) {
      const many = Array.from({ length: 40 }, (_, i) => ({ ...items[i % items.length], id: 100000 + i }))
      if (data.items) data.items = many
      else data.Items = many
    }
    await route.fulfill({ response, json })
  })
  await signIn(page, SLUG)
  await page.setViewportSize({ width, height: 600 })
  expect(await open(page, '/products'), 'products loaded').toBeNull()
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight))
  await page.waitForTimeout(300)
  const m = await page.evaluate(() => {
    const bar = document.querySelector('.hb-stick')
    const head = document.querySelector('th.hb-stick-th')
    const top = [...document.querySelectorAll('header, [data-shell-header]')].find((h) => h.offsetHeight)
    return {
      y: window.scrollY,
      header: top.getBoundingClientRect().bottom,
      barTop: bar.getBoundingClientRect().top,
      barBottom: bar.getBoundingClientRect().bottom,
      headTop: head && head.offsetParent ? head.getBoundingClientRect().top : null,
    }
  })
  expect(m.y, 'the page scrolled').toBeGreaterThan(150)
  expect(Math.abs(m.barTop - m.header), 'gap above the search bar').toBeLessThan(2)
  if (m.headTop !== null) expect(Math.abs(m.headTop - m.barBottom), 'gap above the headings').toBeLessThan(2)
})
