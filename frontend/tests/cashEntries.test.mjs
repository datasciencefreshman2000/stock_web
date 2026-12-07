import test from 'node:test'
import assert from 'node:assert/strict'
import { cashEntryCents, customCashRows, createCashEntryPayload, cashAdjustmentPayload } from '../src/utils/cashEntries.js'

const debt = { id: 'debt', name: '小明', category: '負債', currency: 'TWD', amount: '-100.10', updated_at: 'version-1' }
const draft = { name: ' 小明 ', category: '負債', currency: 'TWD', amount: '100.10', operation_id: 'operation' }

test('debt is negative, receivable positive, and a free entry preserves its sign', () => {
  assert.equal(createCashEntryPayload(draft, []).amount, -100.10)
  assert.equal(createCashEntryPayload({ ...draft, category: '應收款' }, []).amount, 100.10)
  assert.equal(createCashEntryPayload({ ...draft, category: '自訂資產', amount: '-100.10' }, []).amount, -100.10)
  assert.throws(() => createCashEntryPayload({ ...draft, amount: '-1' }, []))
  assert.equal(createCashEntryPayload(draft, []).operation_id, 'operation')
})

test('names are trimmed and duplicate same-currency accounts are rejected', () => {
  assert.throws(() => createCashEntryPayload(draft, [debt]), /已存在/)
  assert.equal(createCashEntryPayload({ ...draft, currency: 'USD' }, [debt]).name, '小明')
  assert.throws(() => createCashEntryPayload({ ...draft, name: ' ' }, []))
})

test('incomplete, nonfinite, excessive and sub-cent amounts cannot silently become zero or round', () => {
  for (const raw of ['', ' ', '-', '.', '1e2', 'Infinity', 'NaN', '1.001', '900719925474099']) {
    assert.throws(() => cashEntryCents(raw), raw)
  }
  assert.equal(cashEntryCents('0.29'), 29)
  assert.equal(cashEntryCents('-.50'), -50)
})

test('repayment and settlement carry a stable ID and the original version', () => {
  const adjustment = { mode: 'increase', amount: '40.03', reason: ' 已還部分 ', operation_id: 'retry-id' }
  assert.deepEqual(cashAdjustmentPayload(debt, adjustment), {
    delta: 40.03, reason: '已還部分', operation_id: 'retry-id', expected_updated_at: 'version-1',
  })
  assert.equal(cashAdjustmentPayload(debt, { ...adjustment, mode: 'settle' }).delta, 100.10)
  assert.throws(() => cashAdjustmentPayload(debt, { ...adjustment, amount: '100.11' }), /超過/)
  assert.throws(() => cashAdjustmentPayload(debt, { ...adjustment, reason: ' ' }), /原因/)
  assert.throws(() => cashAdjustmentPayload({ ...debt, amount: 0 }, { ...adjustment, mode: 'settle' }), /已結清/)
})

test('receivable collection subtracts without crossing zero; credit-card debt remains in its existing panel', () => {
  const receivable = { ...debt, category: '應收款', amount: 0.30 }
  const adjustment = { mode: 'decrease', amount: '0.10', reason: '收到還款', operation_id: 'operation' }
  assert.equal(cashAdjustmentPayload(receivable, adjustment).delta, -0.1)
  assert.throws(() => cashAdjustmentPayload(receivable, { ...adjustment, amount: '0.31' }), /超過/)
  assert.deepEqual(customCashRows([debt, { ...debt, name: '信用卡欠錢' }, { ...debt, category: '現金' }]), [debt])
})
