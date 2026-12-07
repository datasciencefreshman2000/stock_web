export const METRICS = {
  total_assets: { label: '總資產', color: '#5eead4' },
  roi: { label: '累計投資報酬率', color: '#a78bfa', percent: true },
  pnl: { label: '累計投資損益', color: '#38bdf8' },
  market_value: { label: '投資市值', color: '#60a5fa' },
  cash: { label: '現金淨額', color: '#fbbf24' },
  invested: { label: '投資淨投入', color: '#f472b6' },
}
export const SECTIONS = { overview: '資產摘要', trend: '歷史趨勢', allocation: '資產配置', accounts: '投資帳戶', investments: '基金與其他投資', pnl: '損益明細', cashRatio: '帳戶現金比例', external: '代管帳戶', quotes: '報價狀態' }
export const RANGES = [[7, '1 週'], [30, '1 月'], [90, '3 月'], [180, '6 月'], [365, '1 年'], [3660, '全部']]
export const SCOPES = [['__overall__', '我的資產'], ['台股', '台股'], ['美股', '美股'], ['爸媽美股', '爸媽美股 · 代管']]
export const DEFAULT_WIDGETS = [
  { id: 'overview', type: 'overview', width: 'full' },
  { id: 'trend-assets', type: 'trend', metric: 'total_assets', days: 90, account: '__overall__', width: 'full' },
  { id: 'trend-roi', type: 'trend', metric: 'roi', days: 90, account: '__overall__', width: 'half' },
  { id: 'allocation', type: 'allocation', width: 'half' },
  { id: 'accounts', type: 'accounts', width: 'half' },
  { id: 'investments', type: 'investments', width: 'half' },
  { id: 'pnl', type: 'pnl', width: 'half' },
  { id: 'cashRatio', type: 'cashRatio', width: 'half', hidden: true },
  { id: 'external', type: 'external', width: 'half', hidden: true },
  { id: 'quotes', type: 'quotes', width: 'full', hidden: true },
]
export function normalizePreferences(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const used = new Set()
  const widgets = (Array.isArray(input.widgets) ? input.widgets : DEFAULT_WIDGETS).filter(w => {
    if (!w || !SECTIONS[w.type] || typeof w.id !== 'string' || used.has(w.id)) return false
    used.add(w.id); return true
  }).slice(0, 24).map(w => ({
    ...w, width: w.width === 'half' ? 'half' : 'full', hidden: Boolean(w.hidden),
    metric: METRICS[w.metric] ? w.metric : 'total_assets',
    days: RANGES.some(([days]) => days === w.days) ? w.days : 90,
    account: SCOPES.some(([scope]) => scope === w.account) ? w.account : '__overall__',
    style: w.style === 'line' ? 'line' : 'area',
  }))
  const cards = Array.isArray(input.cards) ? [...new Set(input.cards.filter(key => METRICS[key]))] : ['market_value', 'cash', 'pnl']
  return { widgets, cards, theme: input.theme === 'graphite' ? 'graphite' : 'navy',
    compact: Boolean(input.compact), accent: ['teal', 'blue', 'violet'].includes(input.accent) ? input.accent : 'teal' }
}
export function moveWidget(widgets, id, step) {
  const next = [...widgets], from = next.findIndex(w => w.id === id), to = from + step
  if (from < 0 || to < 0 || to >= next.length) return widgets
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}
const sum = values => values.reduce((s, n) => s + Number(n || 0), 0)
export function currentPoint(data, account = '__overall__') {
  if (!data) return null
  const own = ['台股', '美股'].map(a => data.accounts?.[a] || {})
  const scoped = account === '__overall__' ? own : [data.accounts?.[account] || {}]
  if ((account === '__overall__' && data.valuation_complete === false) || scoped.some(a => a.valuation_complete === false)) return null
  const investments = account === '__overall__' ? data.investments || [] : []
  const invested = sum(scoped.map(a => a.invested_twd)) + sum(investments.map(a => a.cost_twd))
  const realized = sum(scoped.map(a => a.realized_pnl_twd))
  const unrealized = sum(scoped.map(a => a.unrealized_pnl_twd)) + sum(investments.map(a => a.pnl_twd))
  const pnl = realized + unrealized
  const market = sum(scoped.map(a => a.market_value_twd)) + sum(investments.map(a => a.value_twd))
  const cash = sum(scoped.map(a => a.inferred_cash_twd)) + (account === '__overall__' ? Number(data.cash?.own_twd_equivalent ?? data.cash?.twd_equivalent ?? 0) + Number(data.manual_investment_cash_total || 0) : 0)
  return { total_assets: account === '__overall__' ? data.own_total_assets ?? data.total_assets : scoped[0].account_total_twd,
    pnl, realized_pnl: realized, unrealized_pnl: unrealized, invested, market_value: market, cash,
    roi: invested > 0 ? pnl / invested : null }
}
export function mergeLivePoint(points, live, date) {
  const dates = new Map(points.filter(p => p.date <= date).map(p => [p.date, p]))
  if (live) dates.set(date, { ...live, date, live: true })
  return [...dates.values()].sort((a, b) => a.date.localeCompare(b.date))
}
