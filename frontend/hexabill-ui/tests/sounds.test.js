import test from 'node:test'
import assert from 'node:assert/strict'

const store = {}
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v) } }
const { getSoundSettings, setSoundSettings, playSound } = await import('../src/utils/sounds.js')

test('sounds are off by default and stay off until turned on', () => {
  assert.deepEqual(getSoundSettings(), { enabled: false, volume: 0.5 })
  assert.equal(playSound('success'), false)
})

test('the setting is kept, and volume stays between 0 and 1', () => {
  setSoundSettings({ enabled: true, volume: 3 })
  assert.equal(getSoundSettings().enabled, true)
  assert.equal(getSoundSettings().volume, 1)
})
