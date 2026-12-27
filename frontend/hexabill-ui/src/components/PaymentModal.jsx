import { playSound } from '../utils/sounds'
import { useState, useEffect, useRef, useMemo } from 'react'
import { X, Wallet, DollarSign, Calendar, FileText, AlertTriangle, CheckCircle } from 'lucide-react'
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

  return (
  <>
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-sm max-w-md w-full max-h-[90vh] max-h-[90dvh] overflow-y-auto overscroll-contain" role="dialog" aria-modal="true">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b">
          <div className="flex items-center gap-2">
            <Wallet className="w-5 h-5 text-success-fg" />
            <h2 className="text-xl font-semibold">
              {invoiceId ? 'Make Payment' : 'Add Balance Adjustment'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-neutral-600 transition-colors min-h-[44px] min-w-[44px] -mr-2 -my-2 flex items-center justify-center"
            disabled={loading}
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {paymentRecoveryError && <p role="alert" className="p-4 text-sm text-error-fg">{paymentRecoveryError}</p>}
        {unconfirmedPayment && (
          <div role="status" className="p-4 bg-warning-bg border-b border-warning-border text-sm text-warning-fg">
            <p>Previous payment of {money(unconfirmedPayment.request.amount)} is unconfirmed. Retry it to confirm the result before recording another payment.</p>
            <button type="button" disabled={loading} onClick={() => doSubmitPayment(unconfirmedPayment)} className="mt-2 min-h-[44px] px-3 border border-warning-border rounded-md font-medium">Retry previous payment</button>
          </div>
        )}
        {/* Invoice Info */}
        {invoice && (
          <div className="p-6 bg-neutral-50 border-b">
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-sm text-neutral-600">Invoice Number:</span>
                <span className="font-medium">{invoice.invoiceNo}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-neutral-600">Total Amount:</span>
                <span className="font-medium">{money(invoice.totalAmount)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-neutral-600">Paid So Far:</span>
                <span className="font-medium text-primary-600">{money(invoice.paidAmount)}</span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t">
                <span className="text-sm font-semibold text-neutral-700">Outstanding:</span>
                <span className="font-bold text-error-fg">{money(invoice.outstandingAmount)}</span>
              </div>
            </div>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Amount */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-2">
              <DollarSign className="w-4 h-4 inline mr-1" />
              Payment Amount *
            </label>
            <input aria-label="Number"
              type="number"
              step="0.01"
              min="0.01"
              max={999999}
              inputMode="decimal"
              value={formData.amount}
              onChange={(e) => setFormData(prev => ({ ...prev, amount: parseFloat(e.target.value) || 0 }))}
              className="w-full px-4 py-2.5 min-h-[44px] border border-neutral-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
              required
              disabled={loading}
            />
            {invoice && (
              <p className="mt-1 text-xs text-neutral-500">
                Outstanding: {money(invoice.outstandingAmount)}
                {formData.amount > (Number(invoice.outstandingAmount) || 0) + 0.01 && !settlementShortfall && (
                  <span className="block mt-1 text-warning-fg font-medium">
                    Excess will be added as customer credit
                  </span>
                )}
              </p>
            )}
            {settlementAdjustmentsEnabled && settlementShortfall > 0 && (
              <div className="mt-3 p-3 border border-neutral-200 bg-white rounded-sm space-y-2">
                <p className="text-sm text-warning-fg">
                  Cash is {money(settlementShortfall)} short of closing this invoice. You can record an authorized settlement adjustment (not counted as cash received).
                </p>
                <label className="flex items-start gap-2 text-sm text-warning-fg cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={applySettlementAdjustment}
                    onChange={(e) => setApplySettlementAdjustment(e.target.checked)}
                    disabled={loading}
                  />
                  <span>Close invoice with authorized adjustment of {money(settlementShortfall)}</span>
                </label>
                {applySettlementAdjustment && (
                  <textarea
                    className="w-full px-3 py-2 border border-warning-border rounded-lg text-sm min-h-[72px]"
                    placeholder="Reason for adjustment (required)"
                    value={settlementAdjustmentReason}
                    onChange={(e) => setSettlementAdjustmentReason(e.target.value)}
                    disabled={loading}
                    maxLength={500}
                  />
                )}
              </div>
            )}
          </div>

          {/* Payment Mode */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-2">
              Payment Mode *
            </label>
            <select aria-label="Payment Mode"
              value={formData.mode}
              onChange={(e) => setFormData(prev => ({ ...prev, mode: e.target.value }))}
              className="w-full px-4 py-2.5 min-h-[44px] border border-neutral-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
              required
              disabled={loading}
            >
              <option value="CASH">Cash</option>
              <option value="CHEQUE">Cheque</option>
              <option value="ONLINE">Online Transfer</option>
              <option value="CREDIT">Credit</option>
            </select>
          </div>

          {/* Reference - required for Cheque and Online Transfer */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-2">
              <FileText className="w-4 h-4 inline mr-1" />
              Reference (Cheque No / Transaction ID) {(formData.mode === 'CHEQUE' || formData.mode === 'ONLINE') && <span className="text-red-500">*</span>}
            </label>
            <input
              type="text"
              value={formData.reference}
              onChange={(e) => setFormData(prev => ({ ...prev, reference: e.target.value }))}
              className="w-full px-4 py-2.5 min-h-[44px] border border-neutral-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
              placeholder={(formData.mode === 'CHEQUE' || formData.mode === 'ONLINE') ? 'Required for Cheque/Bank Transfer' : 'Optional'}
              maxLength={200}
              disabled={loading}
            />
          </div>

          {/* Payment Date */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-2">
              <Calendar className="w-4 h-4 inline mr-1" />
              Payment Date *
            </label>
            <input aria-label="Date"
              type="date"
              value={formData.paymentDate}
              onChange={(e) => setFormData(prev => ({ ...prev, paymentDate: e.target.value }))}
              className="w-full px-4 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
              required
              disabled={loading}
            />
          </div>

          {/* Actions — sticky so they stay reachable when the form scrolls */}
          <div className="sticky bottom-0 -mx-6 -mb-6 px-6 py-4 bg-white border-t border-neutral-100 flex gap-3">
            {!showConfirmation ? (
              // Initial form buttons
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 px-4 py-2.5 min-h-[44px] border border-neutral-300 rounded-lg text-neutral-700 hover:bg-neutral-50 transition-colors"
                  disabled={loading}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  ref={submitButtonRef}
                  className="flex-1 px-4 py-2.5 min-h-[44px] bg-success text-white rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={loading || formData.amount <= 0 || ((formData.mode === 'CHEQUE' || formData.mode === 'ONLINE') && !formData.reference?.trim())}
                >
                  {loading ? 'Processing...' : 'Continue'}
                </button>
              </>
            ) : (
              // Confirmation step buttons
              <div className="w-full space-y-4">
                <div className="p-4 bg-white border border-neutral-200 rounded-sm">
                  <div className="flex items-center gap-2 text-yellow-800 mb-2">
                    <AlertTriangle className="w-5 h-5" />
                    <span className="font-semibold">Confirm Payment</span>
                  </div>
                  <p className="text-sm text-yellow-700">
                    You are about to record <strong>{money(formData.amount)} cash received</strong>
                    {applySettlementAdjustment && settlementShortfall > 0 && (
                      <> plus <strong>{money(settlementShortfall)} authorized adjustment</strong> (applied {money((formData.amount || 0) + settlementShortfall)})</>
                    )}
                    {invoice && <> for invoice <strong>{invoice.invoiceNo}</strong></>}.
                  </p>
                  <p className="text-sm text-yellow-700 mt-2">
                    Payment Mode: <strong>{formData.mode}</strong>
                    {formData.mode === 'CHEQUE' && <span className="text-slate-700"> (Pending Clearance)</span>}
                  </p>
                  {invoice && formData.amount > (Number(invoice.outstandingAmount) || 0) + 0.01 && (
                    <p className="text-sm text-warning-fg mt-2 font-medium">
                      This payment exceeds outstanding by {money(formData.amount - (Number(invoice.outstandingAmount) || 0))}. The excess will be added as customer credit.
                    </p>
                  )}
                  <p className="text-xs text-yellow-600 mt-2">
                    This action cannot be easily undone. Please verify the details before confirming.
                  </p>
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={handleCancelConfirmation}
                    className="flex-1 px-4 py-2.5 min-h-[44px] border border-neutral-300 rounded-lg text-neutral-700 hover:bg-neutral-50 transition-colors"
                    disabled={loading}
                  >
                    ← Go Back
                  </button>
                  <button
                    type="submit"
                    ref={submitButtonRef}
                    className="flex-1 px-4 py-2.5 min-h-[44px] bg-success text-white rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    disabled={loading}
                  >
                    {loading ? (
                      <>Processing...</>
                    ) : (
                      <><CheckCircle className="w-4 h-4" /> Confirm Payment</>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>

    {/* Duplicate payment warning — same amount + same day */}
    <ConfirmDangerModal
      isOpen={showDuplicateWarning}
      onClose={() => setShowDuplicateWarning(false)}
      onConfirm={handleConfirmDuplicate}
      title="Possible Duplicate Payment"
      message={`A payment of ${money(formData.amount)} was already recorded for this customer today. Record another payment anyway?`}
      confirmLabel="Yes, Record Another"
    />
  </>
  )
}

export default PaymentModal

