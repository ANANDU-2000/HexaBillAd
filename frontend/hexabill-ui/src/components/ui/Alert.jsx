import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react'

// Apple-style inline notice: crisp white/tinted surface, 0.5px ring, semantic icon badge, neutral reading ink.
export const NOTICE_TONES = {
  info: {
    bar: 'bg-white ring-1 ring-inset ring-black/[0.06]',
    icon: 'text-info',
    chip: 'bg-info-bg text-info',
    Icon: Info,
  },
  success: {
    bar: 'bg-white ring-1 ring-inset ring-black/[0.06]',
    icon: 'text-success-fg',
    chip: 'bg-success-bg text-success-fg',
    Icon: CheckCircle2,
  },
  warning: {
    bar: 'bg-[#FFFBF2] ring-1 ring-inset ring-warning-border',
    icon: 'text-warning-fg',
    chip: 'bg-warning-bg text-warning-fg',
    Icon: AlertTriangle,
  },
  error: {
    bar: 'bg-[#FFF6F5] ring-1 ring-inset ring-error-border',
    icon: 'text-error-fg',
    chip: 'bg-error-bg text-error-fg',
    Icon: XCircle,
  },
}

/**
 * Inline message for a page, card or form (not a toast).
 * Errors and warnings are announced (role="alert"); info and success are polite.
 */
export default function Alert({ tone = 'info', title, children, action, onDismiss, className = '' }) {
  const { bar, chip, Icon } = NOTICE_TONES[tone] || NOTICE_TONES.info
  const assertive = tone === 'error' || tone === 'warning'
  return (
    <div
      role={assertive ? 'alert' : 'status'}
      className={`hb-fade-in flex items-start gap-3 rounded-[14px] px-3.5 py-3 text-[14px] leading-[1.45] text-text-primary shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${bar} ${className}`}
    >
      <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${chip}`} aria-hidden>
        <Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
      </span>
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold tracking-[-0.01em] text-neutral-900">{title}</p>}
        {children && <div className={title ? 'mt-0.5 text-neutral-600' : 'text-neutral-700'}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          data-size="sm"
          className="-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[rgba(118,118,128,0.1)] text-neutral-500 transition-colors hover:bg-[rgba(118,118,128,0.18)] hover:text-neutral-900"
          aria-label="Dismiss"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
        </button>
      )}
    </div>
  )
}
