import { useEffect, useState } from 'react'
import { useRememberedQueryObject } from '../hooks/useRememberedQueryObject'
import ValuationNotice from '../components/ValuationNotice'

import AllocationBar from '../components/dashboard/AllocationBar'
import HoldingsTable from '../components/HoldingsTable'
import ManualValueEditor from '../components/ManualValueEditor'
import PriceStatus from '../components/PriceStatus'
import { ErrorBlock, LoadingBlock } from '../components/StateBlock'
import { ACCOUNT_TABS } from '../constants'
import { maskAmount, usePrivacy } from '../context/PrivacyContext'
import { useInvalidateMoney, useManualQuery, usePortfolioQuery, useRefreshAll } from '../hooks/queries'
import { money, percent, pnlClass } from '../utils/format'

function MiniMetric({ label, value, accent, onClick, dense = false, emphasis = false }) {
  const Component = onClick ? 'button' : 'div'
  return (
    <Component
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`min-w-0 rounded-md border border-line bg-surface text-left transition ${
        emphasis ? 'p-3.5 sm:p-4' : dense ? 'p-3' : 'p-3'
      } ${
        onClick ? 'active:scale-[0.99] hover:border-sky-500/60' : ''
      }`}
    >
      <div className={emphasis ? 'text-xs text-slate-400 sm:text-sm' : dense ? 'text-xs text-slate-400' : 'text-xs text-slate-400'}>{label}</div>
      <div className={`mt-1 break-words font-semibold tabular-nums [overflow-wrap:anywhere] ${emphasis ? 'text-lg sm:text-2xl' : dense ? 'text-base sm:text-lg' : 'text-base sm:text-lg'} ${accent || 'text-white'}`}>{value}</div>
    </Component>
  )
}

function StockCashBar({ stocks, cash, total, currency, hideAmounts }) {
  const stockRatio = total > 0 ? stocks / total : 0
  const cashRatio = total > 0 ? cash / total : 0

  return (
    <div className="summary-single-enter rounded-md border border-line bg-surface p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="font-medium text-slate-300">股票 / 現金</span>
        <span className="text-slate-500 tabular-nums">
          股票 <span className="text-slate-200">{percent(stockRatio)}</span>
          {' / '}
          現金 <span className="text-slate-200">{percent(cashRatio)}</span>
        </span>
      </div>
      <AllocationBar stockRatio={stockRatio} cashRatio={cashRatio} />
      <div className="mt-2 grid gap-3 text-xs sm:grid-cols-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-sm bg-sky-400" />
          <span className="truncate text-slate-400">市值</span>
          <span className="ml-auto truncate text-slate-200 tabular-nums">{hideAmounts ? maskAmount(money(stocks, currency)) : money(stocks, currency)}</span>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-sm bg-amber-400" />
          <span className="truncate text-slate-400">現金</span>
          <span className="ml-auto truncate text-slate-200 tabular-nums">{hideAmounts ? maskAmount(money(cash, currency)) : money(cash, currency)}</span>
        </div>
      </div>
    </div>
  )
}

export default function Holdings() {
  const { hideAmounts } = usePrivacy()
  const [search, setSearch] = useRememberedQueryObject('holdings-search', { account: ACCOUNT_TABS[0] })
  const selectedTab = search.account
  const setTab = account => setSearch({ account })
  const tab = ACCOUNT_TABS.includes(selectedTab) ? selectedTab : ACCOUNT_TABS[0]
  const [metricsExpanded, setMetricsExpanded] = useState(false)
  const isManual = tab === ACCOUNT_TABS[3]
  const portfolioAccount = isManual ? ACCOUNT_TABS[0] : tab
  const portfolioQuery = usePortfolioQuery(portfolioAccount, !isManual)
  const manualQuery = useManualQuery(isManual)

  // 統一成舊有的 { data, error, loading, reload } 形狀，下面的畫面程式碼不用改
  const portfolio = { data: portfolioQuery.data, error: portfolioQuery.error, loading: portfolioQuery.isLoading, reload: portfolioQuery.refetch }
  const manual = { data: manualQuery.data, error: manualQuery.error, loading: manualQuery.isLoading, reload: manualQuery.refetch }
  const { refreshing: portfolioRefreshInBackground, refreshNow, error: refreshError } = useRefreshAll()
  const invalidateMoney = useInvalidateMoney()

  const active = isManual ? manual : portfolio
  const currency = tab === ACCOUNT_TABS[1] || tab === ACCOUNT_TABS[2] ? 'USD' : 'TWD'
  const dashboard = portfolio.data?.dashboard || {}
  const accountInvested = Number(dashboard.invested ?? dashboard.cost ?? 0)
  const complete = dashboard.valuation_complete !== false
  const totalPnl = complete ? Number(dashboard.unrealized_pnl || 0) + Number(dashboard.realized_pnl || 0) : null
  const inferredCash = Number(dashboard.inferred_cash ?? accountInvested - Number(dashboard.cost || 0) + Number(dashboard.realized_pnl || 0))
  const accountTotalValue = complete ? Number(dashboard.account_total ?? Number(dashboard.market_value || 0) + inferredCash) : null
  const pnlRatio = complete && accountInvested > 0 ? totalPnl / accountInvested : null
  const unrealizedRatio = complete && accountInvested > 0 ? Number(dashboard.unrealized_pnl || 0) / accountInvested : null
  const realizedRatio = accountInvested > 0 ? Number(dashboard.realized_pnl || 0) / accountInvested : null
  const stockValue = Math.max(Number(dashboard.market_value || 0), 0)
  const cashValue = Math.max(inferredCash, 0)
  const allocationTotal = stockValue + cashValue

  // 切換 tab 時收合指標卡片（資料由 TanStack Query 依 queryKey 自動切換）
  useEffect(() => {
    setMetricsExpanded(false)
  }, [tab])

  const metricCards = [
    {
      key: 'total-pnl',
      label: '總損益',
      value: `${hideAmounts ? maskAmount(money(totalPnl, currency)) : money(totalPnl, currency)} (${percent(pnlRatio)})`,
      accent: pnlClass(totalPnl),
      primary: true,
    },
    {
      key: 'account-total',
      label: '現金+市值',
      value: hideAmounts ? maskAmount(money(accountTotalValue, currency)) : money(accountTotalValue, currency),
      primary: true,
    },
    {
      key: 'unrealized',
      label: '未實現損益',
      value: `${hideAmounts ? maskAmount(money(dashboard.unrealized_pnl, currency)) : money(dashboard.unrealized_pnl, currency)} (${percent(unrealizedRatio)})`,
      accent: pnlClass(dashboard.unrealized_pnl),
    },
    {
      key: 'market-value',
      label: '市值',
      value: hideAmounts ? maskAmount(money(dashboard.market_value, currency)) : money(dashboard.market_value, currency),
    },
    {
      key: 'realized',
      label: '已實現損益',
      value: `${hideAmounts ? maskAmount(money(dashboard.realized_pnl, currency)) : money(dashboard.realized_pnl, currency)} (${percent(realizedRatio)})`,
      accent: pnlClass(dashboard.realized_pnl),
    },
    {
      key: 'cash',
      label: '現金',
      value: hideAmounts ? maskAmount(money(inferredCash, currency)) : money(inferredCash, currency),
    },
  ]
  const primaryMetricCards = metricCards.slice(0, 2)
  const detailMetricCards = metricsExpanded ? metricCards.slice(2) : []
  const toggleMetrics = () => {
    setMetricsExpanded((expanded) => !expanded)
  }

  return (
    <div className="grid min-w-0 gap-5">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">持倉明細</h1>
          {!isManual ? (
            <button
              type="button"
              onClick={refreshNow}
              disabled={portfolio.loading || portfolioRefreshInBackground}
              className={`rounded-md border border-sky-500 bg-sky-500/15 px-3 py-2 text-sm font-medium text-sky-100 disabled:opacity-60 sm:px-4 ${portfolio.loading || portfolioRefreshInBackground ? 'submit-pulse' : 'hover:bg-sky-500/20'}`}
            >
              {portfolioRefreshInBackground ? '更新中…' : '刷新股價'}
            </button>
          ) : null}
        </div>
      </header>

      <div className="scrollbar-hide flex gap-2 overflow-x-auto pb-1">
        {ACCOUNT_TABS.map((item) => (
          <button
            key={item}
            aria-pressed={tab === item}
            onClick={() => setTab(item)}
            className={`shrink-0 rounded-md border px-3 py-2 text-sm transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out hover:border-sky-400/60 hover:bg-sky-500/10 hover:text-white hover:shadow-[0_8px_20px_rgba(14,165,233,0.10)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400/70 active:scale-[0.98] sm:px-4 ${
              tab === item ? 'border-sky-400 bg-sky-500/15 text-white shadow-sm shadow-sky-950/40' : 'border-line bg-surface text-slate-300'
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      {refreshError ? <ErrorBlock error={refreshError} onRetry={refreshNow} /> : null}
      <ValuationNotice data={dashboard} />
      {dashboard.cash_warning ? <p role="alert" className="text-amber-200">{dashboard.cash_warning}</p> : null}
      <p className="text-xs text-slate-400">損益含買賣費用，不含股利；報酬比例以淨入金為分母，入出金會改變比例，並非年化報酬。點指標可展開細項。</p>
      {active.loading && !active.data ? <LoadingBlock label="正在讀取持倉資料" /> : null}
      {active.error ? <div className="grid gap-2">{active.data ? <p className="text-sm text-amber-200">更新暫時失敗，以下保留上次成功讀取的資料。</p> : null}<ErrorBlock error={active.error} onRetry={active.reload} /></div> : null}

      {active.data && isManual ? (
        <ManualValueEditor investments={manual.data?.investments || []} onSaved={() => invalidateMoney('manual')} />
      ) : null}

      {active.data && !isManual ? (
        <>
          <section className="grid gap-3">
            <div className="summary-single-enter grid grid-cols-2 gap-3">
              {primaryMetricCards.map((card) => (
                <MiniMetric
                  key={card.key}
                  label={card.label}
                  value={card.value}
                  accent={card.accent}
                  emphasis
                  onClick={toggleMetrics}
                />
              ))}
            </div>
            {complete && inferredCash >= 0 ? <StockCashBar stocks={stockValue} cash={cashValue} total={allocationTotal} currency={currency} hideAmounts={hideAmounts} /> : null}
            {detailMetricCards.length ? (
              <div className="summary-grid-enter grid grid-cols-2 gap-3">
                {detailMetricCards.map((card) => (
                  <MiniMetric
                    key={card.key}
                    label={card.label}
                    value={card.value}
                    accent={card.accent}
                    dense={!metricsExpanded}
                    onClick={toggleMetrics}
                  />
                ))}
              </div>
            ) : null}
          </section>

          <HoldingsTable holdings={portfolio.data.holdings || []} account={tab} currency={currency} />

          {tab === ACCOUNT_TABS[0] ? (
            <div className="rounded-md border border-line bg-surface p-3 text-xs text-slate-500">
              手續費+稅
              <span className="ml-2 text-slate-300">
                {hideAmounts ? maskAmount(money((dashboard.total_fee || 0) + (dashboard.total_tax || 0))) : money((dashboard.total_fee || 0) + (dashboard.total_tax || 0))}
              </span>
            </div>
          ) : null}

          <PriceStatus status={portfolio.data.price_status} />
        </>
      ) : null}
    </div>
  )
}
