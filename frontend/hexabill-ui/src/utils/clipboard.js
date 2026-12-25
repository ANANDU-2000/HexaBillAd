// Copy text on every browser. navigator.clipboard is missing on older tablet
// browsers and on non-secure pages, so fall back to a hidden textarea.
export function copyText(text) {
  const value = String(text ?? '')
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(value).catch(() => legacyCopy(value))
    }
  } catch {
    // fall through to the legacy path
  }
  return legacyCopy(value)
}

function legacyCopy(value) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof document === 'undefined') throw new Error('Copy is not supported on this browser')
      const el = document.createElement('textarea')
      el.value = value
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.top = '-1000px'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      const ok = document.execCommand && document.execCommand('copy')
      document.body.removeChild(el)
      if (ok) resolve()
      else reject(new Error('Copy is not supported on this browser'))
    } catch (err) {
      reject(err)
    }
  })
}

export default copyText
