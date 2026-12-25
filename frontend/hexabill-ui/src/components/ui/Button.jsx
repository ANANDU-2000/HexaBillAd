import { Loader2 } from 'lucide-react'

const baseStyles = 'inline-flex items-center justify-center gap-2 font-semibold rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed'

const variants = {
  primary: 'bg-primary-600 text-white hover:bg-primary-700 active:bg-primary-800 focus-visible:ring-primary-500',
  secondary: 'bg-[rgba(118,118,128,0.12)] text-neutral-900 hover:bg-[rgba(118,118,128,0.18)] active:bg-[rgba(118,118,128,0.24)] focus-visible:ring-neutral-400',
  outline: 'bg-transparent text-primary-700 border border-primary-600 hover:bg-primary-50 active:bg-primary-100 focus-visible:ring-primary-500',
  ghost: 'text-neutral-600 hover:bg-neutral-100 active:bg-neutral-200 focus-visible:ring-neutral-400',
  danger: 'bg-error text-white hover:bg-red-700 active:bg-red-800 focus-visible:ring-error',
  success: 'bg-success text-white hover:bg-emerald-700 active:bg-emerald-800 focus-visible:ring-success',
  icon: 'text-neutral-600 hover:bg-neutral-100 active:bg-neutral-200 focus-visible:ring-neutral-400',
}

// Touch widths get the real 44px target (the root font is 14px, so rem sizes render smaller).
// Desktop keeps the compact sizes from xl up.
const sizes = {
  sm: 'px-3.5 text-sm min-h-[44px] xl:min-h-[34px]',
  md: 'px-5 text-sm min-h-[44px] xl:min-h-[40px]',
  lg: 'px-6 text-base min-h-[48px]',
  icon: 'p-0 min-h-[44px] min-w-[44px] xl:min-h-[36px] xl:min-w-[36px]',
}

export default function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className = '',
  disabled = false,
  loading = false,
  children,
  ...props
}) {
  const resolvedSize = variant === 'icon' && size === 'md' ? 'icon' : size
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-size={resolvedSize}
      className={`${baseStyles} ${variants[variant] || variants.primary} ${sizes[resolvedSize] || sizes.md} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}
