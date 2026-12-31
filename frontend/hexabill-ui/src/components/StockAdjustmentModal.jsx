import { useState } from 'react'
import Modal from './Modal'

const StockAdjustmentModal = ({ product, onSave, onCancel }) => {
  const [formData, setFormData] = useState({
    changeQty: '',
    reason: ''
  })
  const [validationError, setValidationError] = useState('')

  const handleChange = (e) => {
    const { name, value, type } = e.target
    setValidationError('')
    setFormData(prev => ({
      ...prev,
      [name]: type === 'number' ? (value === '' ? '' : Number(value)) : value
    }))
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    const delta = Number(formData.changeQty)
    if (formData.changeQty === '' || !Number.isFinite(delta) || delta === 0) {
      setValidationError('Enter a positive or negative quantity to adjust')
      return
    }
    if (!formData.reason.trim()) {
      setValidationError('Please provide a reason for the stock adjustment')
      return
    }
    onSave({ ...formData, changeQty: delta })
  }

  if (!product) return null

  const currentQty = Number(product?.stockQty ?? 0)
  const deltaNum = formData.changeQty === '' ? 0 : Number(formData.changeQty)
  const hasValidDelta = formData.changeQty !== '' && Number.isFinite(deltaNum) && deltaNum !== 0
  const nextQty = Math.round((currentQty + (hasValidDelta ? deltaNum : 0)) * 100) / 100
  const unit = product?.unitType || ''

  return (
    <Modal
      isOpen={Boolean(product)}
      onClose={onCancel}
      title="Adjust stock"
      subtitle={product?.nameEn || 'Product'}
      size="sm"
    >
      <div className="mb-4 flex items-center justify-between rounded-[14px] bg-[#F5F5F7] px-4 py-3.5 ring-1 ring-inset ring-black/[0.04]">
        <div>
          <p className="text-[13px] font-medium text-neutral-500">Current stock</p>
          <p className="mt-0.5 text-[18px] font-semibold tracking-[-0.015em] text-neutral-900 tabular-nums">
            {currentQty} <span className="text-[13.5px] font-normal text-neutral-500">{unit}</span>
          </p>
        </div>
        {hasValidDelta && (
          <div className="text-right">
            <p className="text-[13px] font-medium text-neutral-500">New stock</p>
            <p className={`mt-0.5 text-[18px] font-semibold tracking-[-0.015em] tabular-nums ${nextQty < 0 ? 'text-error-fg' : 'text-primary-600'}`}>
              {nextQty} <span className="text-[13.5px] font-normal text-neutral-500">{unit}</span>
            </p>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-sm font-medium text-neutral-700">
            Quantity change *
          </label>
          <input
            aria-label="Quantity change"
            type="number"
            name="changeQty"
            required
            step="0.01"
            inputMode="decimal"
            className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 font-semibold text-neutral-900 tabular-nums outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
            value={formData.changeQty}
            onChange={handleChange}
            placeholder="e.g. +10 or -2"
          />
          <p className="mt-1 text-[13px] text-neutral-500">
            Positive to add stock, negative to remove.
          </p>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-neutral-700">
            Reason *
          </label>
          <textarea
            aria-label="Reason"
            name="reason"
            aria-required="true"
            rows="3"
            className="w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2.5 text-[15px] text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
            value={formData.reason}
            onChange={handleChange}
            placeholder="Stock count correction, damaged goods, etc."
          />
        </div>

        {validationError && (
          <p role="alert" className="rounded-[10px] bg-error-bg px-3 py-2 text-[13.5px] font-medium text-error-fg">
            {validationError}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="flex min-h-[44px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex min-h-[44px] items-center justify-center rounded-full bg-primary-600 px-6 text-[15px] font-semibold text-white transition-colors hover:bg-primary-700"
          >
            Save adjustment
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default StockAdjustmentModal
