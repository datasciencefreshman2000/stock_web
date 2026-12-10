import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMovementPayload, nextMovementDraft, movementBalanceEffects } from '../src/utils/movementDraft.js'

const form = { operation_id: 'first-id', movement_date: '2026-11-03', amount: '100.25',
  currency: 'TWD', to_currency: 'TWD', to_amount: '', from_bucket: '國泰現金', to_bucket: '身上現金',
  expense_tags: ['飲食', '交通'], income_source: '接案', other_type: '外面欠錢 (待收款)',
  note: ' 補登午餐 ', affects_balance: false }

test('consecutive backfill preserves date, account, category and balance choice with a fresh operation', () => {
  const next = nextMovementDraft(form, 'next-id')
  assert.equal(next.movement_date, '2026-11-03')
  assert.deepEqual(next.expense_tags, ['飲食', '交通'])
  assert.equal(next.from_bucket, '國泰現金')
  assert.equal(next.affects_balance, false)
  assert.equal(next.operation_id, 'next-id')
  assert.equal(next.amount, '')
  assert.equal(next.to_amount, '')
  assert.equal(next.note, '')
  assert.equal(form.operation_id, 'first-id', 'the queued original draft is never mutated')
})

test('historical expense is stored with its selected date and explicit balance choice', () => {
  const payload = buildMovementPayload('expense', form)
  assert.equal(payload.movement_date, '2026-11-03')
  assert.equal(payload.affects_balance, false)
  assert.equal(payload.note, '飲食, 交通 - 補登午餐')
  assert.equal(payload.operation_id, 'first-id')
  assert.deepEqual(movementBalanceEffects(payload), [])
})

test('a leading decimal is accepted without rounding fractional cents', () => {
  assert.equal(buildMovementPayload('expense', { ...form, amount: '.50' }).amount, 0.5)
  assert.throws(() => buildMovementPayload('expense', { ...form, amount: '.501' }), /金額/)
})

test('balance preview matches expense, income and cross-currency transfer deltas', () => {
  const live = { ...form, affects_balance: true }
  assert.deepEqual(movementBalanceEffects(buildMovementPayload('expense', live)), [
    { bucket: '國泰現金', amount: -100.25, currency: 'TWD' },
  ])
  assert.deepEqual(movementBalanceEffects(buildMovementPayload('income', live)), [
    { bucket: '身上現金', amount: 100.25, currency: 'TWD' },
  ])
  assert.deepEqual(movementBalanceEffects(buildMovementPayload('transfer', {
    ...live, to_bucket: '美股', to_currency: 'USD', to_amount: '3.21',
  })), [
    { bucket: '國泰現金', amount: -100.25, currency: 'TWD' },
    { bucket: '美股', amount: 3.21, currency: 'USD' },
  ])
})

test('the existing other-debt flow keeps its debt and bank effects', () => {
  const payload = buildMovementPayload('other', { ...form, affects_balance: true, other_type: '外面欠錢 (待還款)' }, { bankNames: ['第一現金'] })
  assert.equal(payload.from_bucket, '外面欠錢 (待還款)')
  assert.equal(payload.to_bucket, '第一現金')
  assert.equal(movementBalanceEffects(payload).length, 2)
})

test('incomplete dates, impossible dates, sub-cent amounts and same-account transfers cannot be queued', () => {
  for (const movement_date of ['', '2026-11', '2026-02-30']) {
    assert.throws(() => buildMovementPayload('expense', { ...form, movement_date }), /日期/)
  }
  for (const amount of ['', '0', '-2', '1.001', 'Infinity']) {
    assert.throws(() => buildMovementPayload('expense', { ...form, amount }), /金額/)
  }
  assert.throws(() => buildMovementPayload('transfer', { ...form, to_bucket: form.from_bucket }), /同一帳戶/)
})
