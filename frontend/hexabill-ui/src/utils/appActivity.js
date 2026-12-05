// P1-02: describe when someone last used the app. This is app activity only — not attendance,
// presence at work, or location — so the wording must never say "online", "present" or "at work".

export const IN_APP_NOW_MINUTES = 5

export const JOB_TITLE_SUGGESTIONS = ['Cashier', 'Sales rep', 'Accountant', 'Storekeeper', 'Driver']

/**
 * @param {string|null|undefined} lastActiveAt ISO timestamp (UTC) from the API
 * @param {number} [now] epoch ms, injectable for tests
 * @returns {{ inAppNow: boolean, label: string, exact: string }}
 */
export function describeAppActivity (lastActiveAt, now = Date.now()) {
  const t = lastActiveAt ? new Date(lastActiveAt).getTime() : NaN
  if (!Number.isFinite(t)) return { inAppNow: false, label: 'Never', exact: '' }
  const minutes = Math.max(0, Math.floor((now - t) / 60000))
  const exact = new Date(t).toLocaleString()
  if (minutes < IN_APP_NOW_MINUTES) return { inAppNow: true, label: 'Using the app now', exact }
  if (minutes < 60) return { inAppNow: false, label: `${minutes} min ago`, exact }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { inAppNow: false, label: `${hours} h ago`, exact }
  const days = Math.floor(hours / 24)
  return { inAppNow: false, label: days === 1 ? 'Yesterday' : `${days} days ago`, exact }
}
