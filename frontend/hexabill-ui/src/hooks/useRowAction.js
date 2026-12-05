import { useRef, useState } from 'react'
import { createRowActionGuard } from '../utils/rowAction'

/**
 * UI-STATES: `const rowAction = useRowAction()`
 *   onClick={() => rowAction.run(`clear-${p.id}`, () => api.markCleared(p.id))}
 *   disabled={rowAction.isBusy(`clear-${p.id}`)}
 * Ignores a second tap while the first request is running and re-renders when busy keys change.
 */
export default function useRowAction () {
  const [, setBusy] = useState(() => new Set())
  const guardRef = useRef(null)
  if (!guardRef.current) guardRef.current = createRowActionGuard(setBusy)
  return guardRef.current
}
