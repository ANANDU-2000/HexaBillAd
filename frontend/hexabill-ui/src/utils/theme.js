// Light or dark, remembered on this device. Light is the default.
const KEY = 'hb-theme'

export function getTheme() {
  try { return window.localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' }
}

export function applyTheme(theme) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.dataset.theme = theme
}

export function setTheme(theme) {
  try { window.localStorage.setItem(KEY, theme) } catch { /* private mode: applies until reload */ }
  applyTheme(theme)
  window.dispatchEvent(new Event('hb-theme'))
}
