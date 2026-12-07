import { ACCOUNTS } from '../constants.js'
import { taipeiDate } from './dates.js'

export const COMBINED_HISTORY_ACCOUNT = '__combined__'
export const MASKED_VALUE = '••••'
export const HISTORY_ACCOUNT_OPTIONS = [
  ...ACCOUNTS.map((item) => ({ value: item, label: item })),
  {
    value: COMBINED_HISTORY_ACCOUNT,
    label: `${ACCOUNTS[0]} + ${ACCOUNTS[1]} + ${ACCOUNTS[2]}`,
  },
]

export function dateValue(date) {
  return taipeiDate(date)
}

export function rangeFilters(type, now = new Date()) {
  if (type === 'all') return { start_date: '', end_date: '' }
  // Work with Taipei calendar days in UTC so browser timezone and DST cannot
  // move the range. Clamp month ends: March 31 minus one month is February 28.
  const end = taipeiDate(now)
  const start = new Date(`${end}T00:00:00Z`)
  if (type === '7d') start.setUTCDate(start.getUTCDate() - 6)
  const months = { '1m': 1, '3m': 3, '1y': 12 }[type]
  if (months) {
    const day = start.getUTCDate()
    start.setUTCDate(1)
    start.setUTCMonth(start.getUTCMonth() - months)
    const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate()
    start.setUTCDate(Math.min(day, lastDay))
  }
  if (type === 'ytd') start.setUTCMonth(0, 1)
  return { start_date: start.toISOString().slice(0, 10), end_date: end }
}

export function tradeQty(trade) {
  return Number(trade.buy_qty || 0) > 0 ? Number(trade.buy_qty || 0) : Number(trade.sell_qty || 0)
}

export function tradeAmount(trade) {
  const total = Number(trade.total)
  if (!Number.isNaN(total) && total !== 0) return Math.abs(total)
  return Math.abs(Number(trade.price || 0) * tradeQty(trade))
}

export function tradeAccountRatio(trade, accountSummaries, fallbackAccount) {
  const account = trade.account || fallbackAccount
  const accountTotal = Number(accountSummaries?.[account]?.account_total || 0)
  const amount = tradeAmount(trade)
  return accountTotal > 0 && amount > 0 ? amount / accountTotal : null
}

export function compareTradesNewestFirst(a, b) {
  const dateCompare = String(b.date || '').localeCompare(String(a.date || ''))
  if (dateCompare) return dateCompare
  const createdCompare = String(b.created_at || '').localeCompare(String(a.created_at || ''))
  if (createdCompare) return createdCompare
  return String(b.id || '').localeCompare(String(a.id || ''))
}

export function tradeFormFromTrade(trade, fallbackAccount) {
  const isBuy = Number(trade.buy_qty || 0) > 0
  const fallback = fallbackAccount === COMBINED_HISTORY_ACCOUNT ? ACCOUNTS[0] : fallbackAccount
  return {
    expected_updated_at: trade.updated_at,
    account: trade.account || fallback,
    ticker: trade.ticker || '',
    date: trade.date || dateValue(new Date()),
    side: isBuy ? 'buy' : 'sell',
    qty: tradeQty(trade) ? String(tradeQty(trade)) : '',
    price: trade.price === null || trade.price === undefined ? '' : String(trade.price),
    fee: trade.fee === null || trade.fee === undefined ? '' : String(trade.fee || ''),
    note: trade.note || '',
  }
}

export function isTwTradeForm(form) {
  return form.account === ACCOUNTS[0]
}

export function tradePayloadFromForm(form) {
  const qty = Number(form.qty)
  return {
    expected_updated_at: form.expected_updated_at,
    account: form.account,
    ticker: form.ticker.trim().toUpperCase(),
    date: form.date,
    buy_qty: form.side === 'buy' ? qty : null,
    sell_qty: form.side === 'sell' ? qty : null,
    price: Number(form.price),
    fee: isTwTradeForm(form) ? null : Number(form.fee || 0),
    note: form.note,
  }
}
