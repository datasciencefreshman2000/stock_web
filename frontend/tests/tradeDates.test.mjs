import test from 'node:test'
import assert from 'node:assert/strict'
import { dateValue, rangeFilters } from '../src/utils/trades.js'
import { money, number, percent } from '../src/utils/format.js'

test('history filters use the Taipei day across UTC midnight', () => {
  const now = new Date('2026-12-06T16:30:00Z')
  assert.equal(dateValue(now), '2026-12-07')
  assert.deepEqual(rangeFilters('1d', now), { start_date: '2026-12-07', end_date: '2026-12-07' })
  assert.deepEqual(rangeFilters('7d', now), { start_date: '2026-12-01', end_date: '2026-12-07' })
})

test('month and year ranges clamp month ends instead of overflowing', () => {
  assert.deepEqual(rangeFilters('1m', new Date('2026-03-31T00:00:00Z')),
    { start_date: '2026-02-28', end_date: '2026-03-31' })
  assert.deepEqual(rangeFilters('3m', new Date('2026-05-31T00:00:00Z')),
    { start_date: '2026-02-28', end_date: '2026-05-31' })
  assert.deepEqual(rangeFilters('1y', new Date('2024-02-29T00:00:00Z')),
    { start_date: '2023-02-28', end_date: '2024-02-29' })
  assert.deepEqual(rangeFilters('ytd', new Date('2026-12-31T16:30:00Z')),
    { start_date: '2027-01-01', end_date: '2027-01-01' })
})

test('non-finite financial figures render as unavailable', () => {
  for (const value of [NaN, Infinity, -Infinity, 'Infinity', null, undefined]) {
    assert.equal(money(value), '--')
    assert.equal(number(value), '--')
    assert.equal(percent(value), '--')
  }
  assert.equal(money(-1234, 'USD'), '-US$1,234.00')
  assert.equal(number(1234.567, 2), '1,234.57')
  assert.equal(percent(-0.1234), '-12.34%')
})
