// Imported history archive ("legacy") presentation helpers.
// Every name, tax number and count shown for an archive comes from GET /api/legacy/archive-info for the
// signed-in tenant. Nothing here may name a client or hold a client's figures (UX-01).

export const EMPTY_ARCHIVE = Object.freeze({
  hasArchive: false,
  issuerName: '',
  issuerTaxId: null,
  invoiceCount: 0,
  pendingInvoiceCount: 0,
  purchaseCount: 0,
  expenseCount: 0,
  paymentCount: 0,
})

/** Normalises an API envelope (or nothing) into the archive shape; unknown or failed responses mean "no archive". */
export function normalizeArchiveInfo (response) {
  const data = response?.success ? response.data : null
  if (!data || data.hasArchive !== true) return { ...EMPTY_ARCHIVE }
  const count = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.trunc(Number(v)) : 0)
  return {
    hasArchive: true,
    issuerName: typeof data.issuerName === 'string' ? data.issuerName.trim() : '',
    issuerTaxId: typeof data.issuerTaxId === 'string' && data.issuerTaxId.trim() ? data.issuerTaxId.trim() : null,
    invoiceCount: count(data.invoiceCount),
    pendingInvoiceCount: count(data.pendingInvoiceCount),
    purchaseCount: count(data.purchaseCount),
    expenseCount: count(data.expenseCount),
    paymentCount: count(data.paymentCount),
  }
}

/** Plain label for the archive's source company, without inventing one. */
export function archiveSourceLabel (archive) {
  return archive?.issuerName ? archive.issuerName : 'your previous system'
}

/** "Historical (Name · 1,234)" style tab label; the count is omitted when unknown. */
export function archiveTabLabel (archive, count) {
  const name = archive?.issuerName ? archive.issuerName : 'Historical'
  const n = Number(count)
  const suffix = Number.isFinite(n) && n > 0 ? ` · ${n.toLocaleString('en-US')}` : ''
  return archive?.issuerName ? `Historical (${name}${suffix})` : `Historical${suffix ? ` (${suffix.slice(3)})` : ''}`
}
