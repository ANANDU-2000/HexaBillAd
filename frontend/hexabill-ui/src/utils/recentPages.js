const pathOf = (href) => String(href || '').split('?')[0]

/** The menu page an address belongs to (/customers/12 belongs to /customers). */
export function pageForPath (pages, pathname) {
  let best = null
  for (const page of pages) {
    const path = pathOf(page.href)
    if ((pathname === path || pathname.startsWith(`${path}/`)) && (!best || path.length > pathOf(best.href).length)) best = page
  }
  return best
}

export function pushRecent (list, href, max = 5) {
  return [href, ...(Array.isArray(list) ? list : []).filter((item) => item !== href)].slice(0, max)
}

/** Recent pages first (not the current one, and only pages this person can still open), then the others. */
export function splitRecent (pages, recentHrefs, currentHref, max = 4) {
  const recent = (Array.isArray(recentHrefs) ? recentHrefs : [])
    .filter((href) => href !== currentHref)
    .map((href) => pages.find((page) => page.href === href))
    .filter(Boolean)
    .slice(0, max)
  return { recent, rest: pages.filter((page) => !recent.includes(page)) }
}
