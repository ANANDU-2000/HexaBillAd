import { formatCurrency } from './currency.js'
import { getWhatsAppShareUrl } from './whatsapp.js'

// Digits for wa.me with the country code. Local UAE forms (050…, 50…) get 971, as the customer list already assumes.
export function reminderNumber (phone) {
  let digits = String(phone || '').replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = `971${digits.slice(1)}`
  else if (digits.length === 9 && digits.startsWith('5')) digits = `971${digits}`
  return digits.length >= 8 ? digits : null
}

// A ready-written WhatsApp reminder. It only opens the chat: the person reads it and presses send.
export function paymentReminder ({ name, phone, balance, companyName }) {
  const number = reminderNumber(phone)
  const due = Number(balance) || 0
  if (!number || due < 0.005) return null
  const from = companyName ? ` from ${companyName}` : ''
  const message = `Hello ${name || 'there'}, this is a payment reminder${from}. Your outstanding balance is ${formatCurrency(due)}. Please arrange payment when you can. Thank you.`
  return { message, url: getWhatsAppShareUrl(message, number) }
}
