import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../api/client'
import { usePrivacy } from '../../context/PrivacyContext'
import { currentPoint, mergeLivePoint, METRICS, RANGES, SCOPES } from '../../utils/dashboard'
import { taipeiDate } from '../../utils/dates'
import { money, percent, number } from '../../utils/format'

export default function TrendChart({ widget, summary, onChange }) {
  const { hideAmounts } = usePrivacy()
  const id = useId().replace(/:/g, '')
  const query = useQuery({ queryKey: ['dashboard-history', widget.account, widget.days],
    queryFn: () => api.getDashboardHistory(widget.account, widget.days), staleTime: 5 * 60 * 1000 })
  const metric = METRICS[widget.metric]
  const data = mergeLivePoint(query.data?.points || [], currentPoint(summary, widget.account), taipeiDate())
  const available = data.filter(p => Number.isFinite(p[widget.metric]))
  const last = available.at(-1)?.[widget.metric], first = available[0]?.[widget.metric]
  const difference = available.length > 1 ? last - first : null
  const format = value => metric.percent ? percent(value) : hideAmounts ? '••••' : money(value)
  const trendColor = metric.color
  return <div className="trend-content" data-page-keys="off" data-swipe-nav="off">
    <div className="trend-header flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="trend-summary"><div className="flex items-center gap-2 text-sm text-slate-400"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: trendColor }} />{metric.label}</div>
        <div className="mt-3 break-words text-3xl font-semibold tracking-tight tabular-nums text-white [overflow-wrap:anywhere]">{format(last)}</div>
        <p className="mt-2 text-xs text-slate-500">{difference === null ? '累積更多紀錄後顯示區間變化' : <><span className={difference >= 0 ? 'text-emerald-300' : 'text-rose-300'}>{difference > 0 ? '+' : ''}{metric.percent ? `${number(difference * 100)} 個百分點` : format(difference)}</span> · 相較區間首筆</>}</p>
      </div>
      <label className="sr-only" htmlFor={`${id}-metric`}>圖表指標</label>
      <select id={`${id}-metric`} aria-label="圖表指標" className="vault-select trend-metric-select" value={widget.metric} onChange={e => onChange({ metric: e.target.value })}>{Object.entries(METRICS).map(([key, m]) => <option key={key} value={key}>{m.label}</option>)}</select>
    </div>
    <div className="trend-filters mt-5 flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="vault-segments" aria-label="圖表時間範圍">{RANGES.map(([days, label]) => <button type="button" key={days} aria-pressed={widget.days === days} onClick={() => onChange({ days })}>{label}</button>)}</div>
      <div className="trend-scope-controls"><select aria-label="圖表帳戶" className="vault-select" value={widget.account} onChange={e => onChange({ account: e.target.value })}>{SCOPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="圖表樣式" className="vault-select" value={widget.style} onChange={e => onChange({ style: e.target.value })}><option value="area">面積圖</option><option value="line">折線圖</option></select></div>
    </div>
    {query.error ? <div role="alert" className="mt-4 rounded-xl border border-rose-400/20 p-3 text-sm text-rose-200">歷史資料讀取失敗。<button type="button" onClick={() => query.refetch()} className="ml-2 underline">重新讀取</button></div> : null}
    <div className="vault-trend-chart mt-5 h-64 min-w-0 sm:h-72" role="img" aria-label={`${metric.label}歷史趨勢，${available.length} 個資料點`}>
      {query.isLoading ? <div className="flex h-full items-center justify-center text-sm text-slate-500">正在整理歷史快照…</div> : available.length < 2 ? <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line text-center text-sm text-slate-400"><span>歷史曲線準備中</span><span className="max-w-xs px-4 text-xs leading-5 text-slate-500">至少需要兩筆有效紀錄。系統會依排程持續累積，沒有紀錄的過去不會補畫。</span></div> : <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 12, right: 8, left: 4, bottom: 4 }} accessibilityLayer>
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={trendColor} stopOpacity={0.22} /><stop offset="100%" stopColor={trendColor} stopOpacity={0.01} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--vault-line)" strokeDasharray="3 6" />
          <XAxis dataKey="date" tickFormatter={date => date.slice(5).replace('-', '/')} tick={{ fill: '#8191a9', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={40} />
          <YAxis width={58} tick={{ fill: '#8191a9', fontSize: 11 }} tickLine={false} axisLine={false} domain={['auto', 'auto']} tickFormatter={value => metric.percent ? `${number(value * 100, 1)}%` : hideAmounts ? '••••' : Math.abs(value) >= 10000 ? `${number(value / 10000, 1)}萬` : number(value, 0)} />
          <Tooltip labelFormatter={date => `${date} · 台北日期`} formatter={value => [format(value), metric.label]} contentStyle={{ borderRadius: 14, border: '1px solid var(--vault-line)', background: 'var(--vault-surface)', color: '#e2e8f0' }} cursor={{ stroke: '#64748b', strokeDasharray: '4 4' }} />
          {widget.style === 'line' ? <Line type="linear" dataKey={widget.metric} stroke={trendColor} strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls={false} /> : <Area type="linear" dataKey={widget.metric} stroke={trendColor} fill={`url(#${id})`} strokeWidth={2.5} isAnimationActive={false} connectNulls={false} />}
        </ComposedChart>
      </ResponsiveContainer>}
    </div>
    <p className="mt-3 text-[11px] leading-5 text-slate-500">每日最後一筆有效快照；今日使用目前估值。{widget.account === '__overall__' ? '不含代管帳戶。' : ''}{widget.metric === 'roi' || widget.metric === 'pnl' ? '損益為已實現＋未實現投資損益；報酬率以當時投資淨投入為分母，非時間加權或年化，入出金及匯率可能影響比例。' : '總資產變化也包含入出金、欠款調整與匯率變動，不等同投資獲利。'}</p>
  </div>
}
