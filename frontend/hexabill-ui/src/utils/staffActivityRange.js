// P1-02: date ranges for the staff activity panel, as Dubai business dates (UTC+4), matching the server.

const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000

export const STAFF_ACTIVITY_RANGES = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: '7 days', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
]

/** @returns {{ from: string, to: string }} yyyy-MM-dd strings, inclusive */
export function staffActivityRange (days, now = Date.now()) {
  const day = 24 * 60 * 60 * 1000
  const to = new Date(now + DUBAI_OFFSET_MS)
  const from = new Date(to.getTime() - (Math.max(1, days) - 1) * day)
  const fmt = (d) => d.toISOString().slice(0, 10)
  return { from: fmt(from), to: fmt(to) }
}
