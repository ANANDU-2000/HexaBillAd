/** Age in whole days of the oldest bill still unpaid, from rows already on screen. 0 when none has a date. */
export function oldestUnpaidDays (rows, now = Date.now()) {
  let oldest = 0
  for (const row of rows || []) {
    const at = new Date(row?.invoiceDate || row?.date || '').getTime()
    if (Number.isFinite(at)) oldest = Math.max(oldest, Math.floor((now - at) / 86400000))
  }
  return oldest
}
