import { useState, useEffect } from 'react'
import { AlertTriangle, Loader2, X } from 'lucide-react'

/**
 * Reusable danger confirmation modal (Apple-style alert sheet).
 * Replaces window.confirm() and prompt() for destructive or critical actions.
 */
const ConfirmDangerModal = ({
  isOpen,
  onClose,
  onConfirm,
  title = 'Confirm',
  message = 'This action cannot be undone.',
  confirmLabel = 'Confirm',
  requireTypedText = null,
  showInput = false,
  inputPlaceholder = 'Enter value...',
  inputType = 'text',
  defaultValue = ''
}) => {
  const [typedText, setTypedText] = useState('')
  const [promptValue, setPromptValue] = useState(defaultValue)
  const [error, setError] = useState('')
  // UI-STATES: when onConfirm returns a Promise the dialog stays open until the server answers.
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!isOpen) {
      setTypedText('')
      setPromptValue(defaultValue)
      setError('')
      setBusy(false)
    }
  }, [isOpen, defaultValue])

  useEffect(() => {
    if (!isOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [isOpen, busy, onClose])

  if (!isOpen) return null

  const needsTyped = requireTypedText && requireTypedText.length > 0
  const isMatch = !needsTyped || typedText.trim().toUpperCase() === requireTypedText.toUpperCase()
  const isInputValid = !showInput || (promptValue && promptValue.toString().trim().length > 0)

  const handleConfirm = async () => {
    if (busy) return
    if (needsTyped && !isMatch) {
      setError(`Please type ${requireTypedText} to confirm`)
      return
    }
    if (showInput && !isInputValid) {
      setError('Value is required')
      return
    }

    const result = onConfirm(showInput ? promptValue : undefined)
    if (result && typeof result.then === 'function') {
      setBusy(true)
      setError('')
      try {
        await result
      } catch (err) {
        setBusy(false)
        setError(err?.response?.data?.message || err?.message || 'This may not have completed. Check the list before trying again.')
        return
      }
      setBusy(false)
    }
    setTypedText('')
    setError('')
    onClose()
  }

  const handleClose = () => {
    if (busy) return
    setTypedText('')
    setError('')
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5">
      <div
        className="hb-fade-in fixed inset-0 bg-black/28 backdrop-blur-[10px]"
        onClick={handleClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-danger-title"
        className="hb-dialog-in relative flex max-h-[90dvh] w-full max-w-[400px] flex-col overflow-hidden rounded-t-[28px] bg-white/[0.97] px-6 pt-3 pb-[max(1.75rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_28px_72px_-16px_rgba(0,0,0,0.28),0_10px_24px_-12px_rgba(0,0,0,0.12)] backdrop-blur-2xl sm:rounded-[26px] sm:p-7"
      >
        <div className="mb-4 flex justify-center sm:hidden" aria-hidden>
          <span className="h-1 w-9 rounded-full bg-neutral-300/90" />
        </div>

        <button
          type="button"
          onClick={handleClose}
          disabled={busy}
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-600 transition-colors hover:bg-[rgba(118,118,128,0.2)] hover:text-neutral-900 disabled:opacity-40 max-sm:right-3 max-sm:top-3 max-sm:min-h-[44px] max-sm:min-w-[44px]"
          aria-label="Close"
        >
          <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
        </button>

        <div className="overflow-y-auto overscroll-contain">
          <div className="flex flex-col items-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] bg-error-bg text-error-fg">
              <AlertTriangle className="h-6 w-6" strokeWidth={2} aria-hidden />
            </div>
            <h2
              id="confirm-danger-title"
              className="text-[19px] font-semibold leading-[1.28] tracking-[-0.02em] text-neutral-900 text-balance"
            >
              {title}
            </h2>
            <p className="mt-2 whitespace-pre-line text-[14.5px] leading-[1.48] text-neutral-600 text-pretty">
              {message}
            </p>
          </div>

          {showInput && (
            <div className="mt-5">
              <label className="mb-1.5 block text-[13px] font-medium text-neutral-700">
                {inputPlaceholder}
              </label>
              <input
                type={inputType}
                value={promptValue}
                onChange={(e) => { setPromptValue(e.target.value); setError('') }}
                placeholder={inputPlaceholder}
                className="w-full min-h-[42px] rounded-[12px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2.5 text-[15px] text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-error/30"
                onKeyDown={(e) => e.key === 'Enter' && isInputValid && (!needsTyped || isMatch) && handleConfirm()}
                autoFocus
              />
            </div>
          )}

          {needsTyped && (
            <div className="mt-5">
              <label className="mb-1.5 block text-[13px] font-medium text-neutral-700">
                Type <span className="font-semibold text-error-fg">{requireTypedText}</span> to confirm
              </label>
              <input
                type="text"
                value={typedText}
                onChange={(e) => { setTypedText(e.target.value); setError('') }}
                placeholder={`Type ${requireTypedText}`}
                className="w-full min-h-[42px] rounded-[12px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2.5 text-[15px] text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-error/30"
                onKeyDown={(e) => e.key === 'Enter' && isMatch && isInputValid && handleConfirm()}
              />
            </div>
          )}

          {error && (
            <p role="alert" className="mt-3 rounded-[10px] bg-error-bg px-3 py-2 text-center text-[13px] font-medium text-error-fg">
              {error}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            className="flex min-h-[46px] flex-1 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold tracking-[-0.01em] text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy || (needsTyped && !isMatch) || (showInput && !isInputValid)}
            aria-busy={busy || undefined}
            data-testid="confirm-danger-confirm"
            className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full bg-error px-5 text-[15px] font-semibold tracking-[-0.01em] text-white transition-colors hover:bg-[#E03127] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export default ConfirmDangerModal
