import { Suspense, lazy, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Eye, EyeOff, LayoutGrid, Plus, RefreshCw, RotateCcw, Settings2, Trash2, Wallet } from 'lucide-react'
import { Link } from 'react-router-dom'
import ValuationNotice from '../components/ValuationNotice'
import CashRatioSection from '../components/dashboard/CashRatioSection'
import PriceStatus from '../components/PriceStatus'
import { ErrorBlock, LoadingBlock } from '../components/StateBlock'
import { usePrivacy } from '../context/PrivacyContext'
import { useRefreshAll, useSummaryQuery } from '../hooks/queries'
import { useDashboardPreferences } from '../hooks/useDashboardPreferences'
import { currentPoint, METRICS, moveWidget, SECTIONS } from '../utils/dashboard'
import { money, percent, pnlClass } from '../utils/format'
import { formatStamp, freshnessLabel } from '../utils/freshness'
const TrendChart = lazy(() => import('../components/dashboard/TrendChart'))
const AssetPieChart = lazy(() => import('../components/AssetPieChart'))

export default function Dashboard() {
  const [preferences, setPreferences] = useDashboardPreferences()
  const [editing, setEditing] = useState(false)
  const [newType, setNewType] = useState('trend')
  const { hideAmounts } = usePrivacy()
  const query = useSummaryQuery()
  const { refreshing, refreshNow, error: refreshError } = useRefreshAll()
  const data = query.data
  const show = value => hideAmounts ? '••••' : money(value)
  function patchWidget(id, patch) {
    setPreferences(p => ({ ...p, widgets: p.widgets.map(w => w.id === id ? { ...w, ...patch } : w) }))
  }
  function addWidget() {
    setPreferences(p => ({ ...p, widgets: [...p.widgets, { id: crypto.randomUUID(), type: newType, width: newType === 'trend' ? 'full' : 'half', metric: 'total_assets', days: 90, account: '__overall__' }] }))
  }
  if (query.isLoading && !data) return <LoadingBlock label="正在整理你的資產全景" />
  if (!data) return <ErrorBlock error={query.error || new Error('目前沒有可用的資產資料')} onRetry={query.refetch} />
  const own = ['台股', '美股']
  const current = currentPoint(data)
  const accounts = data.accounts || {}
  const investments = data.investments || []
  const updated = data.summary_cached_at || data.price_status?.finished_at
  const allocations = [
    ...own.map(name => ({ name, value: Number(accounts[name]?.market_value_twd || 0) })),
    { name: '其他投資', value: Number(data.investment_total || 0) },
    { name: '投資內現金', value: own.reduce((s, name) => s + Number(accounts[name]?.inferred_cash_twd || 0), 0) + Number(data.manual_investment_cash_total || 0) },
    { name: '現金淨額', value: Number(data.cash?.own_twd_equivalent ?? data.cash?.twd_equivalent ?? 0) },
  ]
  function accountRows(names, external = false) {
    return <div className="divide-y divide-line">{names.map(name => {
      const row = accounts[name]
      if (!row) return null
      const point = currentPoint(data, name)
      return <Link key={name} to={`/holdings?account=${encodeURIComponent(name)}`} className="vault-account-row group">
        <div className="vault-account-primary flex min-w-0 items-center gap-3"><span className="vault-account-icon">{name === '台股' ? 'TW' : external ? 'F' : 'US'}</span><span className="min-w-0 break-words"><span className="block text-sm font-medium text-slate-100">{name}</span><span className="mt-1 block text-xs text-slate-500">{external ? '代管資產 · 不列入我的總資產' : `投資淨投入 ${show(row.invested_twd)}`}</span></span></div>
        <div className="vault-account-value flex min-w-0 items-center gap-3"><div className="min-w-0 break-words text-right"><div className="font-medium tabular-nums">{show(point?.total_assets)}</div><div className={`mt-1 text-xs tabular-nums ${pnlClass(point?.roi)}`}>{percent(point?.roi)}</div></div><ArrowUpRight size={16} className="shrink-0 text-slate-600 transition group-hover:text-teal-300" /></div>
      </Link>
    })}</div>
  }
  function renderWidget(widget) {
    switch (widget.type) {
      case 'overview': return <div className="vault-overview">
        <div className="vault-hero"><div className="flex items-center gap-2 text-sm text-slate-400"><Wallet size={16} />我的總資產<span className="vault-badge">TWD</span></div>
          <div className="vault-hero-value mt-5 break-words text-4xl font-semibold tracking-tight text-white sm:text-5xl lg:text-6xl">{show(current?.total_assets)}</div>
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-400"><span>投資報酬 <span className={pnlClass(current?.roi)}>{percent(current?.roi)}</span></span><span>USD / TWD {Number(data.usd_rate || 0).toFixed(2)}</span><span>不含代管資產</span></div>
        </div>
        {preferences.cards.length ? <div className="vault-metric-grid">{preferences.cards.map(key => <div key={key} className="vault-metric"><div className="text-xs text-slate-500">{METRICS[key].label}</div><div className={`mt-2 break-words text-xl font-semibold tabular-nums ${['pnl', 'roi'].includes(key) ? pnlClass(current?.[key]) : 'text-slate-100'}`}>{METRICS[key].percent ? percent(current?.[key]) : show(current?.[key])}</div></div>)}</div> : null}
      </div>
      case 'trend': return <TrendChart widget={widget} summary={data} onChange={patch => patchWidget(widget.id, patch)} />
      case 'allocation': return <div className="vault-widget-body">{current && allocations.every(a => a.value >= 0) ? <AssetPieChart data={allocations} title="我的資產組成" compact /> : <p className="py-8 text-sm leading-6 text-slate-400">目前有負餘額或估值不完整，圓餅比例暫不顯示。可在現金頁查看應收款與負債。</p>}</div>
      case 'accounts': return accountRows(own)
      case 'external': return accountRows(['爸媽美股'], true)
      case 'investments': return <div className="divide-y divide-line">{investments.length ? investments.map(row => {
        const total = Number(row.value || 0) + Number(row.cash_amount || 0), pnl = total - Number(row.cost || 0)
        return <div key={row.id} className="vault-account-row"><div className="vault-account-primary min-w-0 break-words"><div className="text-sm font-medium">{row.name}</div><div className="mt-1 text-xs text-slate-500">{row.asset_type || '其他'} · {row.currency || 'TWD'}</div></div><div className="vault-account-value min-w-0 break-words text-right"><div className="text-sm tabular-nums">{hideAmounts ? '••••' : money(total, row.currency || 'TWD')}</div><div className={`mt-1 text-xs ${pnlClass(pnl)}`}>{percent(row.cost > 0 ? pnl / row.cost : null)}</div></div></div>
      }) : <p className="vault-widget-body py-8 text-sm text-slate-500">尚未新增其他投資。</p>}<Link className="vault-text-link" to="/holdings">管理投資 <ArrowUpRight size={14} /></Link></div>
      case 'pnl': return <div className="vault-widget-body vault-pnl-grid">{[['已實現損益', current?.realized_pnl], ['未實現損益', current?.unrealized_pnl]].map(([label, value]) => <div key={label} className="min-w-0"><div className="text-xs text-slate-500">{label}</div><div className={`mt-3 break-words text-2xl font-semibold tabular-nums ${pnlClass(value)}`}>{show(value)}</div></div>)}<p className="col-span-full text-xs leading-5 text-slate-500">投資帳務的已實現與未實現損益；不把新增收入或借款視為投資獲利。</p></div>
      case 'cashRatio': return <div className="vault-widget-body"><CashRatioSection accounts={accounts} hideAmounts={hideAmounts} /></div>
      case 'quotes': return <div className="vault-widget-body"><PriceStatus status={data.price_status} /></div>
      default: return null
    }
  }
  return <div className="vault-dashboard">
    <header className="vault-dashboard-header"><div><p className="vault-eyebrow">資產・投資・生活</p><h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">我的資產全景</h1><p className="mt-2 text-xs text-slate-500">{updated ? `${freshnessLabel(updated)} · ${formatStamp(updated)}` : '從每一筆紀錄，看見長期變化'}</p></div>
      <div className="vault-dashboard-actions flex flex-wrap gap-2"><button type="button" className={`vault-button ${editing ? 'vault-button-primary' : ''}`} onClick={() => setEditing(!editing)} aria-expanded={editing}><Settings2 size={16} /><span>{editing ? '完成編輯' : '自訂首頁'}</span></button><button type="button" className="vault-button" aria-label="更新資產與股價" disabled={refreshing || query.isFetching} onClick={refreshNow}><RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /><span className="hidden sm:inline">{refreshing ? '更新中' : '更新'}</span></button></div>
    </header>
    {refreshError ? <ErrorBlock error={refreshError} onRetry={refreshNow} /> : null}
    {query.error && data ? <ErrorBlock error={query.error} onRetry={query.refetch} /> : null}
    <ValuationNotice data={data} />
    {editing ? <section className="vault-customizer" data-page-keys="off" data-swipe-nav="off">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 font-medium"><LayoutGrid size={17} />打造你的首頁</h2><p className="mt-1 text-xs leading-5 text-slate-400">區塊可調整順序、寬度及顯示狀態。設定自動保存在這個瀏覽器。</p></div><button className="vault-button" type="button" onClick={() => { if (window.confirm('恢復預設首頁配置與外觀？')) setPreferences({}) }}><RotateCcw size={14} />恢復預設</button></div>
      <div className="mt-5 grid gap-4 sm:grid-cols-3"><label className="grid gap-2 text-xs text-slate-400">外觀<select className="vault-select" value={preferences.theme} onChange={e => setPreferences(p => ({ ...p, theme: e.target.value }))}><option value="navy">午夜深藍</option><option value="graphite">霧黑石墨</option></select></label><label className="grid gap-2 text-xs text-slate-400">主題色<select className="vault-select" value={preferences.accent} onChange={e => setPreferences(p => ({ ...p, accent: e.target.value }))}><option value="teal">青綠</option><option value="blue">晴空藍</option><option value="violet">紫羅蘭</option></select></label><label className="flex items-center gap-3 self-end text-sm"><input type="checkbox" checked={preferences.compact} onChange={e => setPreferences(p => ({ ...p, compact: e.target.checked }))} />精簡間距</label></div>
      <fieldset className="mt-5"><legend className="text-xs text-slate-400">摘要卡片</legend><div className="mt-3 flex flex-wrap gap-3">{Object.entries(METRICS).map(([key, metric]) => <label key={key} className="vault-check"><input type="checkbox" checked={preferences.cards.includes(key)} onChange={e => setPreferences(p => ({ ...p, cards: e.target.checked ? [...p.cards, key] : p.cards.filter(k => k !== key) }))} />{metric.label}</label>)}</div></fieldset>
      <div className="mt-5 flex flex-wrap gap-2"><select className="vault-select flex-1 sm:flex-none" aria-label="新增區塊類型" value={newType} onChange={e => setNewType(e.target.value)}>{Object.entries(SECTIONS).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select><button type="button" className="vault-button vault-button-primary" disabled={preferences.widgets.length >= 24} onClick={addWidget}><Plus size={16} />新增區塊</button><span className="self-center text-xs text-slate-500">最多 24 個；可放多張不同指標的趨勢圖。</span></div>
    </section> : null}
    {!preferences.widgets.some(w => !w.hidden) && !editing ? <div className="vault-empty"><LayoutGrid size={30} /><h2>留一點空間，給你最在意的數字</h2><p>點「自訂首頁」加入想看的區塊。</p><button type="button" className="vault-button vault-button-primary" onClick={() => setEditing(true)}>開始配置</button></div> : null}
    <div className="vault-widget-grid">{preferences.widgets.map((widget, index) => {
      if (widget.hidden && !editing) return null
      return <section key={widget.id} className={`vault-widget ${widget.type === 'overview' ? 'vault-widget-overview' : ''} ${widget.width === 'half' ? 'vault-widget-half' : ''} ${widget.hidden ? 'vault-widget-hidden' : ''}`} aria-label={SECTIONS[widget.type]}>
        {(widget.type !== 'overview' && widget.type !== 'trend') || editing ? <div className="vault-widget-heading"><h2 className="min-w-0 text-sm font-medium">{SECTIONS[widget.type]}</h2>{editing ? <div className="vault-widget-actions"><button type="button" aria-label={`${SECTIONS[widget.type]}往上移`} disabled={index === 0} onClick={() => setPreferences(p => ({ ...p, widgets: moveWidget(p.widgets, widget.id, -1) }))}><ArrowUp size={14} /></button><button type="button" aria-label={`${SECTIONS[widget.type]}往下移`} disabled={index === preferences.widgets.length - 1} onClick={() => setPreferences(p => ({ ...p, widgets: moveWidget(p.widgets, widget.id, 1) }))}><ArrowDown size={14} /></button><select aria-label={`${SECTIONS[widget.type]}寬度`} value={widget.width} onChange={e => patchWidget(widget.id, { width: e.target.value })}><option value="full">整列</option><option value="half">半列</option></select><button type="button" aria-label={`${widget.hidden ? '顯示' : '隱藏'}${SECTIONS[widget.type]}`} onClick={() => patchWidget(widget.id, { hidden: !widget.hidden })}>{widget.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button><button type="button" aria-label={`移除${SECTIONS[widget.type]}`} onClick={() => setPreferences(p => ({ ...p, widgets: p.widgets.filter(w => w.id !== widget.id) }))}><Trash2 size={14} /></button></div> : null}</div> : null}
        {widget.hidden ? <p className="vault-widget-body text-xs text-slate-500">已隱藏，完成編輯後不會出現。</p> : <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-panel/40" />}>{renderWidget(widget)}</Suspense>}
      </section>
    })}</div>
    <footer className="flex flex-wrap items-center justify-between gap-2 pb-3 text-[11px] text-slate-600"><span className="flex items-center gap-1.5"><Check size={12} />配置自動儲存 · 僅此瀏覽器</span><span>金額以台幣顯示 · 歷史日期採台北時間</span></footer>
  </div>
}
