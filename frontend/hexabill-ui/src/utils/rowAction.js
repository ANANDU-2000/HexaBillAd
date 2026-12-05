// UI-STATES: per-row in-flight guard for one-tap row actions (mark cleared, approve, deactivate, delete).
// A second tap on the same row/action while the first is running is ignored, so nothing is sent twice.

export function createRowActionGuard (onChange = () => {}) {
  const busy = new Set()
  return {
    isBusy: (key) => busy.has(String(key)),
    /** Runs fn once per key at a time. Resolves fn's result, or undefined when ignored as a duplicate. */
    async run (key, fn) {
      const k = String(key)
      if (busy.has(k)) return undefined
      busy.add(k)
      onChange(new Set(busy))
      try {
        return await fn()
      } finally {
        busy.delete(k)
        onChange(new Set(busy))
      }
    },
  }
}
