import { playSound } from '../utils/sounds'
import { useState, useEffect, useRef, useMemo } from 'react'
import { AlertTriangle, CheckCircle } from 'lucide-react'
import Modal from './Modal'
import toast from 'react-hot-toast'
import { paymentsAPI, salesAPI, subscriptionAPI } from '../services'
import ConfirmDangerModal from './ConfirmDangerModal'
import { localDateString } from '../utils/dateFormat'
import {
  computeInvoiceSettlementShortfall,
  TENANT_FEATURE_SETTLEMENT_ADJUSTMENTS
} from '../utils/salePaymentSettlement'
import {
  offerReceiptPreviewAfterPayment,
  receiptOfferBlockedMessage
} from '../utils/offerReceiptPreview'
import { formatCurrency } from '../utils/currency'
import { useBranding } from '../tenant/TenantBrandingContext'
import { useAuth } from '../hooks/useAuth'
import { emitPaymentSaved } from '../utils/paymentEventBus'
import { updatedInvoicesFromPaymentResponse, paymentCustomerFromResponse } from '../utils/paymentInvoiceSync'
import { createLedgerPaymentJournal, isDefinitivePaymentRejection, ledgerPaymentForm, ledgerPaymentScope, settlePendingPayment, reconcilePaymentKey } from '../utils/ledgerPaymentIntent'

const PaymentModal = ({ isOpen, onClose, invoiceId, customerId, onPaymentSuccess, onReceiptPreview }) => {
  const { user } = useAuth()
  const { currency: tenantCurrency = 'AED' } = useBranding()
  const money = (value) => formatCurrency(value, tenantCurrency)
  const [loading, setLoading] = useState(false)
  const [invoice, setInvoice] = useState(null)
  const [showConfirmation, setShowConfirmation] = useState(false) // Confirmation step
  const [showDuplicateWarning, setShowDuplicateWarning] = useState(false)
  const submitButtonRef = useRef(null) // Prevent double-click
  const submissionInProgressRef = useRef(false) // Track submission state synchronously
  const [formData, setFormData] = useState({
    amount: 0,
    mode: 'CASH',
    reference: '',
    paymentDate: localDateString(new Date())
  })
  const [settlementAdjustmentsEnabled, setSettlementAdjustmentsEnabled] = useState(false)
  const [applySettlementAdjustment, setApplySettlementAdjustment] = useState(false)
  const [settlementAdjustmentReason, setSettlementAdjustmentReason] = useState('')
  const paymentJournal = useMemo(() => createLedgerPaymentJournal({
    getItem: key => window.sessionStorage.getItem(key),
    setItem: (key, value) => window.sessionStorage.setItem(key, value),
    removeItem: key => window.sessionStorage.removeItem(key),
  }), [])
  const paymentScope = ledgerPaymentScope({ origin: window.location.origin,
    tenantId: user?.tenantId, userId: user?.id, customerId: customerId ?? 'cash' })
  const paymentScopeRef = useRef(paymentScope)
  paymentScopeRef.current = paymentScope
  const [unconfirmedPayment, setUnconfirmedPayment] = useState(null)
  const [paymentRecoveryError, setPaymentRecoveryError] = useState(null)
  useEffect(() => {
    if (!isOpen) return
    try {
      setUnconfirmedPayment(paymentScope ? paymentJournal.read(paymentScope) : null)
      setPaymentRecoveryError(null)
    } catch (error) { setPaymentRecoveryError(error.message) }
  }, [isOpen, paymentScope, paymentJournal])

  const currentPaymentForm = () => ledgerPaymentForm({ ...formData, saleId: invoiceId,
    applySettlementAdjustment, settlementAdjustmentReason }, false)

  const outstandingAmount = Number(invoice?.outstandingAmount) || 0
  const settlementShortfall = invoiceId && formData.mode === 'CASH'
    ? computeInvoiceSettlementShortfall(outstandingAmount, formData.amount)
    : 0

  useEffect(() => {
    if (!isOpen) {
      setApplySettlementAdjustment(false)
      setSettlementAdjustmentReason('')
      setShowConfirmation(false)
      return
    }
    let cancelled = false
    subscriptionAPI.checkFeature(TENANT_FEATURE_SETTLEMENT_ADJUSTMENTS)
      .then((res) => {
        if (!cancelled) setSettlementAdjustmentsEnabled(Boolean(res?.success && res?.data))
      })
      .catch(() => {
        if (!cancelled) setSettlementAdjustmentsEnabled(false)
      })
    return () => { cancelled = true }
  }, [isOpen])

  useEffect(() => {
    if (!settlementShortfall || !settlementAdjustmentsEnabled) {
      setApplySettlementAdjustment(false)
    }
  }, [settlementShortfall, settlementAdjustmentsEnabled])

  useEffect(() => {
    if (isOpen && invoiceId) {
      loadInvoiceAmount()
    }
  }, [isOpen, invoiceId])

  const loadInvoiceAmount = async () => {
    try {
      const response = await salesAPI.getInvoiceAmount?.(invoiceId) || await paymentsAPI.getInvoiceAmount?.(invoiceId)
      const invoiceResponse = response?.success !== undefined ? response : response?.data
      if (invoiceResponse?.success && invoiceResponse.data) {
        const invoiceData = invoiceResponse.data
        setInvoice(invoiceData)
        // Auto-fill outstanding amount
        setFormData(prev => ({
          ...prev,
          amount: invoiceData.outstandingAmount || 0
        }))
      } else {
        // Fallback: try to get sale details
        const saleResponse = await salesAPI.getSale(invoiceId)
        const saleResult = saleResponse?.success !== undefined ? saleResponse : saleResponse?.data
        if (saleResult?.success && saleResult.data) {
          const sale = saleResult.data
          const outstanding = (sale.grandTotal || sale.totalAmount || 0) - (sale.paidAmount || 0)
          setInvoice({
            invoiceNo: sale.invoiceNo,
            totalAmount: sale.grandTotal || sale.totalAmount || 0,
            paidAmount: sale.paidAmount || 0,
            outstandingAmount: outstanding
          })
          setFormData(prev => ({
            ...prev,
            amount: outstanding
          }))
        }
      }
    } catch (error) {
      console.error('Failed to load invoice amount:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to load invoice details')
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    
    // CRITICAL: Prevent duplicate submissions using ref (synchronous check)
    if (submissionInProgressRef.current || loading) {
      console.log('Payment submission already in progress, ignoring duplicate')
      toast.error('Please wait, payment is being processed...')
      return
    }

    // Recover before duplicate/outstanding checks: the previous request may already
    // have changed those values. A changed draft must not replace an uncertain post.
    try {
      const previous = paymentJournal.read(paymentScope)
      if (previous) {
        if (previous.form !== currentPaymentForm()) {
          toast.error('Retry the previous payment before recording a different payment.')
          return
        }
        await doSubmitPayment(previous)
        return
      }
    } catch (error) { toast.error(error.message); return }

    if (!formData.amount || formData.amount <= 0) {
      toast.error('Payment amount must be greater than zero')
      return
    }

    if (!customerId && !invoiceId) {
      toast.error('Customer or Invoice is required')
      return
    }

    if ((formData.mode === 'CHEQUE' || formData.mode === 'ONLINE') && !formData.reference?.trim()) {
      toast.error('Reference number is required for Cheque and Bank Transfer payments')
      return
    }

    if (applySettlementAdjustment) {
      if (!settlementAdjustmentReason?.trim() || settlementAdjustmentReason.trim().length < 3) {
        toast.error('Enter a short reason for the settlement adjustment (at least 3 characters)')
        return
      }
      if (settlementShortfall <= 0) {
        toast.error('Settlement adjustment is not applicable for this amount')
        return
      }
    }

    // CONFIRMATION STEP: Show confirmation dialog for payments (overpayment allowed — excess becomes customer credit)
    if (!showConfirmation) {
      setShowConfirmation(true)
      return
    }

    // DUPLICATE PAYMENT CHECK: same customer + same amount + same day
    if (customerId) {
      try {
        const checkRes = await paymentsAPI.checkDuplicatePayment(
          customerId,
          parseFloat(formData.amount),
          formData.paymentDate || localDateString(new Date())
        )
        const hasDuplicate = checkRes?.data?.hasDuplicate || checkRes?.hasDuplicate
        if (hasDuplicate) {
          setShowDuplicateWarning(true)
          return
        }
      } catch (err) {
        console.warn('Duplicate check failed, proceeding:', err)
      }
    }

    await doSubmitPayment()
  }

  const doSubmitPayment = async (savedIntent = null) => {
    if (submissionInProgressRef.current) return
    const scope = savedIntent?.scope ?? paymentScope
    if (scope !== paymentScopeRef.current) return
    // Mark as in-progress immediately (synchronous)
    submissionInProgressRef.current = true
    setLoading(true)
    
    // Disable submit button to prevent double-click
    if (submitButtonRef.current) {
      submitButtonRef.current.disabled = true
    }
    
    let intent = savedIntent
    try {
      if (!intent) {
        const paymentData = {
          saleId: invoiceId || null,
          customerId: customerId || null,
          amount: parseFloat(formData.amount),
          mode: formData.mode.toUpperCase(), // Ensure : CASH, CHEQUE, ONLINE, CREDIT
          reference: formData.reference || null,
          paymentDate: formData.paymentDate ? new Date(formData.paymentDate).toISOString() : new Date().toISOString()
        }
        if (applySettlementAdjustment && settlementShortfall > 0) {
          paymentData.settlementAdjustmentAmount = settlementShortfall
          paymentData.settlementAdjustmentReason = settlementAdjustmentReason.trim()
        }
      
        const pending = paymentJournal.read(scope)
        if (pending && pending.form !== currentPaymentForm()) {
          // Settle the earlier payment with the server instead of refusing this one (live 2026-11-03: stale entries blocked new payments).
          const settled = await settlePendingPayment(paymentJournal, scope, (key) => reconcilePaymentKey(paymentsAPI.findPaymentByIdempotencyKey, key))
          if (settled.state === 'unknown') throw new Error('The previous payment for this customer could not be confirmed yet. Check your connection and try again.')
          setUnconfirmedPayment(null)
        }
        intent = paymentJournal.begin(scope, {
          kind: 'create', form: currentPaymentForm(), request: paymentData,
        })
      }
      setUnconfirmedPayment(intent)
      const send = intent.kind === 'allocate' ? paymentsAPI.allocatePayment : paymentsAPI.createPayment
      const response = await send(intent.request, intent.idempotencyKey)
      
      // Backend returns: { success: true, message: "...", data: { payment, invoice, customer } }
      const paymentResult = response?.data?.payment || response?.data
      if (response?.success !== false && paymentResult?.id) {
        paymentJournal.complete(scope, intent.idempotencyKey)
        if (scope !== paymentScopeRef.current) return
        setUnconfirmedPayment(null)
        // Tell every mounted screen at once; this is the committed response, not a refresh guess.
        if (String(paymentResult?.status || '').toUpperCase() !== 'VOID') {
          emitPaymentSaved({
            payment: paymentResult,
            updatedInvoices: updatedInvoicesFromPaymentResponse(response),
            customer: paymentCustomerFromResponse(response),
            request: intent.request,
            source: 'payment-modal'
          })
        }
        const invoiceData = response?.data?.invoice
        const mode = paymentResult?.mode || intent.request.mode
        const amount = paymentResult?.amount || intent.request.amount
        const adj = response?.data?.settlementAdjustment?.amount
        const adjPart = adj > 0 ? ` + ${money(adj)} adjustment` : ''
        
        const statusMsg = invoiceData?.invoiceNo
          ? ` Invoice ${invoiceData.invoiceNo} status: ${invoiceData.status || invoiceData.paymentStatus || 'PENDING'}`
          : ''
        const voided = String(paymentResult?.status || '').toUpperCase() === 'VOID'
        if (!voided) playSound('success')
        toast.success(voided ? 'This payment was cancelled. No new payment was recorded.' :
          `Payment Successful! ${money(amount)}${adjPart} (${mode})${statusMsg}`, { id: 'payment-success', duration: 5000 })

        // The payment is already saved. Nothing below may turn into an error toast.
        try {
          if (typeof onReceiptPreview === 'function') {
            offerReceiptPreviewAfterPayment(paymentResult, onReceiptPreview)
          } else {
            const blocked = receiptOfferBlockedMessage(paymentResult)
            if (blocked) {
              toast(blocked, { duration: 7000, id: 'payment-receipt-blocked' })
            }
          }
        } catch (postErr) {
          console.warn('Receipt offer failed after a saved payment', postErr)
        }

        try {
          // Not awaited into the catch below: a failing page refresh must not look like a failed payment.
          Promise.resolve(onPaymentSuccess?.(response?.data || response)).catch(e => console.warn('Refresh after payment failed', e))
        } catch (refreshErr) {
          console.warn('Refresh after payment failed', refreshErr)
        }
        onClose()
        
        // Reset form and confirmation
        setFormData({
          amount: 0,
          mode: 'CASH',
          reference: '',
          paymentDate: localDateString(new Date())
        })
        setShowConfirmation(false)
      } else {
        toast.error(response?.message || 'Failed to save payment', { id: 'payment-error' })
        setShowConfirmation(false) // Reset confirmation on error
      }
    } catch (error) {
      // A 400/422 means the server refused this payment and saved nothing for its key: release it so no retry banner is left behind.
      if (intent && isDefinitivePaymentRejection(error)) {
        paymentJournal.discard(scope, intent.idempotencyKey)
        if (scope === paymentScopeRef.current) setUnconfirmedPayment(null)
      }
      if (scope !== paymentScopeRef.current) return
      
      setShowConfirmation(false) // Reset confirmation on error
      
      // Skip if interceptor already showed the error (prevents double toast)
      if (error._handledByInterceptor) {
        return
      }
      
      // Handle specific error cases
      if (error.message?.includes('CONFLICT') || error.response?.status === 409) {
        toast.error('Another user updated this invoice. Please refresh and try again.', {
          id: 'payment-error',
          duration: 5000
        })
        if (onPaymentSuccess) {
          onPaymentSuccess(null) // Trigger refresh
        }
      } else if (error.response?.data?.message?.includes('already recorded') || 
                 error.response?.data?.message?.includes('already fully paid')) {
        // Duplicate payment or already paid - show specific message
        toast.error(error.response.data.message, { id: 'payment-error', duration: 6000 })
        // Close modal and refresh data
        onPaymentSuccess?.(null)
        onClose()
      } else if (error.response?.data?.errors && Array.isArray(error.response.data.errors)) {
        const errorMsg = error.response.data.errors.join(', ')
        toast.error(errorMsg, { id: 'payment-error' })
      } else if (error.response?.data?.message) {
        toast.error(error.response.data.message, { id: 'payment-error' })
      } else {
        toast.error(error?.message || 'Payment is unconfirmed. Retry the previous payment.', { id: 'payment-error' })
      }
    } finally {
      submissionInProgressRef.current = false
      setLoading(false)
      if (submitButtonRef.current) {
        submitButtonRef.current.disabled = false
      }
    }
  }
  
  // Handle cancel confirmation
  const handleCancelConfirmation = () => {
    setShowConfirmation(false)
  }

  const handleConfirmDuplicate = () => {
    setShowDuplicateWarning(false)
    doSubmitPayment()
  }

  if (!isOpen) return null

  const enteredAmount = Number(formData.amount)
  const validEntered = Number.isFinite(enteredAmount) && enteredAmount > 0
  const invRemaining = invoice && validEntered
    ? Math.round((Number(invoice.outstandingAmount || 0) - enteredAmount) * 100) / 100
    : null
  const refPlaceholder = formData.mode === 'CHEQUE'
    ? 'Cheque number and bank'
    : formData.mode === 'ONLINE'
      ? 'Transfer reference or transaction ID'
      : 'Optional note'

  return (
  <>
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!loading) onClose() }}
      title={invoiceId ? 'Record payment' : 'Balance adjustment'}
      subtitle={invoice?.invoiceNo ? `Invoice ${invoice.invoiceNo}` : undefined}
      size="sm"
      closeOnOverlayClick={!loading}
    >
      {paymentRecoveryError && (
        <p role="alert" className="mb-4 rounded-[10px] bg-error-bg px-3 py-2 text-[13.5px] font-medium text-error-fg">
          {paymentRecoveryError}
        </p>
      )}
      {unconfirmedPayment && (
        <div role="status" className="mb-4 rounded-[14px] bg-warning-bg p-3.5 text-[13.5px] leading-[1.45] text-neutral-800 ring-1 ring-inset ring-warning-border">
          <p>Previous payment of {money(unconfirmedPayment.request.amount)} is unconfirmed. Retry it to confirm before recording another.</p>
          <button type="button" disabled={loading} onClick={() => doSubmitPayment(unconfirmedPayment)} className="mt-2.5 min-h-[38px] rounded-full bg-warning-fg px-4 text-[13px] font-semibold text-white hover:bg-[#964300] disabled:opacity-50">
            Retry previous payment
          </button>
        </div>
      )}

      {/* Invoice summary */}
      {invoice && (
        <div className="mb-4 rounded-[16px] bg-[#F5F5F7] p-4 ring-1 ring-inset ring-black/[0.04]">
          <div className="space-y-1.5 text-[13.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Total</span>
              <span className="font-medium text-neutral-900 tabular-nums">{money(invoice.totalAmount)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Paid</span>
              <span className={`font-medium tabular-nums ${Number(invoice.paidAmount) > 0 ? 'text-success-fg' : 'text-neutral-500'}`}>
                {money(invoice.paidAmount)}
              </span>
            </div>
          </div>
          <div className="mt-2.5 border-t border-black/[0.06] pt-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13.5px] font-medium text-neutral-600">Balance due</span>
              <span className="text-[17px] font-semibold tracking-[-0.015em] text-neutral-900 tabular-nums">
                {money(invoice.outstandingAmount)}
              </span>
            </div>
            {invRemaining != null && !settlementShortfall && (
              <p className={`mt-1 text-[13px] font-medium ${invRemaining === 0 ? 'text-success-fg' : invRemaining < 0 ? 'text-warning-fg' : 'text-neutral-500'}`}>
                {invRemaining === 0
                  ? 'Clears this invoice in full'
                  : invRemaining > 0
                    ? `Remaining after payment: ${money(invRemaining)}`
                    : `${money(Math.abs(invRemaining))} excess becomes customer credit`}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Amount *</label>
            <input
              aria-label="Amount"
              type="number"
              step="0.01"
              min="0.01"
              max={999999}
              inputMode="decimal"
              value={formData.amount}
              onChange={(e) => setFormData(prev => ({ ...prev, amount: parseFloat(e.target.value) || 0 }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 font-semibold text-neutral-900 tabular-nums outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              required
              disabled={loading}
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Method *</label>
            <select
              aria-label="Method"
              value={formData.mode}
              onChange={(e) => setFormData(prev => ({ ...prev, mode: e.target.value }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              required
              disabled={loading}
            >
              <option value="CASH">Cash</option>
              <option value="CHEQUE">Cheque</option>
              <option value="ONLINE">Bank transfer</option>
              <option value="CREDIT">Credit</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">Date *</label>
            <input
              aria-label="Date"
              type="date"
              value={formData.paymentDate}
              onChange={(e) => setFormData(prev => ({ ...prev, paymentDate: e.target.value }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              required
              disabled={loading}
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">
              {formData.mode === 'CHEQUE' || formData.mode === 'ONLINE' ? 'Reference' : 'Reference or note'}
              {(formData.mode === 'CHEQUE' || formData.mode === 'ONLINE') && <span className="ml-0.5 text-error-fg">*</span>}
            </label>
            <input
              type="text"
              value={formData.reference}
              onChange={(e) => setFormData(prev => ({ ...prev, reference: e.target.value }))}
              className="min-h-[42px] w-full rounded-[10px] bg-[rgba(118,118,128,0.12)] px-3.5 py-2 text-neutral-900 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary-500/30"
              placeholder={refPlaceholder}
              maxLength={200}
              disabled={loading}
            />
          </div>
        </div>

        {settlementAdjustmentsEnabled && settlementShortfall > 0 && (
          <div className="space-y-2.5 rounded-[14px] bg-warning-bg/70 p-3.5 ring-1 ring-inset ring-warning-border">
            <p className="text-[13.5px] leading-[1.45] text-neutral-800">
              Cash is <strong className="font-semibold tabular-nums">{money(settlementShortfall)}</strong> short of closing this invoice. You can record an authorized adjustment (not counted as cash received).
            </p>
            <label className="flex cursor-pointer items-start gap-2 text-[13.5px] font-medium text-neutral-900">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={applySettlementAdjustment}
                onChange={(e) => setApplySettlementAdjustment(e.target.checked)}
                disabled={loading}
              />
              <span>Close invoice with {money(settlementShortfall)} adjustment</span>
            </label>
            {applySettlementAdjustment && (
              <textarea
                className="min-h-[72px] w-full rounded-[10px] bg-white px-3 py-2 text-[14px] text-neutral-900 outline-none ring-1 ring-inset ring-warning-border focus:ring-2 focus:ring-warning-fg/40"
                placeholder="Reason for adjustment (required)"
                value={settlementAdjustmentReason}
                onChange={(e) => setSettlementAdjustmentReason(e.target.value)}
                disabled={loading}
                maxLength={500}
              />
            )}
          </div>
        )}

        {/* Actions */}
        {!showConfirmation ? (
          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)]"
              disabled={loading}
            >
              Cancel
            </button>
            <button
              type="submit"
              ref={submitButtonRef}
              className="flex min-h-[44px] items-center justify-center rounded-full bg-primary-600 px-6 text-[15px] font-semibold text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={loading || formData.amount <= 0 || ((formData.mode === 'CHEQUE' || formData.mode === 'ONLINE') && !formData.reference?.trim())}
            >
              {loading ? 'Saving…' : 'Continue'}
            </button>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <div className="rounded-[14px] bg-warning-bg/75 p-4 ring-1 ring-inset ring-warning-border">
              <div className="mb-1.5 flex items-center gap-2 text-warning-fg">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                <span className="text-[14px] font-semibold">Confirm payment</span>
              </div>
              <p className="text-[13.5px] leading-[1.45] text-neutral-800">
                Record <strong className="font-semibold tabular-nums">{money(formData.amount)}</strong>
                {applySettlementAdjustment && settlementShortfall > 0 && (
                  <> plus <strong className="font-semibold tabular-nums">{money(settlementShortfall)}</strong> adjustment</>
                )}
                {invoice && <> for invoice <strong className="font-semibold">{invoice.invoiceNo}</strong></>} via <strong className="font-semibold">{formData.mode === 'ONLINE' ? 'Bank transfer' : formData.mode.charAt(0) + formData.mode.slice(1).toLowerCase()}</strong>
                {formData.mode === 'CHEQUE' && <span className="text-neutral-600"> (pending clearance)</span>}.
              </p>
              {invoice && formData.amount > (Number(invoice.outstandingAmount) || 0) + 0.01 && (
                <p className="mt-1.5 text-[13px] font-medium text-warning-fg">
                  Excess of {money(formData.amount - (Number(invoice.outstandingAmount) || 0))} will be added as customer credit.
                </p>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={handleCancelConfirmation}
                className="flex min-h-[44px] items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] px-5 text-[15px] font-semibold text-neutral-900 transition-colors hover:bg-[rgba(118,118,128,0.2)]"
                disabled={loading}
              >
                Back
              </button>
              <button
                type="submit"
                ref={submitButtonRef}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-primary-600 px-6 text-[15px] font-semibold text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={loading}
              >
                {loading ? 'Saving…' : <><CheckCircle className="h-4 w-4" aria-hidden /> Confirm payment</>}
              </button>
            </div>
          </div>
        )}
      </form>
    </Modal>

    {/* Duplicate payment warning — same amount + same day */}
    <ConfirmDangerModal
      isOpen={showDuplicateWarning}
      onClose={() => setShowDuplicateWarning(false)}
      onConfirm={handleConfirmDuplicate}
      title="Possible duplicate payment"
      message={`A payment of ${money(formData.amount)} was already recorded for this customer today. Record another payment anyway?`}
      confirmLabel="Record anyway"
    />
  </>
  )
}

export default PaymentModal

