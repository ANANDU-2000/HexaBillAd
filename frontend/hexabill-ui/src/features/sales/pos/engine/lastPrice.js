// P1-03: customer last price per product AND unit (server: GET /customers/{id}/item-prices).
// Rules: a typed price ('manual') is never changed; a price is never reused for another unit (fall back to the
// catalog price, labelled as such); lines loaded from saved/held invoices carry no `pricedFor` and are never
// repriced automatically, so historical prices cannot change by switching customers.

export const normalizeUnit = (unit) => (unit == null || String(unit).trim() === '' ? 'CRTN' : String(unit).trim().toUpperCase())

export const priceKey = (productId, unit) => `${productId}|${normalizeUnit(unit)}`

/** Customer key for `pricedFor`: the customer id, or 'cash' for walk-in / no customer. */
export const customerKeyOf = (customer) => (customer && customer.id && customer.id !== 'cash' ? String(customer.id) : 'cash')

/** rows: API rows { productId, unitType, lastUnitPrice, lastSaleId, lastInvoiceNo, lastSaleDate } */
export function buildPriceMap (rows) {
  const map = {}
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r?.productId == null || r.lastUnitPrice == null) continue
    map[priceKey(r.productId, r.unitType)] = {
      price: Number(r.lastUnitPrice),
      invoiceNo: r.lastInvoiceNo || null,
      date: r.lastSaleDate || null,
    }
  }
  return map
}

export const catalogPriceOf = (product) => Number(product?.sellPrice || product?.costPrice || 0)

/**
 * Price for a product in a unit: the customer's last price for that exact unit, else the catalog price.
 * @returns {{ unitPrice: number, priceSource: 'last'|'catalog', priceInvoiceNo: string|null, priceDate: string|null }}
 */
export function resolvePrice (productId, unitType, catalogPrice, priceMap) {
  const last = priceMap?.[priceKey(productId, unitType)]
  if (last && Number.isFinite(last.price) && last.price >= 0) {
    return { unitPrice: last.price, priceSource: 'last', priceInvoiceNo: last.invoiceNo, priceDate: last.date }
  }
  return { unitPrice: Number(catalogPrice) || 0, priceSource: 'catalog', priceInvoiceNo: null, priceDate: null }
}

/** Same VAT math as PosEnterprisePage.updateCartItem: Total = qty x price - discount; VAT on Total. */
export function lineAmounts (qty, unitPrice, discount, vatPercent) {
  const q = typeof qty === 'number' ? qty : 0
  const p = typeof unitPrice === 'number' ? unitPrice : 0
  const d = typeof discount === 'number' ? discount : 0
  if (!(p > 0 && q > 0)) return { vatAmount: 0, lineTotal: 0 }
  const rowTotal = q * p - d
  const vatAmount = Math.round(rowTotal * (vatPercent / 100) * 100) / 100
  return { vatAmount, lineTotal: rowTotal + vatAmount }
}

/** May the POS change this line's price by itself? Only lines it priced itself and nobody typed over. */
export const isAutoPriced = (line) => !!line && line.priceSource !== 'manual' && line.pricedFor != null && line.catalogPrice != null

/** Re-resolve one auto-priced line (customer switch or unit change). Other lines are returned unchanged. */
export function repriceLine (line, priceMap, vatPercent, customerKey) {
  if (!isAutoPriced(line) || line.productId == null) return line
  const resolved = resolvePrice(line.productId, line.unitType, line.catalogPrice, priceMap)
  const amounts = lineAmounts(line.qty, resolved.unitPrice, line.discount, vatPercent)
  return { ...line, ...resolved, ...amounts, pricedFor: customerKey ?? line.pricedFor }
}

/** After a customer switch: reprice auto-priced lines that were priced for someone else. */
export function repriceCart (cart, priceMap, vatPercent, customerKey) {
  if (!Array.isArray(cart)) return cart
  let changed = false
  const next = cart.map((line) => {
    if (!isAutoPriced(line) || line.pricedFor === customerKey) return line
    changed = true
    return repriceLine(line, priceMap, vatPercent, customerKey)
  })
  return changed ? next : cart
}

/** Small label under the price field. */
export function priceLabel (line) {
  if (!line) return null
  if (line.priceSource === 'last') {
    const parts = ['Last price']
    if (line.priceInvoiceNo) parts.push(line.priceInvoiceNo)
    if (line.priceDate) {
      const d = new Date(line.priceDate)
      if (!Number.isNaN(d.getTime())) parts.push(d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }))
    }
    return parts.join(' · ')
  }
  if (line.priceSource === 'catalog' && line.pricedFor != null) return 'Catalog price'
  return null
}
