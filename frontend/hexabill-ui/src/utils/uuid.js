// Safe UUID v4 generator.
// crypto.randomUUID only exists in newer browsers (Chrome 92+, Safari 15.4+)
// and in secure contexts. Older tablet/WebView browsers throw
// "crypto.randomUUID is not a function", so fall back gracefully.
export function generateUUID() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined

  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID()
    } catch (e) {
      // fall through to the fallbacks below
    }
  }

  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    c.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40 // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80 // variant 10
    const hex = []
    for (let i = 0; i < 16; i++) hex.push((bytes[i] + 0x100).toString(16).slice(1))
    return (
      hex.slice(0, 4).join('') + '-' +
      hex.slice(4, 6).join('') + '-' +
      hex.slice(6, 8).join('') + '-' +
      hex.slice(8, 10).join('') + '-' +
      hex.slice(10, 16).join('')
    )
  }

  // Last resort: Math.random based v4 (not cryptographically strong, fine for idempotency keys)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0
    const v = ch === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export default generateUUID
