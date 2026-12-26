// Apple style (Dec 26, owner picked): one system colour per area of the business.
// Text shades are the darker Apple variants so labels stay readable on white.
const AREAS = [
  [/overdue|late|alert|unpaid bills?$/i, '#D70015'],
  [/unpaid|pending|owe|due|outstanding|balance|receivable|credit/i, '#C93400'],
  [/expense|spending|spent/i, '#D30F45'],
  [/purchase|supplier|payable|buying|stock-in/i, '#0E7C86'],
  [/profit|margin|vat|tax|cogs|cost/i, '#5856D6'],
  [/received|paid|collected|payment|cash|refund/i, '#0071E3'],
  [/sales|sold|revenue|invoice|bills?\b/i, '#248A3D'],
  [/customer|people|user|staff|compan/i, '#8944AB'],
  [/stock|product|item|unit/i, '#A05A00'],
]

export function areaTextColor(label) {
  const text = String(label || '')
  const hit = AREAS.find(([re]) => re.test(text))
  return hit ? hit[1] : null
}
