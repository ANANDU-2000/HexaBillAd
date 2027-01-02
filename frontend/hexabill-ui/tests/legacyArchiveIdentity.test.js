import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeArchiveInfo, archiveTabLabel, archiveSourceLabel, EMPTY_ARCHIVE } from '../src/utils/legacyArchive.js'

test('UX-01: a tenant without an archive gets no identity and no counts', () => {
  assert.deepEqual(normalizeArchiveInfo({ success: true, data: { hasArchive: false, issuerName: 'X', invoiceCount: 5 } }), { ...EMPTY_ARCHIVE })
  assert.deepEqual(normalizeArchiveInfo(null), { ...EMPTY_ARCHIVE })
  assert.deepEqual(normalizeArchiveInfo({ success: false }), { ...EMPTY_ARCHIVE })
})

test('UX-01: archive identity and counts come only from the API response', () => {
  const a = normalizeArchiveInfo({ success: true, data: { hasArchive: true, issuerName: ' Old Co ', issuerTaxId: '123', invoiceCount: 12, pendingInvoiceCount: 3, purchaseCount: '7' } })
  assert.equal(a.issuerName, 'Old Co')
  assert.equal(a.issuerTaxId, '123')
  assert.equal(a.invoiceCount, 12)
  assert.equal(a.pendingInvoiceCount, 3)
  assert.equal(a.purchaseCount, 7)
  assert.equal(archiveTabLabel(a, 1563), 'Historical (Old Co · 1,563)')
  assert.equal(archiveSourceLabel({ issuerName: '' }), 'your previous system')
})

// Guard: no client name, tax number or archive count may be hard-coded in shipped UI source.
const FORBIDDEN = [/starplus foodstuff/i, /100366253100003/, /5,109/, /Pending Only \(93/, /Starplus · 1,563/]
function walk (dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(jsx?|tsx?)$/.test(name)) out.push(p)
  }
  return out
}

test('UX-01: UI source carries no hard-coded archive client identity or counts', () => {
  const offenders = []
  for (const file of walk(fileURLToPath(new URL('../src', import.meta.url)))) {
    const text = readFileSync(file, 'utf8')
    for (const re of FORBIDDEN) if (re.test(text)) offenders.push(`${file.replace(/\\/g, '/').split('/src/')[1]} ${re}`)
  }
  assert.deepEqual(offenders, [])
})
