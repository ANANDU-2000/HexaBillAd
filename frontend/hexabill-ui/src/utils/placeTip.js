const GAP = 8
const EDGE = 8
const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max))

/**
 * Where a hover label goes so the whole of it stays on screen. side 'right' is for the side menu (`clear`
 * is the menu's right edge, so the label starts outside the menu); otherwise below the button, or above
 * when there is no room underneath.
 */
export function placeTip ({ target, tip, viewport, side, clear = 0 }) {
  if (side === 'right') {
    return {
      left: clamp(Math.max(target.right, clear) + GAP, EDGE, viewport.width - tip.width - EDGE),
      top: clamp(target.top + target.height / 2 - tip.height / 2, EDGE, viewport.height - tip.height - EDGE)
    }
  }
  const below = target.bottom + GAP
  const top = below + tip.height + EDGE <= viewport.height ? below : target.top - GAP - tip.height
  return {
    left: clamp(target.left + target.width / 2 - tip.width / 2, EDGE, viewport.width - tip.width - EDGE),
    top: clamp(top, EDGE, viewport.height - tip.height - EDGE)
  }
}
