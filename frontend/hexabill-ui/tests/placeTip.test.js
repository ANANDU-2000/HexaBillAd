import test from 'node:test'
import assert from 'node:assert/strict'
import { placeTip } from '../src/utils/placeTip.js'

const viewport = { width: 800, height: 600 }
const tip = { width: 100, height: 24 }
const box = (left, top, w = 40, h = 40) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h })

test('a menu label starts past the menu edge, not under it', () => {
  assert.deepEqual(placeTip({ target: box(8, 100), tip, viewport, side: 'right', clear: 72 }), { left: 80, top: 108 })
})

test('a button label stays inside the screen at every edge', () => {
  assert.equal(placeTip({ target: box(0, 100), tip, viewport }).left, 8)
  assert.equal(placeTip({ target: box(760, 100), tip, viewport }).left, 692)
  assert.equal(placeTip({ target: box(300, 560), tip, viewport }).top, 528)
  assert.equal(placeTip({ target: box(300, 100), tip, viewport }).top, 148)
})
