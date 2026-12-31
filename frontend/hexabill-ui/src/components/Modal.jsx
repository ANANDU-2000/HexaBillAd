import { useState, useEffect, useRef, useId } from 'react'
import { X, Maximize2, Minimize2 } from 'lucide-react'

const Modal = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  size = 'md',
  showCloseButton = true,
  closeOnOverlayClick = true,
  allowFullscreen = false,
  footer = null
}) => {
  const [isFullscreen, setIsFullscreen] = useState(false)
  const modalRef = useRef(null)
  const titleId = useId()

  // Phase 10.4: Auto full-screen on mobile when allowFullscreen
  useEffect(() => {
    if (isOpen && allowFullscreen && window.matchMedia('(max-width: 639px)').matches) {
      setIsFullscreen(true)
    }
  }, [isOpen, allowFullscreen])
  const previousActiveElementRef = useRef(null)

  // Get all focusable elements within the modal
  const getFocusableElements = () => {
    if (!modalRef.current) return []
    const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    return Array.from(modalRef.current.querySelectorAll(selector)).filter(
      (el) => !el.disabled && el.offsetParent !== null
    )
  }

  // Focus trap handler
  const handleKeyDown = (e) => {
    if (e.key !== 'Tab') return

    const focusableElements = getFocusableElements()
    if (focusableElements.length === 0) return

    const firstElement = focusableElements[0]
    const lastElement = focusableElements[focusableElements.length - 1]

    if (e.shiftKey) {
      // Shift+Tab: if on first element, move to last
      if (document.activeElement === firstElement) {
        e.preventDefault()
        lastElement.focus()
      }
    } else {
      // Tab: if on last element, move to first
      if (document.activeElement === lastElement) {
        e.preventDefault()
        firstElement.focus()
      }
    }
  }

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        onCloseRef.current()
      }
    }

    if (isOpen) {
      previousActiveElementRef.current = document.activeElement
      document.addEventListener('keydown', handleEscape)
      document.body.style.overflow = 'hidden'

      // Focus an explicit autofocus control or form input when present; otherwise focus the dialog
      // container itself so the top-right close button does not open with a loud blue focus ring.
      const timer = setTimeout(() => {
        if (!modalRef.current) return
        const explicitTarget = modalRef.current.querySelector('[data-autofocus], input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])')
        if (explicitTarget && explicitTarget.offsetParent !== null) {
          explicitTarget.focus()
        } else {
          modalRef.current.focus()
        }
      }, 60)
      return () => {
        clearTimeout(timer)
        document.removeEventListener('keydown', handleEscape)
        document.body.style.overflow = 'unset'
        if (previousActiveElementRef.current && previousActiveElementRef.current.focus) {
          previousActiveElementRef.current.focus()
        }
      }
    }
  }, [isOpen])

  if (!isOpen) return null

  const sizeClasses = {
    sm: 'max-w-[420px]',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    '2xl': 'max-w-5xl',
    '3xl': 'max-w-6xl',
    full: 'max-w-7xl'
  }

  return (
    <div className={`fixed inset-0 z-50 ${isFullscreen ? 'overflow-hidden' : 'overflow-y-auto'}`}>
      {/* Phones: bottom sheet anchored above the safe area. md+: centered dialog. */}
      <div className={`flex ${isFullscreen ? 'h-full' : 'min-h-full items-end justify-center md:min-h-screen md:items-center md:p-5'}`}>
        {/* Overlay */}
        <div
          className="hb-fade-in fixed inset-0 bg-black/28 backdrop-blur-[8px]"
          onClick={closeOnOverlayClick ? onClose : undefined}
        />

        {/* Modal */}
        <div
          ref={modalRef}
          tabIndex={-1}
          className={`hb-dialog-in relative flex w-full flex-col bg-white/[0.97] backdrop-blur-2xl outline-none ${isFullscreen ? 'm-0 h-full max-h-full max-w-full rounded-none shadow-none' : `${sizeClasses[size]} rounded-t-[26px] md:rounded-[24px] max-h-[92dvh] safe-area-bottom md:max-h-[calc(100dvh-2.5rem)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_28px_70px_-18px_rgba(0,0,0,0.28),0_10px_24px_-12px_rgba(0,0,0,0.14)]`}`}
          onKeyDown={handleKeyDown}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
        >
          {!isFullscreen && (
            <div className="flex justify-center pt-2.5 md:hidden" aria-hidden>
              <span className="h-1 w-9 rounded-full bg-neutral-300/90" />
            </div>
          )}
          {/* Header */}
          {(title || showCloseButton || allowFullscreen) && (
            <div className="flex items-start justify-between gap-3 px-6 pb-3.5 pt-4 md:pt-5 border-b border-black/[0.06] shrink-0">
              {title && (
                <div className="min-w-0 flex-1">
                  <h2 id={titleId} className="truncate text-[17px] font-semibold leading-[1.28] tracking-[-0.018em] text-neutral-900 md:text-[18px]">
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="mt-0.5 truncate text-[13.5px] font-normal leading-[1.35] text-neutral-500">
                      {subtitle}
                    </p>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2 shrink-0">
                {allowFullscreen && (
                  <button
                    type="button"
                    aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                    onClick={() => setIsFullscreen(!isFullscreen)}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-600 transition-colors duration-150 hover:bg-[rgba(118,118,128,0.2)] hover:text-neutral-900 max-md:min-h-[44px] max-md:min-w-[44px]"
                    title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  >
                    {isFullscreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
                  </button>
                )}
                {showCloseButton && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-600 transition-colors duration-150 hover:bg-[rgba(118,118,128,0.2)] hover:text-neutral-900 max-md:min-h-[44px] max-md:min-w-[44px]"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Content */}
          <div className="px-6 py-5 overflow-y-auto min-h-0 flex-1 text-[15px] leading-[1.47] text-neutral-700">
            {children}
          </div>
          {footer && (
            <div className="px-6 py-4 border-t border-black/[0.06] shrink-0 bg-white/80 rounded-b-[24px]">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default Modal
