// Plain arithmetic for the Dashboard cards: the earlier period to compare with, the change, and bill counts.
// Display only. Every figure comes from /reports/summary.

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const parse = (key) => { const [y, m, d] = String(key).split('-').map(Number); return new Date(y, m - 1, d) }
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const shift = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)
const daysIn = (from, to) => Math.round((parse(to) - parse(from)) / 86400000) + 1

/** The matching earlier range, or null when there is nothing sensible to compare with (All Time). */
export function previousRange (period, from, to) {
  if (period === 'allTime' || !from || !to) return null
  const start = parse(from)
  const end = parse(to)
  const back = (days) => ({ from: key(shift(start, -days)), to: key(shift(end, -days)) })
  if (period === 'today') return { ...back(1), label: 'yesterday', title: 'Yesterday' }
  if (period === 'week') return { ...back(7), label: 'last week', title: 'Last week' }
  if (period === 'last30') return { ...back(30), label: 'the 30 days before', title: '30 days before' }
  if (period === 'month' || period === 'lastMonth') {
    const first = new Date(start.getFullYear(), start.getMonth() - 1, 1)
    const lastDay = new Date(start.getFullYear(), start.getMonth(), 0).getDate()
    // A month in progress is compared with the same days of the month before.
    const day = period === 'month' ? Math.min(end.getDate(), lastDay) : lastDay
    const label = first.toLocaleString('en-GB', { month: 'long' })
    return { from: key(first), to: key(new Date(first.getFullYear(), first.getMonth(), day)), label, title: label }
  }
  const length = daysIn(from, to)
  return length > 0 ? { ...back(length), label: 'the period before', title: 'Period before' } : null
}

/**
 * Change against the earlier period. `goodWhen` is 'up' (sales), 'down' (spending) or null (neither).
 * Returns null while the earlier figure is not known.
 */
export function compare (current, previous, label, goodWhen = 'up') {
  if (previous == null) return null
  const now = num(current)
  const then = num(previous)
  const difference = now - then
  if (Math.abs(difference) < 0.005) return { direction: 'flat', tone: 'neutral', text: `Same as ${label}` }
  const direction = difference > 0 ? 'up' : 'down'
  const tone = !goodWhen ? 'info' : direction === goodWhen ? 'good' : 'bad'
  const arrow = direction === 'up' ? '↑' : '↓'
  if (Math.abs(then) < 0.005) return { direction, tone, text: `${label.charAt(0).toUpperCase()}${label.slice(1)} was 0` }
  const percent = Math.round(Math.abs(difference / then) * 100)
  return { direction, tone, text: `${arrow} ${percent > 999 ? 'over 999' : percent}% vs ${label}` }
}

/**
 * Number of bills and their average, from the daily trend. Null when the server only sent part of the range (over 90 days),
 * or when the range ended before today: the trend then also holds bills from the day after.
 */
export function billStats (trend, from, to, today) {
  if (!Array.isArray(trend) || !from || !to || to < today || daysIn(from, to) > 91) return null
  let count = 0
  let gross = 0
  for (const point of trend) {
    count += num(point.invoiceCount ?? point.InvoiceCount)
    gross += num(point.sales ?? point.Sales)
  }
  return { count, average: count > 0 ? gross / count : 0 }
}

export const share = (part, whole) => (num(whole) > 0 ? `${Math.round((num(part) / num(whole)) * 100)}%` : '–')
