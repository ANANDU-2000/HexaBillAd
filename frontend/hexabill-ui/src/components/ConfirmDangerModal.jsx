import { useState, useEffect } from 'react'
import { AlertTriangle, Loader2, X } from 'lucide-react'

/**
 * Reusable danger confirmation modal. Replaces window.confirm() for destructive actions.
 * @param {boolean} isOpen
 * @param {function} onClose
 * @param {function} onConfirm - called when user confirms
 * @param {string} title
 * @param {string} message
 * @param {string} [confirmLabel='Confirm'] - label for confirm button
 * @param {string} [requireTypedText] - if set (e.g. 'DELETE'), user must type this to enable confirm
 */
/**
 * Reusable danger confirmation modal. Replaces window.confirm() and prompt() for destructive or critical actions.
 * @param {boolean} isOpen
 * @param {function} onClose
 * @param {function} onConfirm - called when user confirms. Receives (inputValue) as argument if showInput is true.
 * @param {string} title
 * @param {string} message
 * @param {string} [confirmLabel='Confirm'] - label for confirm button
 * @param {string} [requireTypedText] - if set (e.g. 'DELETE'), user must type this to enable confirm
 * @param {boolean} [showInput] - if true, shows a text input field (replaces window.prompt)
 * @param {string} [inputPlaceholder] - placeholder for the input field
 * @param {string} [inputType='text'] - type of the input (text, number, etc.)
 * @param {string} [defaultValue=''] - default value for the input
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
      // Async confirm: keep the dialog open with a busy button; close only when the server succeeded.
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
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-danger-title">
      <div className="bg-white rounded-lg shadow-sm max-w-md w-full border border-red-100 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-4 pr-2 border-b border-red-100 bg-error-bg rounded-t-xl">
          <div className="flex items-center gap-3 min-w-0">
            <AlertTriangle className="h-6 w-6 text-error-fg flex-shrink-0" />
            <h2 id="confirm-danger-title" className="text-lg font-bold text-neutral-900 truncate">{title}</h2>
          </div>
          <button type="button" onClick={handleClose} disabled={busy} className="p-1 text-slate-500 hover:text-neutral-600 rounded min-h-[44px] min-w-[44px] flex items-center justify-center -mr-2 disabled:opacity-40" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto overscroll-contain">
          <p className="text-neutral-700 text-sm leading-relaxed whitespace-pre-line">{message}</p>

          {showInput && (
            <div className="mt-4">
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                {inputPlaceholder}
              </label>
              <input
                type={inputType}
                value={promptValue}
                onChange={(e) => { setPromptValue(e.target.value); setError('') }}
                placeholder={inputPlaceholder}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 text-sm"
                onKeyDown={(e) => e.key === 'Enter' && isInputValid && (!needsTyped || isMatch) && handleConfirm()}
                autoFocus
              />
            </div>
          )}

          {needsTyped && (
            <div className="mt-4">
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Type <span className="font-bold text-error-fg">{requireTypedText}</span> to confirm:
              </label>
              <input
                type="text"
                value={typedText}
                onChange={(e) => { setTypedText(e.target.value); setError('') }}
                placeholder={`Type ${requireTypedText} here`}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 text-sm"
                onKeyDown={(e) => e.key === 'Enter' && isMatch && isInputValid && handleConfirm()}
              />
              {error && <p className="mt-1 text-sm text-error-fg">{error}</p>}
            </div>
          )}

          {error && !needsTyped && <p role="alert" className="mt-2 text-sm text-error-fg">{error}</p>}

          <div className="flex gap-3 mt-4">
            <button
              type="button"
              onClick={handleConfirm}
              disabled={busy || (needsTyped && !isMatch) || (showInput && !isInputValid)}
              aria-busy={busy || undefined}
              data-testid="confirm-danger-confirm"
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-error text-white rounded-lg hover:bg-red-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-ui"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {busy ? 'Working…' : confirmLabel}
            </button>
            <button
              type="button"
              onClick={handleClose}
              disabled={busy}
              className="flex-1 px-4 py-2.5 bg-neutral-200 text-neutral-700 rounded-lg hover:bg-neutral-300 font-medium transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ConfirmDangerModal
