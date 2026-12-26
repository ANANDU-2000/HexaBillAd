// Colour is only a finding aid; every item still has its text label.
// Apple style (Dec 26, owner picked): one system colour per area of the business, so every icon matches.
// green selling, blue money in, pink spending, teal buying, orange owed, indigo profit and reports,
// purple people, yellow stock, red needs action, gray system.
export const NAV_TILE_COLORS = {
  dashboard: '#007AFF',
  pos: '#34C759',
  'billing-history': '#34C759',
  'sales-ledger': '#34C759',
  ledger: '#007AFF',
  payments: '#007AFF',
  purchases: '#30B0C7',
  expenses: '#FF2D55',
  customers: '#AF52DE',
  products: '#FFCC00',
  suppliers: '#30B0C7',
  branches: '#8E8E93',
  pricelist: '#FFCC00',
  documents: '#34C759',
  'my-routes': '#8E8E93',
  'route-map': '#8E8E93',
  'stock-adjustments': '#FFCC00',
  quotations: '#34C759',
  'delivery-notes': '#34C759',
  'returns-create': '#FF3B30',
  agreements: '#AF52DE',
  'salary-certificates': '#AF52DE',
  reports: '#5856D6',
  'daily-close': '#007AFF',
  'vat-return': '#5856D6',
  'profit-history': '#5856D6',
  worksheet: '#5856D6',
  users: '#AF52DE',
  settings: '#8E8E93',
  audit: '#8E8E93',
  backup: '#8E8E93',
  profile: '#8E8E93',
  help: '#8E8E93',
  feedback: '#8E8E93',
  signout: '#FF3B30',
  more: '#8E8E93',
  'pending-bills': '#FF9500',
}

export function navTileColor(id) {
  return NAV_TILE_COLORS[id] || '#8E8E93'
}
