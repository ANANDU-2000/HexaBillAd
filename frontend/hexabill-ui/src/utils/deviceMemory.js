// Small per-device memory (last list filter, recent pages), kept apart by company and person so a shared
// tablet never shows one company's choices to another. Storage may be blocked or full: then nothing is kept.
const deviceStorage = () => {
  try { return globalThis.localStorage || null } catch { return null }
}

export function scopeKey (user, name, impersonatedTenantId = null) {
  return `hexabill:mine:${impersonatedTenantId || user?.tenantId || 0}:${user?.id || 0}:${name}`
}

export function readStored (key, storage = deviceStorage()) {
  try { return JSON.parse(storage.getItem(key)) ?? null } catch { return null }
}

export function writeStored (key, value, storage = deviceStorage()) {
  const empty = value == null || (Array.isArray(value) ? !value.length : !Object.values(value).some(Boolean))
  try {
    if (empty) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(value))
  } catch { /* storage unavailable */ }
}

/**
 * The query to reopen a list with, or '' to leave the address alone. A link that already asks for
 * something always wins. `today: '1'` is stored instead of a date so it never goes stale.
 */
export function restoreSearch (search, stored, allowed, today = '') {
  if ((search && search !== '?') || !stored) return ''
  const params = new URLSearchParams()
  for (const key of allowed) {
    const value = stored[key]
    if (!value) continue
    if (key === 'today') {
      if (today) {
        params.set('fromDate', today)
        params.set('toDate', today)
      }
    } else params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}
