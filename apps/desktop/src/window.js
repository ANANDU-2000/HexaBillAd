'use strict'
// Keeps the window inside the screen. A tablet turned to portrait is narrower than the size
// saved in landscape, and the window would otherwise hang off the edge.

const MIN_WIDTH = 480
const MIN_HEIGHT = 600

/**
 * @param {{x?: number, y?: number, width?: number, height?: number}} saved
 * @param {{x: number, y: number, width: number, height: number}} area work area of the screen
 */
function fitBounds(saved, area) {
  const width = Math.min(saved.width || 1360, area.width)
  const height = Math.min(saved.height || 860, area.height)
  const place = (value, start, room) => (Number.isFinite(value)
    ? Math.min(Math.max(value, start), start + room)
    : start + Math.round(room / 2))
  return {
    x: place(saved.x, area.x, area.width - width),
    y: place(saved.y, area.y, area.height - height),
    width,
    height,
  }
}

module.exports = { fitBounds, MIN_WIDTH, MIN_HEIGHT }
