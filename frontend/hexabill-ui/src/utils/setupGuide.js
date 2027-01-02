// The first-week checklist for a new company, built only from the dashboard's setup status.
export function setupProgress (status) {
  const steps = [
    { done: !!status?.hasBranch, label: 'Add branch', hint: 'A shop, warehouse or office you sell from.', path: '/branches' },
    { done: !!status?.hasRoute, label: 'Add route', hint: 'A delivery or sales round that belongs to a branch.', path: '/routes' },
    { done: !!status?.hasStaff, label: 'Add staff', hint: 'Logins for the people who bill and deliver.', path: '/users' },
    { done: status?.productCount > 0, label: 'Add products', hint: 'Items with their prices and units.', path: '/products' },
    { done: !!status?.hasPurchase, label: 'Add purchase', hint: 'A supplier bill brings the stock in.', path: '/purchases' },
    { done: status?.customerCount > 0, label: 'Add customers', hint: 'Who you sell to on account.', path: '/customers' },
    { done: !!status?.hasInvoice, label: 'Create first invoice', hint: 'Make one sale in POS.', path: '/pos' },
  ]
  return { steps, total: steps.length, done: steps.filter((s) => s.done).length, next: steps.find((s) => !s.done) || null }
}
