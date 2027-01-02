'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { fitBounds, MIN_WIDTH } = require('../src/window')

const portrait = { x: 0, y: 0, width: 800, height: 1240 }

test('a size saved in landscape is brought inside a portrait screen', () => {
  assert.deepEqual(fitBounds({ x: 100, y: 50, width: 1360, height: 760 }, portrait), { x: 0, y: 50, width: 800, height: 760 })
})

test('a first start is centred and no larger than the screen', () => {
  assert.deepEqual(fitBounds({}, { x: 0, y: 0, width: 1920, height: 1040 }), { x: 280, y: 90, width: 1360, height: 860 })
})

test('a narrow tablet in portrait is still wider than the smallest window', () => {
  assert.ok(MIN_WIDTH <= 533)
})
