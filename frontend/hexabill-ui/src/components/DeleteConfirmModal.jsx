import { useState, useEffect } from 'react'
import { Trash2, X } from 'lucide-react'

const DeleteConfirmModal = ({ isOpen, onClose, onConfirm, title, message, itemName }) => {
  const [confirmText, setConfirmText] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isOpen) {
      setConfirmText('')
      setError('')
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const isMatch = confirmText.trim().toUpperCase() === 'DELETE'

  const handleConfirm = () => {
    if (!isMatch) {
      setError('Please type DELETE to confirm')
      return
    }
    onConfirm()
    setConfirmText('')
    setError('')
    onClose()
  }

  const handleClose = () => {
    setConfirmText('')
    setError('')
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5">
      <div className="hb-fade-in fixed inset-0 bg-black/28 backdrop-blur-[10px]" onClick={handleClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        className="hb-dialog-in relative flex max-h-[90dvh] w-full max-w-[400px] flex-col overflow-hidden rounded-t-[28px] bg-white/[0.97] px-6 pt-3 pb-[max(1.75rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_28px_72px_-16px_rgba(0,0,0,0.28),0_10px_24px_-12px_rgba(0,0,0,0.12)] backdrop-blur-2xl sm:rounded-[26px] sm:p-7"
      >
        <div className="mb-4 flex justify-center sm:hidden" aria-hidden>
          <span className="h-1 w-9 rounded-full bg-neutral-300/90" />
        </div>

        <button
          type="button"
          onClick={handleClose}
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-600 transition-colors hover:bg-[rgba(118,118,128,0.2)] hover:text-neutral-900 max-sm:right-3 max-sm:top-3 max-sm:min-h-[44px] max-sm:min-w-[44px]"
          aria-label="Close"
        >
          <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
        </button>

        <div className="overflow-y-auto overscroll-contain">
          <div className="flex flex-col items-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] bg-error-bg text-error-fg">
              <Trash2 className="h-5 w-5" strokeWidth={2} aria-hidden />
            </div>
            <h2 className="text-[19px] font-semibold leading-[1.28] tracking-[-0.02em] text-neutral-900 text-balance">
              {title || 'Confirm Deletion'}
            </h2>
            {itemName && (
              <p className="mt-1.5 max-w-full truncate rounded-full bg-[#F5F5F7] px-3 py-1 text-[13px] font-medium text-neutral-700">
                {itemName}
              </p>
            )}
            <p className="mt-2.5 text-[14.5px] leading-[1.48] text-neutral-600 text-pretty">
              {message || 'This action cannot be undone. This will permanently delete the item.'}
            </p>
          </div>

          <div className="mt-5">
            <label className="mb-1.5 block text-[13px] font-medium text-neutral-700">
              Type <span className="font-semibold text-error-fg">DELETE</span> to confirm
            </label>
            <input
              aria-label="Type DELETE here"
              type="text"
              value={confirmText}
              onChange={(e) => {
                setConfirmText(e.target.value)
                setError('')
              }}
              placeholder="Type DELETE"
              className="w-full min-h-[42px] rounded-[12px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2.5 text-[15px] text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-error/30"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isMatch) {
                  handleConfirm()
                }
              }}
            />
            {error && (
              <p role="alert" className="mt-2.5 rounded-[10px] bg-error-bg px-3 py-2 text-center text-[13px] font-medium text-error-fg">
                {error}
              </p>
            )}
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={handleClose}
            className="flex min-h-[46px] flex-1 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold tracking-[-0.01em] text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!isMatch}
            className="flex min-h-[46px] flex-1 items-center justify-center rounded-full bg-error px-5 text-[15px] font-semibold tracking-[-0.01em] text-white transition-colors hover:bg-[#E03127] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

export default DeleteConfirmModal
