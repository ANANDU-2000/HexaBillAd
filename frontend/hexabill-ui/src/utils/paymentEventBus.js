// One committed-payment event for every screen that shows invoice/payment state.
// Emit only after the server confirms the payment. Listeners patch local rows immediately,
// then may refetch quietly; they must never turn a refresh failure into a payment failure.

export const PAYMENT_SAVED_EVENT = 'hexabill:payment-saved'

export function emitPaymentSaved ({ payment, updatedInvoices, customer, request, source } = {}) {
  if (typeof window === 'undefined') return
  const detail = {
    payment: payment || null,
    updatedInvoices: Array.isArray(updatedInvoices) ? updatedInvoices : [],
    customer: customer || null,
    request: request || null,
    source: source || 'unknown',
    at: Date.now()
  }
  try { window.dispatchEvent(new CustomEvent(PAYMENT_SAVED_EVENT, { detail })) } catch { /* older browser */ }
  // Existing screens already listen for this and refresh. It is now sent before the refresh,
  // so their rows update while the quieter reconciliation request is still in flight.
  try { window.dispatchEvent(new CustomEvent('paymentCreated', { detail })) } catch { /* older browser */ }
}

export function onPaymentSaved (handler) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {}
  const listener = (event) => handler(event?.detail || {})
  window.addEventListener(PAYMENT_SAVED_EVENT, listener)
  return () => window.removeEventListener(PAYMENT_SAVED_EVENT, listener)
}
