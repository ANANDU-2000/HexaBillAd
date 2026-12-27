// Optional interface sounds. Off by default; the choice is kept on this device only.
// Sounds are short synthesised tones (no audio files), played only for meaningful events:
// a saved payment and a new important alert. Everything a sound says is also shown on screen.
const KEY = 'hb.sounds'

export function getSoundSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { enabled: raw.enabled === true, volume: Number.isFinite(raw.volume) ? Math.min(1, Math.max(0, raw.volume)) : 0.5 }
  } catch {
    return { enabled: false, volume: 0.5 }
  }
}

export function setSoundSettings(next) {
  const cur = getSoundSettings()
  const merged = { ...cur, ...next }
  try { localStorage.setItem(KEY, JSON.stringify(merged)) } catch { /* private mode: keep the default */ }
  return merged
}

const TONES = {
  success: [[660, 0, 0.09], [880, 0.09, 0.14]],
  alert: [[520, 0, 0.12], [520, 0.18, 0.12]],
}

let ctx = null
let last = { name: '', at: 0 }

export function playSound(name, { force = false } = {}) {
  const { enabled, volume } = getSoundSettings()
  if ((!enabled && !force) || typeof window === 'undefined') return false
  const tones = TONES[name]
  if (!tones) return false
  const now = Date.now()
  if (!force && last.name === name && now - last.at < 4000) return false // never repeat in a burst
  last = { name, at: now }
  try {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return false
    ctx = ctx || new AC()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    const t0 = ctx.currentTime
    for (const [freq, start, dur] of tones) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0, t0 + start)
      gain.gain.linearRampToValueAtTime(0.18 * volume, t0 + start + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t0 + start)
      osc.stop(t0 + start + dur + 0.02)
    }
    return true
  } catch {
    return false
  }
}
