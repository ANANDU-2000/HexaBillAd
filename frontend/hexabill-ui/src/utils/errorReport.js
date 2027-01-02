/**
 * Sends screen crashes, code errors and failed saves or loads to the server, where the platform owner
 * reads them. Reporting must never disturb the person: every path here is silent and never throws.
 * The server removes names, numbers and tokens again before saving; this file trims what it can early.
 */
export const REPORT_WINDOW_MS = 10 * 60 * 1000
export const REPORT_LIMIT = 20
const QUEUE_LIMIT = 30

/** "/customers/226/ledger?search=x" -> "/customers/:id/ledger": no search words, no record numbers. */
export function normalisePath (value) {
  const raw = String(value || '')
    .replace(/^https?:\/\/[^/]+/i, '')
    .split('?')[0]
    .split('#')[0]
  return raw
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
}

const NOISE = /ResizeObserver loop|^Script error\.?$|chrome-extension:|moz-extension:|safari-extension:/i

export function createErrorReporter ({ send, now = () => Date.now(), scope = () => '' }) {
  const seen = new Map()
  let sentAt = []
  let queue = []
  let sending = false

  async function flush () {
    if (sending) return
    sending = true
    try {
      while (queue.length) {
        const item = queue[0]
        // Never file one account's problem under the next person who signs in.
        if (item.scope !== scope()) { queue.shift(); continue }
        let delivered = false
        try { delivered = (await send(item.payload)) !== false } catch { delivered = false }
        if (!delivered) break
        queue.shift()
      }
    } finally {
      sending = false
    }
  }

  function report ({ kind = 'code', message, stack, page, method, request, status } = {}) {
    const text = String(message || '').trim()
    if (!text || NOISE.test(text) || NOISE.test(String(stack || ''))) return false
    const payload = {
      kind,
      message: text.slice(0, 600),
      stack: stack ? String(stack).slice(0, 3000) : undefined,
      path: normalisePath(page),
      method: method ? String(method).toUpperCase() : undefined,
      request: request ? normalisePath(request) : undefined,
      status: Number(status) || undefined
    }
    const key = [payload.kind, payload.message, payload.path, payload.request, payload.status].join('|')
    const at = now()
    if (at - (seen.get(key) ?? -Infinity) < REPORT_WINDOW_MS) return false
    sentAt = sentAt.filter((t) => at - t < REPORT_WINDOW_MS)
    if (sentAt.length >= REPORT_LIMIT) return false
    seen.set(key, at)
    sentAt.push(at)
    queue.push({ payload, scope: scope() })
    if (queue.length > QUEUE_LIMIT) queue.shift()
    flush()
    return true
  }

  return { report, flush, pending: () => queue.length }
}

/** What a failed request should be filed as, or null when it is expected and not a fault. */
export function describeRequestFailure (error, page) {
  const config = error?.config || {}
  const url = String(config.url || '')
  const status = error?.response?.status
  if (!url || error?.notSent || config.silent) return null
  if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError' || error?.name === 'AbortError') return null
  if (/error-logs|me\/ping|duplicate-check|maintenance-check|auth\/(login|validate|refresh)/i.test(url)) return null
  if (status === 401) return null
  const method = String(config.method || 'get').toUpperCase()
  const data = error?.response?.data
  // A list of texts, or the model-validation shape { Field: ["text"] }: the same words the person was shown.
  const errors = data?.errors && typeof data.errors === 'object' ? Object.values(data.errors).flat() : []
  const detail = errors.filter((e) => typeof e === 'string').slice(0, 3).join(' ')
  const said = typeof data?.message === 'string' ? data.message : (detail ? '' : String(data?.title || ''))
  const message = [said, detail !== said ? detail : ''].filter(Boolean).join(' ') ||
    (status ? `Request failed with status ${status}` : error?.message || 'No answer from the server')
  return { kind: method === 'GET' ? 'load' : 'save', message, page, method, request: url, status }
}
