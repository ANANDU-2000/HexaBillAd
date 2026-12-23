import test from 'node:test'
import assert from 'node:assert/strict'
import {
  micState, resolveCustomer, reviewLines, pickProduct, setQty, reviewProblems, cartLinesFromRows,
  duplicateCheckLines, duplicateMessage, voiceMessage, pickRecordingType,
} from '../src/features/sales/pos/voice/voiceBillDraft.js'
import { repriceCart } from '../src/features/sales/pos/engine/lastPrice.js'

const customers = [{ id: 'cash', name: 'Cash' }, { id: 1, name: 'Al Noor Supermarket' }, { id: 2, name: 'Al Noor 2 Supermarket' }]
const products = [
  { id: 10, nameEn: 'Chicken Whole 1000g', sku: 'CHK', unitType: 'CRTN', sellPrice: 62 },
  { id: 11, nameEn: 'Chicken Breast 2kg', sku: 'CHB', unitType: 'CRTN', sellPrice: 80 },
  { id: 12, nameEn: 'Frozen Peas 1kg', sku: 'PEA', unitType: 'CRTN', sellPrice: 38 },
]

test('mic is hidden when the add-on is off or an old bill is being edited, grey when blocked', () => {
  assert.equal(micState(null).show, false)
  assert.equal(micState({ enabled: false }).show, false)
  assert.equal(micState({ enabled: true, available: true, blocked: false }, { isEditMode: true }).show, false)
  assert.deepEqual(micState({ enabled: true, available: true, blocked: true, reason: 'monthly_limit' }), { show: true, blocked: true, code: 'monthly_limit' })
  assert.deepEqual(micState({ enabled: true, available: false, blocked: true }), { show: true, blocked: true, code: 'voice_unavailable' })
  assert.deepEqual(micState({ enabled: true, available: true, blocked: false }), { show: true, blocked: false, code: null })
  assert.equal(micState({ enabled: true, available: true, blocked: false }, { supported: false }).code, 'mic_missing')
})

test('customer: a single match is ready, two near names must be chosen, unknown ids are dropped', () => {
  assert.equal(resolveCustomer({ status: 'Matched', choices: [{ id: 1 }] }, customers).customer.id, 1)
  const choose = resolveCustomer({ status: 'Choose', said: 'Al Noor', choices: [{ id: 1 }, { id: 2 }] }, customers)
  assert.equal(choose.status, 'choose')
  assert.equal(choose.customer, null)
  assert.equal(choose.choices.length, 2)
  // A customer this driver cannot see (another route) is never offered, even if the server matched it.
  assert.equal(resolveCustomer({ status: 'Matched', choices: [{ id: 99 }] }, customers).status, 'missing')
  assert.equal(resolveCustomer(null, customers).status, 'missing')
})

test('items: matched, choose and not found rows; picking only an offered product', () => {
  const rows = reviewLines([
    { said: 'chicken whole', qty: 10, unit: 'CRTN', status: 'Matched', choices: [{ id: 10 }], warnings: [] },
    { said: 'chicken', qty: 5, unit: null, status: 'Choose', choices: [{ id: 10 }, { id: 11 }], warnings: [] },
    { said: 'petti oil', qty: 2, unit: 'CRTN', status: 'NotFound', choices: [], warnings: [] },
    { said: 'peas', qty: null, unit: 'KG', status: 'Matched', choices: [{ id: 12 }], warnings: ['qty_unclear'] },
  ], products)
  assert.deepEqual(rows.map((r) => r.status), ['ok', 'choose', 'missing', 'ok'])
  assert.equal(pickProduct(rows[1], { id: 12 }), rows[1], 'a product that was not offered is ignored')
  const picked = pickProduct(rows[1], products[1])
  assert.equal(picked.status, 'ok')
  assert.equal(picked.product.id, 11)
  assert.ok(pickProduct({ ...rows[3], status: 'choose', choices: [products[2]] }, products[2]).warnings.includes('unit_differs'))
  assert.equal(setQty(rows[3], '2.5').qty, 2.5)
  assert.equal(setQty(rows[3], '-1').qty, null)
})

test('the bill cannot go on the cart until the customer and every row are settled', () => {
  const rows = reviewLines([
    { said: 'chicken whole', qty: 10, status: 'Matched', choices: [{ id: 10 }] },
    { said: 'petti oil', qty: 2, status: 'NotFound', choices: [] },
  ], products)
  const ready = { status: 'matched', customer: customers[1] }
  assert.deepEqual(reviewProblems(ready, rows), { toFix: 1, usable: 1, canApply: false })
  assert.equal(reviewProblems(ready, [rows[0], { ...rows[1], removed: true }]).canApply, true)
  assert.equal(reviewProblems({ status: 'choose' }, [rows[0]]).canApply, false)
  assert.equal(reviewProblems(ready, []).canApply, false)
})

test('cart lines use the catalog price for cash, then the POS reprices them to the customer\'s last price', () => {
  const rows = reviewLines([{ said: 'chicken whole', qty: 10, status: 'Matched', choices: [{ id: 10 }] }], products)
  const lines = cartLinesFromRows(rows, 5)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].unitPrice, 62)
  assert.equal(lines[0].vatAmount, 31)
  assert.equal(lines[0].lineTotal, 651)
  assert.equal(lines[0].pricedFor, 'cash')
  const repriced = repriceCart(lines, { '10|CRTN': { price: 60, invoiceNo: 'INV-1', date: null } }, 5, '1')
  assert.equal(repriced[0].unitPrice, 60)
  assert.equal(repriced[0].priceSource, 'last')
  assert.equal(repriced[0].lineTotal, 630)
})

test('duplicate check sends product, quantity and unit only, and the warning reads plainly', () => {
  assert.deepEqual(duplicateCheckLines([{ productId: 10, qty: 10, unitType: 'CRTN', unitPrice: 62 }, { productId: null, qty: '' }]),
    [{ productId: 10, qty: 10, unitType: 'CRTN' }])
  assert.equal(duplicateMessage({ duplicate: false }), null)
  assert.equal(duplicateMessage({ duplicate: true, invoiceNo: 'INV-2041', minutesAgo: 3, sameUser: true }),
    'You saved the same bill (INV-2041) 3 minutes ago. Add it again?')
  assert.equal(duplicateMessage({ duplicate: true, invoiceNo: 'INV-9', minutesAgo: 0, sameUser: false, savedBy: 'Rashid' }),
    'Rashid saved the same bill (INV-9) just now. Add it again?')
})

test('every refusal code has plain words, and unknown codes fall back safely', () => {
  for (const code of ['monthly_limit', 'user_daily_limit', 'voice_unavailable', 'read_failed', 'network', 'mic_denied']) {
    assert.ok(voiceMessage(code).en.length > 10)
    assert.ok(!voiceMessage(code).en.includes('_'))
  }
  assert.match(voiceMessage('something_else').en, /Type the bill/)
})

test('recording type: webm where supported, mp4 on iPhone, empty when nothing fits', () => {
  assert.equal(pickRecordingType((t) => t.startsWith('audio/webm')), 'audio/webm;codecs=opus')
  assert.equal(pickRecordingType((t) => t === 'audio/mp4'), 'audio/mp4')
  assert.equal(pickRecordingType(() => false), '')
  assert.equal(pickRecordingType(undefined), '')
})
