import { useEffect } from 'react'
import toast, { Toaster, ToastBar, resolveValue, useToasterStore } from 'react-hot-toast'
import { Loader2, X } from 'lucide-react'
import { NOTICE_TONES } from './Alert'

const TOAST_LIMIT = 3

// react-hot-toast types -> notice tone. Plain toast() and custom toasts read as information.
const toneOf = (type) => (type === 'success' || type === 'error' ? type : 'info')

// Icon circle per tone, dark enough for a white glyph.
const chipColour = { success: 'bg-[#1E9E46]', error: 'bg-[#D92D20]', info: 'bg-[#0066CC]' }

// The tick draws itself once; with reduced motion it is simply there.
const Tick = () => (
  <svg viewBox="0 0 16 16" className="hb-tick h-4 w-4" fill="none" aria-hidden>
    <path d="M3.5 8.4l3 3 6-6.4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
  </svg>
)

// Dark floating pill: reads the same over any screen.
const toastStyle = {
  background: 'rgba(28, 28, 30, 0.94)',
  color: '#FFFFFF',
  borderRadius: '24px',
  border: '0.5px solid rgba(255, 255, 255, 0.12)',
  padding: '10px 10px 10px 12px',
  boxShadow: '0 0 0 0.5px rgba(0,0,0,0.04), 0 16px 38px -12px rgba(0, 0, 0, 0.22), 0 4px 12px -4px rgba(0, 0, 0, 0.08)',
  backdropFilter: 'saturate(180%) blur(24px)',
  WebkitBackdropFilter: 'saturate(180%) blur(24px)',
  width: 'min(390px, calc(100vw - 24px))',
  maxWidth: 'none',
  fontSize: '14px',
  lineHeight: '1.38',
}

export default function AppToaster() {
  const { toasts } = useToasterStore()

  useEffect(() => {
    const visible = toasts.filter((t) => t.visible)
    if (visible.length > TOAST_LIMIT) {
      visible.slice(0, visible.length - TOAST_LIMIT).forEach((t) => toast.dismiss(t.id))
    }
  }, [toasts])

  return (
    <Toaster
      position="bottom-center"
      toastOptions={{ duration: 3200, className: 'hb-toast', style: toastStyle, error: { duration: 5000 } }}
      containerClassName="hb-toaster"
      gutter={8}
    >
      {(t) => {
        const tone = toneOf(t.type)
        const { Icon } = NOTICE_TONES[tone]
        const loading = t.type === 'loading'
        return (
          <ToastBar
            toast={t}
            style={{
              ...toastStyle,
              animation: t.visible
                ? 'hb-toast-in 240ms cubic-bezier(0.16, 1, 0.3, 1) both'
                : 'hb-toast-out 140ms ease-in both',
            }}
          >
            {() => (
              <div className="flex w-full items-center gap-3">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white ${loading ? 'bg-white/15' : chipColour[tone]}`}
                  aria-hidden
                >
                  {loading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : tone === 'success' ? (
                    <Tick />
                  ) : (
                    <Icon className="h-4 w-4" strokeWidth={2.2} />
                  )}
                </span>
                <div
                  role={t.type === 'error' ? 'alert' : 'status'}
                  aria-live={t.type === 'error' ? 'assertive' : 'polite'}
                  className="min-w-0 flex-1 break-words text-[13.5px] font-medium tracking-[-0.01em] text-white"
                >
                  {resolveValue(t.message, t)}
                </div>
                {t.type !== 'loading' && (
                  <button
                    type="button"
                    onClick={() => toast.dismiss(t.id)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                    aria-label="Dismiss notification"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                  </button>
                )}
              </div>
            )}
          </ToastBar>
        )
      }}
    </Toaster>
  )
}
