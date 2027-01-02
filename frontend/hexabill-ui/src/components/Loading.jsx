import { useEffect, useLayoutEffect, useRef } from 'react'
import { Loader2 } from 'lucide-react'

const LoadingSpinner = ({ size = 'md', className = '' }) => {
  const sizeClasses = {
    sm: 'h-4 w-4',
    md: 'h-6 w-6',
    lg: 'h-8 w-8',
    xl: 'h-12 w-12'
  }

  return (
    <Loader2 className={`animate-spin ${sizeClasses[size]} ${className}`} />
  )
}

/**
 * Full-screen wait. With `keepOpen` it is the "do not close" panel for imports and backups:
 * the browser asks before closing or refreshing, and keys cannot reach the screen behind.
 */
const LoadingOverlay = ({ message = 'Loading...', note = '', keepOpen = false, show = true }) => {
  const panel = useRef(null)

  useEffect(() => {
    if (!show || !keepOpen) return undefined
    const warn = (event) => { event.preventDefault(); event.returnValue = '' }
    const holdKeys = (event) => {
      if (['Tab', 'Enter', 'Escape', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation() }
    }
    window.addEventListener('beforeunload', warn)
    window.addEventListener('keydown', holdKeys, true)
    panel.current?.focus()
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('keydown', holdKeys, true)
    }
  }, [show, keepOpen])

  if (!show) return null

  return (
    <div role="status" aria-live="polite" className="fixed inset-0 z-[70] flex items-center justify-center bg-neutral-900/50 p-4">
      <div ref={panel} tabIndex={-1} className="hb-art flex w-full max-w-xs flex-col items-center gap-3 rounded-2xl bg-white p-6 text-center shadow-lg outline-none">
        <LoadingSpinner size="xl" className="text-primary-600" />
        <p className="text-base font-semibold text-neutral-900">{message}</p>
        {note && <p className="text-sm text-neutral-500">{note}</p>}
      </div>
    </div>
  )
}

const LoadingButton = ({ loading, children, className = '', disabled = false, style, ...props }) => {
  // The button keeps its width when the label changes to "Saving…", so nothing beside it jumps.
  const ref = useRef(null)
  const idleWidth = useRef(0)
  useLayoutEffect(() => {
    if (!loading && ref.current) idleWidth.current = ref.current.offsetWidth
  })
  // A caller's background class replaces the primary fill. Before, both classes applied and the CSS order
  // decided the colour (DC-04): indigo, amber and slate overrides lost to the primary blue.
  const hasBgOverride = /(^|\s)bg-/.test(className)
  const fill = hasBgOverride ? '' : 'bg-primary-600 hover:bg-primary-700'
  return (
    <button
      ref={ref}
      aria-busy={loading || undefined}
      style={loading && idleWidth.current ? { minWidth: idleWidth.current, ...style } : style}
      className={`inline-flex items-center justify-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white ${fill} focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px] ${className}`}
      disabled={loading || disabled}
      {...props}
    >
      {loading && <LoadingSpinner size="sm" className="mr-2" />}
      {children}
    </button>
  )
}

const SkeletonBlock = ({ className = '' }) => <div className={`hb-skeleton ${className}`} aria-hidden="true" />

const LoadingCard = ({ message = 'Loading...' }) => {
  return (
    <div role="status" aria-live="polite" className="rounded-xl border border-surface-border bg-white p-4">
      <span className="sr-only">{message}</span>
      <div className="space-y-3">
        <SkeletonBlock className="h-4 w-1/3" />
        <SkeletonBlock className="h-10 w-full" />
        <SkeletonBlock className="h-10 w-full" />
        <SkeletonBlock className="h-10 w-4/5" />
      </div>
    </div>
  )
}

/** Page placeholder that mirrors the real layout (title, 4 KPI cards, list rows) so the page does not jump when data arrives. */
const PageLoading = ({ navigationAvailable = false }) => (
  <div role="status" aria-live="polite" className="hb-fade-in flex w-full flex-1 flex-col gap-4 px-1 py-3">
    <span className="sr-only">Loading this page…{navigationAvailable ? ' You can still use navigation.' : ''}</span>
    <SkeletonBlock className="h-7 w-48" />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[0, 1, 2, 3].map((i) => <SkeletonBlock key={i} className="h-20" />)}
    </div>
    <div className="space-y-2 rounded-xl border border-surface-border bg-white p-3">
      {[0, 1, 2, 3, 4].map((i) => <SkeletonBlock key={i} className="h-12" />)}
    </div>
  </div>
)

export { LoadingSpinner, LoadingOverlay, LoadingButton, LoadingCard, PageLoading, SkeletonBlock }
