// Clarity (Dec 2026): one fixed colour per menu item, shown as a small Apple-style icon tile.
// Colour is only a finding aid; every item still has its text label.
export const NAV_TILE_COLORS = {
  dashboard: '#0A84FF',
  pos: '#34C759',
  'billing-history': '#5856D6',
  'sales-ledger': '#0A84FF',
  ledger: '#FF9500',
  payments: '#30B0C7',
  purchases: '#30B0C7',
  expenses: '#FF2D55',
  customers: '#FF9500',
  products: '#AF52DE',
  suppliers: '#30B0C7',
  branches: '#34C759',
  pricelist: '#8E8E93',
  documents: '#0A84FF',
  'my-routes': '#34C759',
  'route-map': '#00C7BE',
  'stock-adjustments': '#AF52DE',
  quotations: '#5856D6',
  'delivery-notes': '#00C7BE',
  'returns-create': '#FF3B30',
  agreements: '#5856D6',
  'salary-certificates': '#34C759',
  reports: '#0A84FF',
  'daily-close': '#FF9500',
  'vat-return': '#FF3B30',
  'profit-history': '#34C759',
  worksheet: '#8E8E93',
  users: '#5856D6',
  settings: '#8E8E93',
  audit: '#8E8E93',
  backup: '#30B0C7',
  profile: '#8E8E93',
  help: '#0A84FF',
  feedback: '#FF9500',
  signout: '#FF3B30',
  more: '#8E8E93',
}

export function navTileColor(id) {
  return NAV_TILE_COLORS[id] || '#8E8E93'
}
