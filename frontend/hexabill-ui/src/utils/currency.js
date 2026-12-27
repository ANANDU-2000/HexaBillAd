// Round to 2 decimal places (matches backend VatCalculator.Round for VAT previews)
export const roundMoney = (value) => Math.round(Number(value) * 100) / 100

// Currency utility for multi-currency support
export const CURRENCIES = {
  AED: { symbol: 'AED', name: 'UAE Dirham', position: 'after', decimals: 2 },
  INR: { symbol: '₹', name: 'Indian Rupee', position: 'before', decimals: 2 },
  USD: { symbol: '$', name: 'US Dollar', position: 'before', decimals: 2 },
  EUR: { symbol: '€', name: 'Euro', position: 'before', decimals: 2 }
}

export const formatCurrency = (amount, currency = 'AED') => {
  const config = CURRENCIES[currency] || CURRENCIES.AED
  const safeAmount = Number(amount)
  const val = (Number.isFinite(safeAmount) ? safeAmount : 0)
  // Thousands separators make large amounts readable at a glance (27,714.56 not 27714.56).
  const formattedAmount = val.toLocaleString('en-US', { minimumFractionDigits: config.decimals, maximumFractionDigits: config.decimals })
  
  if (config.position === 'before') {
    return `${config.symbol} ${formattedAmount}`
  } else {
    return `${formattedAmount} ${config.symbol}`
  }
}

export const parseCurrency = (value, currency = 'AED') => {
  const config = CURRENCIES[currency] || CURRENCIES.AED
  const symbol = config.symbol
  
  // Remove currency symbol and parse
  let cleanValue = value.toString().replace(symbol, '').trim()
  
  // Handle different decimal separators
  cleanValue = cleanValue.replace(',', '.')
  
  return parseFloat(cleanValue) || 0
}

export const getCurrencySymbol = (currency = 'AED') => {
  return CURRENCIES[currency]?.symbol || 'AED'
}

export const getCurrencyName = (currency = 'AED') => {
  return CURRENCIES[currency]?.name || 'UAE Dirham'
}

// Format balance like Tally (Dr: for Debit/Positive, Cr: for Credit/Negative)
// Guards against null/undefined/NaN - returns "0.00 AED" for invalid values
export const formatBalance = (balance, currency = 'AED') => {
  const config = CURRENCIES[currency] || CURRENCIES.AED
  const safeBalance = Number(balance)
  const val = Number.isFinite(safeBalance) ? safeBalance : 0
  const absBalance = Math.abs(val)
  const formattedAmount = absBalance.toLocaleString('en-US', { minimumFractionDigits: config.decimals, maximumFractionDigits: config.decimals })
  
  if (balance < 0) {
    // Negative balance = Credit (customer has overpaid or we owe them)
    return `Cr: ${formattedAmount} ${config.symbol}`
  } else if (balance > 0) {
    // Positive balance = Debit (customer owes us)
    return `Dr: ${formattedAmount} ${config.symbol}`
  } else {
    // Zero balance
    return `0.00 ${config.symbol}`
  }
}

// Balance without accounting shorthand: what they owe shows as a plain amount, money held for
// them (a credit) says "credit". Used in place of Dr/Cr outside the POS.
export const formatBalanceShort = (balance, currency = 'AED') => {
  const safeBalance = Number(balance)
  const val = Number.isFinite(safeBalance) ? safeBalance : 0
  if (val < 0) return `${formatCurrency(Math.abs(val), currency)} credit`
  return formatCurrency(val, currency)
}

// Plain-language balance for ledger/payment screens (no Dr/Cr accounting shorthand).
export const formatBalancePlain = (balance, currency = 'AED') => {
  const safeBalance = Number(balance)
  const val = Number.isFinite(safeBalance) ? safeBalance : 0
  if (val > 0) return `Customer owes ${formatCurrency(val, currency)}`
  if (val < 0) return `We owe customer ${formatCurrency(Math.abs(val), currency)}`
  return formatCurrency(0, currency)
}

// Format balance with color (red for debit, green for credit)
export const formatBalanceWithColor = (balance, currency = 'AED') => {
  const formatted = formatBalance(balance, currency)
  const colorClass = balance < 0 ? 'text-green-600 font-medium' : balance > 0 ? 'text-red-600 font-medium' : 'text-gray-600'
  return { formatted, colorClass }
}
// POS and the Dashboard keep the formatting the owner approved on 27 Dec: no thousands separators.
const plainNumber = (amount, decimals) => { const n = Number(amount); return (Number.isFinite(n) ? n : 0).toFixed(decimals) }
export const formatCurrencyLegacy = (amount, currency = 'AED') => {
  const config = CURRENCIES[currency] || CURRENCIES.AED
  const s = plainNumber(amount, config.decimals)
  return config.position === 'before' ? `${config.symbol} ${s}` : `${s} ${config.symbol}`
}
export const formatBalanceLegacy = (balance, currency = 'AED') => {
  const legacy = formatBalance(balance, currency)
  const config = CURRENCIES[currency] || CURRENCIES.AED
  const abs = Math.abs(Number(balance) || 0)
  return legacy.replace(abs.toLocaleString('en-US', { minimumFractionDigits: config.decimals, maximumFractionDigits: config.decimals }), abs.toFixed(config.decimals))
}
export const formatBalanceWithColorLegacy = (balance, currency = 'AED') => ({ ...formatBalanceWithColor(balance, currency), formatted: formatBalanceLegacy(balance, currency) })
