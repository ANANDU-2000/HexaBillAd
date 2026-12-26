const test = require('node:test')
const assert = require('node:assert')
const { isAllowedAppUrl, normalizeCompanyUrl } = require('../src/hosts')

const base = 'hexabill.company'

test('allows HexaBill company addresses only', () => {
  assert.equal(isAllowedAppUrl('https://acme.hexabill.company/login', base), true)
  assert.equal(isAllowedAppUrl('https://admin.hexabill.company/', base), true)
  assert.equal(isAllowedAppUrl('https://hexabill.company/', base), true)
  assert.equal(isAllowedAppUrl('http://acme.hexabill.company/', base), false)
  assert.equal(isAllowedAppUrl('https://acme.hexabill.company.evil.com/', base), false)
  assert.equal(isAllowedAppUrl('https://evilhexabill.company/', base), false)
  assert.equal(isAllowedAppUrl('https://wa.me/123', base), false)
  assert.equal(isAllowedAppUrl('not a url', base), false)
})

test('normalizes a saved company address', () => {
  assert.equal(normalizeCompanyUrl('https://Acme.hexabill.company/login?x=1', base), 'https://acme.hexabill.company/')
  assert.equal(normalizeCompanyUrl('https://admin.hexabill.company', base), 'https://admin.hexabill.company/')
  assert.equal(normalizeCompanyUrl('https://hexabill.company/', base), null)
  assert.equal(normalizeCompanyUrl('https://www.hexabill.company/', base), null)
  assert.equal(normalizeCompanyUrl('https://a.b.hexabill.company/', base), null)
  assert.equal(normalizeCompanyUrl('http://acme.hexabill.company/', base), null)
  assert.equal(normalizeCompanyUrl('https://acme.example.com/', base), null)
})
