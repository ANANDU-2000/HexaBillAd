import { useEffect } from 'react'
import toast, { Toaster, ToastBar, resolveValue, useToasterStore } from 'react-hot-toast'
import { Loader2, X } from 'lucide-react'
import { NOTICE_TONES } from './Alert'

const TOAST_LIMIT = 3

// react-hot-toast types -> notice tone. Plain toast() and custom toasts read as information.
const toneOf = (type) => (type === 'success' || type === 'error' ? type : 'info')

// Apple-style frosted floating notification pill/card: neutral ink, subtle semantic icon circle, soft shadow.
const toastStyle = {
  background: 'rgba(255, 255, 255, 0.92)',
  color: '#1D1D1F',
  borderRadius: '18px',
  border: '0.5px solid rgba(0, 0, 0, 0.06)',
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
        const { chip, Icon } = NOTICE_TONES[toneOf(t.type)]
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
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${loading ? 'bg-[rgba(118,118,128,0.12)] text-neutral-600' : chip}`}
                  aria-hidden
                >
                  {loading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Icon className="h-4 w-4" strokeWidth={2.2} />
                  )}
                </span>
                <div
                  role={t.type === 'error' ? 'alert' : 'status'}
                  aria-live={t.type === 'error' ? 'assertive' : 'polite'}
                  className="min-w-0 flex-1 break-words text-[13.5px] font-medium tracking-[-0.01em] text-neutral-900"
                >
                  {resolveValue(t.message, t)}
                </div>
                {t.type !== 'loading' && (
                  <button
                    type="button"
                    onClick={() => toast.dismiss(t.id)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-[rgba(118,118,128,0.12)] hover:text-neutral-900"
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
