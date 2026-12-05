import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPriceMap, resolvePrice, repriceCart, repriceLine, priceLabel, customerKeyOf, isAutoPriced,
} from '../src/features/sales/pos/engine/lastPrice.js'

const rowsA = [
  { productId: 7, unitType: 'CRTN', lastUnitPrice: 150, lastSaleId: 11, lastInvoiceNo: 'INV-11', lastSaleDate: '2026-12-03T10:00:00Z' },
  { productId: 7, unitType: 'kg', lastUnitPrice: 12, lastSaleId: 12, lastInvoiceNo: 'INV-12', lastSaleDate: '2026-12-04T10:00:00Z' },
]
const mapA = buildPriceMap(rowsA)
const line = (over) => ({ productId: 7, unitType: 'CRTN', qty: 2, discount: 0, catalogPrice: 100, ...over })

test('PRICE-02/04: last price is per product AND unit; other units fall back to the catalog price', () => {
  assert.deepEqual(resolvePrice(7, 'crtn', 100, mapA), { unitPrice: 150, priceSource: 'last', priceInvoiceNo: 'INV-11', priceDate: '2026-12-03T10:00:00Z' })
  assert.equal(resolvePrice(7, 'KG', 100, mapA).unitPrice, 12)
  assert.deepEqual(resolvePrice(7, 'PIECE', 100, mapA), { unitPrice: 100, priceSource: 'catalog', priceInvoiceNo: null, priceDate: null })
  assert.equal(resolvePrice(8, 'CRTN', 30, mapA).priceSource, 'catalog')
  assert.equal(resolvePrice(7, 'CRTN', 100, {}).unitPrice, 100)
})

test('PRICE-03: switching customer reprices auto-priced lines, keeps typed prices and saved-invoice lines', () => {
  const cart = [
    line({ ...resolvePrice(7, 'CRTN', 100, mapA), pricedFor: '1' }),                 // A's last price
    line({ unitPrice: 99, priceSource: 'manual', pricedFor: '1' }),                  // typed by the cashier
    { productId: 7, unitType: 'CRTN', qty: 1, unitPrice: 140, priceSource: 'last' }, // loaded from a saved invoice
  ]
  const toB = repriceCart(cart, {}, 5, '2')
  assert.equal(toB[0].unitPrice, 100)
  assert.equal(toB[0].priceSource, 'catalog')
  assert.equal(toB[0].pricedFor, '2')
  assert.equal(toB[0].lineTotal, 210) // 2 x 100 + 5%
  assert.equal(toB[1], cart[1])
  assert.equal(toB[2], cart[2])
  // Same customer again: nothing changes (no needless re-render).
  assert.equal(repriceCart(toB, {}, 5, '2'), toB)
  // Back to A: A's price returns.
  assert.equal(repriceCart(toB, mapA, 5, '1')[0].unitPrice, 150)
})

test('walk-in / cash uses catalog prices', () => {
  assert.equal(customerKeyOf(null), 'cash')
  assert.equal(customerKeyOf({ id: 'cash' }), 'cash')
  assert.equal(customerKeyOf({ id: 42 }), '42')
  const cart = [line({ ...resolvePrice(7, 'CRTN', 100, mapA), pricedFor: '1' })]
  assert.equal(repriceCart(cart, {}, 5, 'cash')[0].unitPrice, 100)
})

test('unit change re-resolves auto-priced lines only', () => {
  const auto = line({ ...resolvePrice(7, 'CRTN', 100, mapA), pricedFor: '1' })
  assert.equal(repriceLine({ ...auto, unitType: 'KG' }, mapA, 5, '1').unitPrice, 12)
  assert.equal(repriceLine({ ...auto, unitType: 'BOX' }, mapA, 5, '1').unitPrice, 100)
  const typed = { ...auto, unitPrice: 77, priceSource: 'manual' }
  assert.equal(repriceLine({ ...typed, unitType: 'KG' }, mapA, 5, '1').unitPrice, 77)
  assert.equal(isAutoPriced({ productId: 7, priceSource: 'last' }), false)
})

test('price label shows where the price came from', () => {
  assert.equal(priceLabel({ priceSource: 'last', priceInvoiceNo: 'INV-11', priceDate: '2026-12-03T10:00:00Z' }), 'Last price · INV-11 · 03 Dec')
  assert.equal(priceLabel({ priceSource: 'last' }), 'Last price')
  assert.equal(priceLabel({ priceSource: 'catalog', pricedFor: 'cash' }), 'Catalog price')
  assert.equal(priceLabel({ priceSource: 'catalog' }), null)
  assert.equal(priceLabel({ priceSource: 'manual' }), null)
})
