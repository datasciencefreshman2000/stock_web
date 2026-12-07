import test from 'node:test'
import assert from 'node:assert/strict'
import { currentPoint, mergeLivePoint, moveWidget, normalizePreferences } from '../src/utils/dashboard.js'

test('corrupt and obsolete preferences recover safely, preserving intentionally empty layouts', () => {
  assert.ok(normalizePreferences(null).widgets.length)
  assert.deepEqual(normalizePreferences({ widgets: [] }).widgets, [])
  const p = normalizePreferences({ widgets: [null, { id: 'a', type: 'trend', account: 'bad', metric: 'bad', days: -1 }, { id: 'a', type: 'trend' }, { id: 'b', type: 'unknown' }], cards: ['pnl', 'pnl', 'bad'] })
  assert.equal(p.widgets.length, 1)
  assert.equal(p.widgets[0].account, '__overall__')
  assert.equal(p.widgets[0].days, 90)
  assert.deepEqual(p.cards, ['pnl'])
})
test('widget reordering preserves configuration and respects boundaries', () => {
  const widgets = [{ id: 'a', hidden: true }, { id: 'b' }]
  assert.equal(moveWidget(widgets, 'a', -1), widgets)
  assert.deepEqual(moveWidget(widgets, 'b', -1).map(w => w.id), ['b', 'a'])
  assert.equal(widgets[0].hidden, true)
})
test('returns use investment profit and contributed capital, excluding managed assets', () => {
  const data = { total_assets: 50000, accounts: { 台股: { invested_twd: 10000, realized_pnl_twd: 200, unrealized_pnl_twd: 800 }, 爸媽美股: { invested_twd: 90000, realized_pnl_twd: 50000 } } }
  assert.equal(currentPoint(data).roi, .1)
  assert.equal(currentPoint(data).pnl, 1000)
  assert.equal(currentPoint(data).total_assets, 50000)
  assert.equal(currentPoint({ ...data, valuation_complete: false }), null)
  assert.equal(currentPoint({ accounts: {} }).roi, null)
})
test('live values replace the current day, future points are excluded and past data stay intact', () => {
  const points = [{ date: '2026-12-06', pnl: 10 }, { date: '2026-12-07', pnl: 20 }, { date: '2026-12-08', pnl: 100 }]
  const result = mergeLivePoint(points, { pnl: 30 }, '2026-12-07')
  assert.deepEqual(result.map(p => p.pnl), [10, 30])
  assert.equal(points[1].pnl, 20)
})
