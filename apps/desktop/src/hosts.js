'use strict'
// Which addresses the app may show inside its window. Everything else opens in the normal browser.

function isAllowedHost(hostname, baseDomain) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '')
  const base = String(baseDomain || '').toLowerCase()
  if (!h || !base) return false
  return h === base || h.endsWith('.' + base)
}

function isAllowedAppUrl(raw, baseDomain) {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && isAllowedHost(u.hostname, baseDomain)
  } catch {
    return false
  }
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

// A saved company address must be https://<slug>.<baseDomain>/ and nothing else.
function normalizeCompanyUrl(raw, baseDomain) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:') return null
    const base = String(baseDomain).toLowerCase()
    const host = u.hostname.toLowerCase()
    if (!host.endsWith('.' + base)) return null
    const slug = host.slice(0, -(base.length + 1))
    if (!SLUG.test(slug) || slug.includes('--') || slug === 'www') return null
    return `https://${slug}.${base}/`
  } catch {
    return null
  }
}

module.exports = { isAllowedHost, isAllowedAppUrl, normalizeCompanyUrl }
