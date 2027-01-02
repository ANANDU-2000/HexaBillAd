import { useCallback, useRef, useState } from 'react'

const canObserve = () => typeof ResizeObserver !== 'undefined'

/**
 * `fits` is true while the table inside the wrapper is no wider than the wrapper. The wrapper can then drop its
 * scroll box, so the headings stick to the page. A wider table keeps its sideways scroll.
 */
export function useFitsWidth () {
  const [fits, setFits] = useState(false)
  const observer = useRef(null)
  const ref = useCallback((node) => {
    observer.current?.disconnect()
    observer.current = null
    const table = node?.querySelector('table')
    if (!table || !canObserve()) return
    const check = () => setFits(table.offsetWidth <= node.clientWidth + 1)
    observer.current = new ResizeObserver(check)
    observer.current.observe(node)
    observer.current.observe(table)
    check()
  }, [])
  return [ref, fits]
}

/** Height of a sticky toolbar, so table headings can stick right under it. 0 on very short screens. */
export function useStickyHeight () {
  const [height, setHeight] = useState(0)
  const observer = useRef(null)
  const ref = useCallback((node) => {
    observer.current?.disconnect()
    observer.current = null
    if (!node || !canObserve()) return
    const check = () => setHeight(window.innerHeight <= 560 ? 0 : node.offsetHeight)
    observer.current = new ResizeObserver(check)
    observer.current.observe(node)
    check()
  }, [])
  return [ref, height]
}
