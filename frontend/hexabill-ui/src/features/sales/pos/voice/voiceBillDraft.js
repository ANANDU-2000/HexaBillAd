// Pure helpers for voice billing in POS. No React, no network: everything here is tested in tests/voiceBillDraft.test.js.
// The draft from the server is untrusted: only ids that exist in the POS's own customer and product lists are used.

import { catalogPriceOf, lineAmounts, normalizeUnit } from '../engine/lastPrice.js'
import { createRowId } from '../engine/rowId.js'

export const VOICE_MAX_SECONDS = 20

export const VOICE_LANGUAGE_NAMES = {
  en: 'English',
  ml: 'Malayalam',
  hi: 'Hindi',
  ur: 'Urdu',
  ar: 'Arabic',
  ta: 'Tamil',
}

/** Plain words for each refusal or failure code, with a short Malayalam line for drivers. Never a raw code. */
const MESSAGES = {
  monthly_limit: ['Voice limit reached for this month. Type the bill as usual.', 'ഈ മാസത്തെ വോയ്സ് പരിധി കഴിഞ്ഞു. സാധാരണ പോലെ ടൈപ്പ് ചെയ്യൂ.'],
  user_daily_limit: ['Your voice limit for today is reached. Type the bill as usual.', 'ഇന്നത്തെ വോയ്സ് പരിധി കഴിഞ്ഞു.'],
  voice_off: ['Voice billing is not switched on for your company.', ''],
  voice_unavailable: ['Voice is down right now. Type the bill as usual.', 'വോയ്സ് ഇപ്പോൾ ലഭ്യമല്ല. ടൈപ്പ് ചെയ്യൂ.'],
  not_approved: ['Voice is down right now. Type the bill as usual.', 'വോയ്സ് ഇപ്പോൾ ലഭ്യമല്ല. ടൈപ്പ് ചെയ്യൂ.'],
  read_timeout: ['That took too long. Try again, or type the bill.', 'വീണ്ടും ശ്രമിക്കൂ.'],
  read_failed: ['Could not read the bill. Try again, or type it.', 'ബിൽ വായിക്കാനായില്ല. വീണ്ടും ശ്രമിക്കൂ.'],
  too_long: ['The recording was too long. Keep it under 20 seconds.', ''],
  bad_format: ['This phone records in a format we cannot read yet. Type the bill.', ''],
  no_audio: ['I did not hear anything. Tap the mic and speak.', 'ഒന്നും കേട്ടില്ല. വീണ്ടും പറയൂ.'],
  network: ['No network. Type the bill, or try again when connected.', 'നെറ്റ്‌വർക്ക് ഇല്ല.'],
  mic_denied: ['The microphone is off for this site. Allow it in the browser, or type the bill.', ''],
  mic_missing: ['No microphone found. Type the bill.', ''],
}

export function voiceMessage (code) {
  const [en, ml] = MESSAGES[code] || ['Voice did not work. Type the bill as usual.', '']
  return { en, ml }
}

/** Is the mic usable? Returns { show, blocked, code }. Hidden when the add-on is off or in edit mode. */
export function micState (status, { isEditMode = false, supported = true } = {}) {
  if (isEditMode || !status || !status.enabled) return { show: false, blocked: true, code: 'voice_off' }
  if (!supported) return { show: true, blocked: true, code: 'mic_missing' }
  if (!status.available) return { show: true, blocked: true, code: 'voice_unavailable' }
  if (status.blocked) return { show: true, blocked: true, code: status.reason || 'monthly_limit' }
  return { show: true, blocked: false, code: null }
}

/**
 * Customer step: keep only choices that exist in the POS customer list (route-limited staff see fewer customers).
 * status: 'matched' (one, ready), 'choose' (tap one), 'missing' (pick by hand).
 */
export function resolveCustomer (draftCustomer, customers) {
  const byId = new Map((Array.isArray(customers) ? customers : []).filter((c) => c && c.id != null && c.id !== 'cash').map((c) => [Number(c.id), c]))
  const choices = (draftCustomer?.choices || []).map((c) => byId.get(Number(c.id))).filter(Boolean)
  const said = draftCustomer?.said || null
  if (String(draftCustomer?.status).toLowerCase() === 'matched' && choices.length === 1) return { status: 'matched', said, customer: choices[0], choices }
  if (choices.length > 0) return { status: 'choose', said, customer: null, choices }
  return { status: 'missing', said, customer: null, choices: [] }
}

/**
 * Item rows for the check screen. Each row: { key, said, qty, unit, status: 'ok'|'choose'|'missing', product, choices, warnings }.
 * Only products present in the POS product list are offered.
 */
export function reviewLines (draftLines, products) {
  const byId = new Map((Array.isArray(products) ? products : []).filter((p) => p && p.id != null).map((p) => [Number(p.id), p]))
  return (Array.isArray(draftLines) ? draftLines : []).map((line, index) => {
    const choices = (line?.choices || []).map((c) => byId.get(Number(c.id))).filter(Boolean)
    const status = String(line?.status).toLowerCase()
    const qty = typeof line?.qty === 'number' && line.qty > 0 ? line.qty : null
    const warnings = Array.isArray(line?.warnings) ? [...line.warnings] : []
    const base = { key: `v${index}`, said: line?.said || '', qty, unit: line?.unit || null, warnings }
    if (status === 'matched' && choices.length === 1) return { ...base, status: 'ok', product: choices[0], choices }
    if (choices.length > 0) return { ...base, status: 'choose', product: null, choices }
    return { ...base, status: 'missing', product: null, choices: [] }
  })
}

/** Pick one of the offered products for a row. Ignores a product that was not offered. */
export function pickProduct (row, product) {
  if (!row || !product || !row.choices.some((c) => Number(c.id) === Number(product.id))) return row
  const warnings = row.warnings.filter((w) => w !== 'unit_differs')
  if (row.unit && normalizeUnit(product.unitType) !== row.unit) warnings.push('unit_differs')
  return { ...row, status: 'ok', product, warnings }
}

export function setQty (row, qty) {
  const n = Number(qty)
  return { ...row, qty: Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null }
}

/** What still needs the driver before the bill can go on the cart. */
export function reviewProblems (customerState, rows) {
  const open = (Array.isArray(rows) ? rows : []).filter((r) => !r.removed)
  const toFix = open.filter((r) => r.status !== 'ok' || !(r.qty > 0)).length
  const customerToFix = customerState && customerState.status !== 'matched' ? 1 : 0
  return {
    toFix: toFix + customerToFix,
    usable: open.filter((r) => r.status === 'ok' && r.qty > 0).length,
    canApply: toFix === 0 && customerToFix === 0 && open.length > 0,
  }
}

/**
 * Cart lines for the checked rows. Priced at the catalog price for 'cash' on purpose: the POS reprices these lines to the
 * selected customer's last price the moment that customer's price list loads (engine/lastPrice.js repriceCart).
 */
export function cartLinesFromRows (rows, vatPercent) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => !r.removed && r.status === 'ok' && r.product && r.qty > 0)
    .map((r) => {
      const unitType = r.product.unitType || 'CRTN'
      const catalog = catalogPriceOf(r.product)
      const amounts = lineAmounts(r.qty, catalog, 0, vatPercent)
      return {
        rowId: createRowId(),
        productId: r.product.id,
        productName: r.product.nameEn,
        sku: r.product.sku,
        unitType,
        qty: r.qty,
        unitPrice: catalog,
        discount: 0,
        vatAmount: amounts.vatAmount,
        lineTotal: amounts.lineTotal,
        priceSource: 'catalog',
        priceInvoiceNo: null,
        priceDate: null,
        catalogPrice: catalog,
        pricedFor: 'cash',
        fromVoice: true,
      }
    })
}

/** Lines for the server's duplicate check: product, quantity, unit. */
export function duplicateCheckLines (cartLines) {
  return (Array.isArray(cartLines) ? cartLines : [])
    .filter((l) => l?.productId && Number(l.qty) > 0)
    .map((l) => ({ productId: Number(l.productId), qty: Number(l.qty), unitType: l.unitType || 'CRTN' }))
}

/** Plain words for the duplicate warning. */
export function duplicateMessage (dup) {
  if (!dup?.duplicate) return null
  const ago = dup.minutesAgo === 0 ? 'just now' : dup.minutesAgo === 1 ? '1 minute ago' : `${dup.minutesAgo} minutes ago`
  const who = dup.sameUser ? 'You' : (dup.savedBy || 'Someone')
  return `${who} saved the same bill${dup.invoiceNo ? ` (${dup.invoiceNo})` : ''} ${ago}. Add it again?`
}

/** Pick the recording type this browser supports, Android/Chrome first then iPhone/Safari. */
export function pickRecordingType (isTypeSupported) {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  if (typeof isTypeSupported !== 'function') return ''
  return types.find((t) => { try { return isTypeSupported(t) } catch { return false } }) || ''
}
