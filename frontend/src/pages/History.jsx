import { useMemo, useState, useEffect } from 'react'
import { useRememberedQueryObject } from '../hooks/useRememberedQueryObject'
import { usePersistentState } from '../hooks/usePersistentState'
import { Edit3, Trash2 } from 'lucide-react'

import TradeEditForm from '../components/history/TradeEditForm'
import TradeSideBadge from '../components/history/TradeSideBadge'
import { ErrorBlock, LoadingBlock } from '../components/StateBlock'
import { ACCOUNTS } from '../constants'
import { usePrivacy } from '../context/PrivacyContext'
import { useSummaryQuery, useTradeMutations, useTradesQuery } from '../hooks/queries'
import {
  HISTORY_ACCOUNT_OPTIONS,
  MASKED_VALUE,
  compareTradesNewestFirst,
  rangeFilters,
  tradeAccountRatio,
  tradeAmount,
  tradeFormFromTrade,
  tradePayloadFromForm,
  tradeQty,
} from '../utils/trades'
import { money, number, percent } from '../utils/format'

export default function History() {
  const { hideAmounts } = usePrivacy()
  const [search, setSearch] = useRememberedQueryObject('history-search', { account: ACCOUNTS[0], ticker: '', ...rangeFilters('7d') })
  const account = HISTORY_ACCOUNT_OPTIONS.some(item => item.value === search.account) ? search.account : ACCOUNTS[0]
  const filters = useMemo(() => ({ ticker: search.ticker, start_date: search.start_date, end_date: search.end_date }), [search.ticker, search.start_date, search.end_date])
  const setAccount = value => setSearch(current => ({ ...current, account: value }))
  const setFilters = value => setSearch(current => ({ ...current, ...(typeof value === 'function' ? value(filters) : value) }))
  const [debouncedFilters, setDebouncedFilters] = useState(filters)
  useEffect(() => { const timer = setTimeout(() => setDebouncedFilters(filters), 300); return () => clearTimeout(timer) }, [filters])
  const [editingId, setEditingId] = usePersistentState('history-edit-id', '')
  const [editForm, setEditForm] = usePersistentState('history-edit', null)
  const [savingId, setSavingId] = useState('')
  const [actionError, setActionError] = useState('')
  const { data, error, isLoading: loading, fetchNextPage, hasNextPage, isFetchingNextPage } = useTradesQuery(account, debouncedFilters)
  const summaryQuery = useSummaryQuery()
  const { update: updateTrade, remove: removeTrade } = useTradeMutations()
  const accountSummaries = summaryQuery.data?.accounts || {}
  const trades = useMemo(() => [...(data?.trades || [])].sort(compareTradesNewestFirst), [data?.trades])

  async function remove(id) {
    if (!window.confirm('確定刪除這筆交易？')) return
    setActionError('')
    try {
      await removeTrade.mutateAsync(id)
      if (editingId === id) {
        setEditingId('')
        setEditForm(null)
      }
    } catch (err) {
      setActionError(err.message || '刪除失敗')
    }
  }

  function startEdit(trade) {
    setActionError('')
    setEditingId(trade.id)
    setEditForm(tradeFormFromTrade(trade, account))
  }

  function cancelEdit() {
    setEditingId('')
    setEditForm(null)
  }

  function updateEdit(key, value) {
    setEditForm((current) => ({ ...current, [key]: value }))
  }

  async function saveEdit(event) {
    event.preventDefault()
    if (!editingId || !editForm) return
    const qty = Number(editForm.qty)
    const price = Number(editForm.price)
    if (!editForm.account || !editForm.ticker.trim() || !editForm.date || qty <= 0 || price <= 0) {
      setActionError('請確認帳戶、代號、日期、股數與價格都有填寫。')
      return
    }

    setSavingId(editingId)
    setActionError('')
    try {
      await updateTrade.mutateAsync({ id: editingId, data: tradePayloadFromForm(editForm) })
      setEditingId('')
      setEditForm(null)
    } catch (err) {
      setActionError(err.message || '儲存失敗')
    } finally {
      setSavingId('')
    }
  }

  function setRange(type) {
    setFilters((current) => ({ ...current, ...rangeFilters(type) }))
  }

  return (
    <div className="grid min-w-0 gap-5">
      <header>
        <h1 className="text-2xl font-semibold">交易紀錄</h1>
      </header>

      <section className="grid min-w-0 grid-cols-2 gap-3 rounded-md border border-line bg-surface p-4 lg:grid-cols-4">
        <label className="grid min-w-0 gap-2 text-sm">
          帳戶
          <select
            className="min-w-0 w-full rounded-md border border-line bg-[#0b1020] px-3 py-2"
            value={account}
            onChange={(e) => {
              cancelEdit()
              setAccount(e.target.value)
            }}
          >
            {HISTORY_ACCOUNT_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-2 text-sm">
          代號
          <input autoCapitalize="characters" autoCorrect="off" spellCheck={false} className="rounded-md border border-line bg-[#0b1020] px-3 py-2" value={filters.ticker} onChange={(e) => setFilters((current) => ({ ...current, ticker: e.target.value.toUpperCase() }))} />
        </label>
        <label className="grid min-w-0 gap-2 text-sm">
          起日
          <input className="rounded-md border border-line bg-[#0b1020] px-3 py-2" type="date" value={filters.start_date} onChange={(e) => setFilters((current) => ({ ...current, start_date: e.target.value }))} />
        </label>
        <label className="grid min-w-0 gap-2 text-sm">
          迄日
          <input className="rounded-md border border-line bg-[#0b1020] px-3 py-2" type="date" value={filters.end_date} onChange={(e) => setFilters((current) => ({ ...current, end_date: e.target.value }))} />
        </label>
        <div className="col-span-2 flex flex-wrap gap-2 lg:col-span-4">
          {[
            ['1d', '1日'],
            ['7d', '7日'],
            ['1m', '一個月'],
            ['3m', '三個月'],
            ['1y', '一年'],
            ['ytd', '年內交易'],
            ['all', '全部日期'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              className="rounded-md border border-line bg-panel px-3 py-1.5 text-xs text-slate-300 hover:border-sky-500 hover:text-white"
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400"><span>已載入 {trades.length} 筆交易</span><button type="button" onClick={() => setFilters({ ticker: '', ...rangeFilters('all') })} className="rounded border border-line px-3">清除篩選</button></div>
      {!loading && !error && !trades.length ? <p role="status" className="rounded border border-line p-5 text-slate-300">沒有符合目前帳戶與日期條件的交易。可選全部日期或清除篩選。</p> : null}
      {loading ? <LoadingBlock label="正在讀取交易紀錄" /> : null}
      {error ? <ErrorBlock error={error} /> : null}
      {actionError ? <div className="rounded-md border border-rose-900/60 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">{actionError}</div> : null}

      {!loading && !error ? (
        <div className="min-w-0 overflow-hidden rounded-md border border-line bg-surface">
          <div className="divide-y divide-line xl:hidden">
            {trades.map((trade) => {
              const isBuy = Number(trade.buy_qty || 0) > 0
              const qty = tradeQty(trade)
              const amount = tradeAmount(trade)
              const currency = trade.account === ACCOUNTS[0] ? 'TWD' : 'USD'
              const ratio = tradeAccountRatio(trade, accountSummaries, account)
              const isEditing = editingId === trade.id
              return (
                <div key={trade.id} className="px-3 py-3">
                  <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 break-words">
                      <div className="font-medium text-white">{trade.ticker}</div>
                      {trade.company_name ? <div className="text-xs text-slate-400">{trade.company_name}</div> : null}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span>{trade.date || '--'}</span>
                        {trade.account ? <span>{trade.account}</span> : null}
                        <TradeSideBadge isBuy={isBuy} />
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-slate-300 hover:border-sky-500 hover:bg-panel hover:text-sky-200"
                        onClick={() => startEdit(trade)}
                        disabled={Boolean(savingId)}
                        title="修改"
                      >
                        <Edit3 size={14} />
                        修改
                      </button>
                      <button
                        type="button"
                        className="rounded-md border border-line p-1.5 text-slate-400 hover:border-rose-500 hover:bg-panel hover:text-rose-300"
                        onClick={() => remove(trade.id)}
                        disabled={Boolean(savingId)}
                        title="刪除"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                  {isEditing && editForm ? (
                    <TradeEditForm
                      form={editForm}
                      onChange={updateEdit}
                      onSubmit={saveEdit}
                      onCancel={cancelEdit}
                      saving={savingId === trade.id}
                      hideAmounts={hideAmounts}
                    />
                  ) : (
                    <>
                      <div className="history-card-metrics grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                        <div>
                          <div className="text-slate-400">數量</div>
                          <div className="text-slate-100">{hideAmounts ? MASKED_VALUE : number(qty, 4)}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">價格</div>
                          <div className="text-slate-100">{hideAmounts ? MASKED_VALUE : number(trade.price, 2)}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">總金額</div>
                          <div className="break-words text-slate-100">{hideAmounts ? MASKED_VALUE : money(amount, currency)}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">佔帳戶</div>
                          <div className="text-slate-100">{percent(ratio)}</div>
                        </div>
                      </div>
                      {trade.note ? <div className="mt-2 break-words text-xs text-slate-500">{trade.note}</div> : null}
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <div className="hidden max-h-[calc(100vh-220px)] min-w-0 overflow-auto xl:block" tabIndex={0} role="region" aria-label="交易紀錄表格，可橫向捲動">
            <table className="w-full min-w-[1040px] text-left text-sm">
              <thead className="border-b border-line bg-panel text-slate-300">
                <tr>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3">日期</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3">帳戶</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3">代號</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3">買賣</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3 text-right">股數</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3 text-right">價格</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3 text-right">總金額</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3 text-right">佔帳戶</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3">備註</th>
                  <th className="sticky top-0 z-20 bg-panel px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {trades.map((trade) => {
                  const isBuy = Number(trade.buy_qty || 0) > 0
                  const qty = tradeQty(trade)
                  const amount = tradeAmount(trade)
                  const currency = trade.account === ACCOUNTS[0] ? 'TWD' : 'USD'
                  const ratio = tradeAccountRatio(trade, accountSummaries, account)
                  const isEditing = editingId === trade.id
                  if (isEditing && editForm) {
                    return (
                      <tr key={trade.id} className="border-b border-line/70 last:border-0">
                        <td colSpan={10} className="px-4 py-3">
                          <TradeEditForm
                            form={editForm}
                            onChange={updateEdit}
                            onSubmit={saveEdit}
                            onCancel={cancelEdit}
                            saving={savingId === trade.id}
                            hideAmounts={hideAmounts}
                          />
                        </td>
                      </tr>
                    )
                  }
                  return (
                    <tr key={trade.id} className="border-b border-line/70 last:border-0">
                      <td className="px-4 py-3">{trade.date || '--'}</td>
                      <td className="px-4 py-3 text-slate-300">{trade.account || '--'}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{trade.ticker}</div>
                        {trade.company_name ? <div className="text-xs text-slate-400">{trade.company_name}</div> : null}
                      </td>
                      <td className="px-4 py-3">
                        <TradeSideBadge isBuy={isBuy} />
                      </td>
                      <td className="px-4 py-3 text-right">{hideAmounts ? MASKED_VALUE : number(qty, 4)}</td>
                      <td className="px-4 py-3 text-right">{hideAmounts ? MASKED_VALUE : number(trade.price, 2)}</td>
                      <td className="px-4 py-3 text-right">{hideAmounts ? MASKED_VALUE : money(amount, currency)}</td>
                      <td className="px-4 py-3 text-right">{percent(ratio)}</td>
                      <td className="max-w-64 break-words px-4 py-3 text-slate-400 [overflow-wrap:anywhere]">{trade.note}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-slate-300 hover:border-sky-500 hover:bg-panel hover:text-sky-200"
                            onClick={() => startEdit(trade)}
                            disabled={Boolean(savingId)}
                            title="修改"
                          >
                            <Edit3 size={14} />
                            修改
                          </button>
                          <button
                            type="button"
                            className="rounded-md border border-line p-1.5 text-slate-400 hover:border-rose-500 hover:bg-panel hover:text-rose-300"
                            onClick={() => remove(trade.id)}
                            disabled={Boolean(savingId)}
                            title="刪除"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {hasNextPage ? <button type="button" disabled={isFetchingNextPage} onClick={() => fetchNextPage()} className="rounded border border-sky-500 p-3 text-sky-100">{isFetchingNextPage ? '載入中…' : '載入更多交易'}</button> : null}
    </div>
  )
}
