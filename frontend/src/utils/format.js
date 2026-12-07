const moneyFormatters = new Map()
const numberFormatters = new Map()

export function money(value, currency = 'TWD') {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '--'
  if (!moneyFormatters.has(currency)) {
    moneyFormatters.set(currency, new Intl.NumberFormat('zh-TW', {
      style: 'currency', currency, maximumFractionDigits: currency === 'TWD' ? 0 : 2,
    }))
  }
  return moneyFormatters.get(currency).format(Number(value))
}

export function number(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '--'
  if (!numberFormatters.has(digits)) {
    numberFormatters.set(digits, new Intl.NumberFormat('zh-TW', { maximumFractionDigits: digits }))
  }
  return numberFormatters.get(digits).format(Number(value))
}

export function percent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '--'
  return `${(Number(value) * 100).toFixed(2)}%`
}

export function pnlClass(value) {
  if (value > 0) return 'text-emerald-300'
  if (value < 0) return 'text-rose-300'
  return 'text-slate-300'
}
