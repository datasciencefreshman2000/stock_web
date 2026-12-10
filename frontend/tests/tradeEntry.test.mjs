import test from 'node:test'
import assert from 'node:assert/strict'
import { createTradeDraft, tradeDraftAfterSave } from '../src/utils/tradeEntry.js'

test('a successful backfill preserves date, account and side while clearing transaction values', () => {
  const submitted = { operation_id: 'saved', account: '美股', date: '2026-10-12', side: 'sell', ticker: 'NVDA', qty: '3', price: '125', fee: '2', note: 'old trade' }
  const next = tradeDraftAfterSave(submitted, submitted, 'next')
  assert.deepEqual(next, { operation_id: 'next', account: '美股', date: '2026-10-12', side: 'sell', ticker: '', qty: '', price: '', fee: '', note: '' })
  assert.equal(submitted.price, '125')
})
test('a response for an earlier trade cannot reset the date or steal the next draft', () => {
  const submitted = { operation_id: 'saved', date: '2026-10-12' }
  const nextDraft = { operation_id: 'next-edit', date: '2026-10-13', ticker: 'AAPL', qty: '1' }
  assert.equal(tradeDraftAfterSave(nextDraft, submitted, 'unused'), nextDraft)
})
test('fresh forms have a date and unique operation IDs without reusing transaction fields', () => {
  const fresh = createTradeDraft()
  assert.match(fresh.date, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(fresh.ticker, '')
  assert.notEqual(fresh.operation_id, createTradeDraft().operation_id)
})
