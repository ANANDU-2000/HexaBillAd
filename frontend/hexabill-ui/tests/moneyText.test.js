import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/components/ui/Money.jsx', import.meta.url), 'utf8')
const re = new RegExp(src.match(/const MONEY_TEXT = \/(.*)\/\r?\n/)[1])
const isMoney = (t) => { const m = t.match(re); return Boolean(m) && !m[1] !== !m[4] }

test('currency strings are recognised in both orders', () => {
  for (const t of ['88.46 AED', 'AED 27,714.56', '-12.00 AED', '2,134.14 AED credit', '0.00 AED']) assert.ok(isMoney(t), t)
})

test('labels, sentences and bare numbers are left alone', () => {
  for (const t of ['Paid', '12', 'AED', '88.46', 'Paid 88.46 AED', 'AED 1 AED', '25 Dec 2026']) assert.ok(!isMoney(t), t)
})
