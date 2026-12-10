import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import { usePrivacy } from '../../context/PrivacyContext'
import { useInvalidateMoney } from '../../hooks/queries'
import { DRAFT_PREFIX, usePersistentState } from '../../hooks/usePersistentState'
import { useAllSaves } from '../../hooks/useSaveQueue'
import { CASH_ENTRY_TYPES, customCashRows, createCashEntryPayload, cashAdjustmentPayload } from '../../utils/cashEntries'
import MobileNumericInput from './MobileNumericInput'

const initialCreate = () => ({ name: '', category: '負債', currency: 'TWD', amount: '', operation_id: crypto.randomUUID() })
const inputClass = 'w-full rounded border border-line bg-panel p-2 text-sm text-white disabled:opacity-50'

export default function CashEntryPanel({ rows, hasCorrections }) {
  const { hideAmounts } = usePrivacy()
  const invalidate = useInvalidateMoney()
  const client = useQueryClient()
  const jobs = useAllSaves()
  const [draft, setDraft] = usePersistentState('custom-cash-create', initialCreate)
  const [adjustment, setAdjustment] = usePersistentState('custom-cash-adjustment', null)
  const [createOpen, setCreateOpen] = useState(Boolean(draft.uncertain || draft.pendingPayload))
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const entries = customCashRows(rows)
  const blocked = hasCorrections ? '請先儲存或取消上方餘額校正，再調整欠款。'
    : jobs.length ? '請先等候其他帳務儲存完成，或處理尚未確認的操作。' : ''
  // Older drafts may already have a payload without the explicit uncertain
  // marker. A request sent before a remount must always be confirmed first.
  const createUnconfirmed = Boolean(draft.uncertain || draft.pendingPayload)
  const adjustmentUnconfirmed = Boolean(adjustment?.uncertain || adjustment?.pendingPayload)
  const createLocked = busy || createUnconfirmed
  const adjustmentLocked = busy || adjustmentUnconfirmed
  const show = (value, currency) => hideAmounts ? '••••' : new Intl.NumberFormat('zh-TW', {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(Number(value))

  function rememberPending(key, value, setter) {
    // Persist before dispatching the request, including when the user reloads
    // before React has had a chance to run its usual persistence effect.
    try { localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(value)) } catch { /* memory-only */ }
    setter(value)
  }

  function updateCreate(key, value) {
    setError('')
    setMessage('')
    setDraft(current => ({ ...current, [key]: value, pendingPayload: undefined,
      uncertain: false, operation_id: crypto.randomUUID() }))
  }

  function updateAdjustment(key, value) {
    setError('')
    setMessage('')
    setAdjustment(current => ({ ...current, [key]: value, pendingPayload: undefined,
      uncertain: false, operation_id: crypto.randomUUID() }))
  }

  async function refreshBalances() {
    // A committed write remains successful even if a later refresh fails.
    await Promise.allSettled([
      invalidate('cash'),
      client.invalidateQueries({ queryKey: ['balance-adjustments'] }),
    ])
  }

  async function createEntry(event) {
    event.preventDefault()
    if (busyRef.current || jobs.length || adjustment) return
    setError('')
    let payload
    try { payload = draft.pendingPayload || createCashEntryPayload(draft, rows) }
    catch (problem) { setError(problem.message); return }
    busyRef.current = true
    setBusy(true)
    rememberPending('custom-cash-create', { ...draft, pendingPayload: payload, uncertain: true }, setDraft)
    try {
      await api.createCash(payload)
      setDraft(initialCreate())
      setCreateOpen(false)
      setMessage('項目已新增，已計入現金淨額。')
      await refreshBalances()
    } catch (problem) {
      const uncertain = !problem.status || problem.status >= 500
      setDraft(current => ({ ...current, uncertain, ...(uncertain ? {} : { pendingPayload: undefined }) }))
      setError(problem.message || '新增失敗，請重試。')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  function beginAdjustment(row, mode) {
    if (busy || blocked || adjustment || createUnconfirmed) return
    setError('')
    setMessage('')
    setCreateOpen(false)
    setAdjustment({ row: { ...row }, mode, amount: '', reason: mode === 'settle' ? '結清欠款餘額' : '',
      operation_id: crypto.randomUUID() })
  }

  async function saveAdjustment(event) {
    event.preventDefault()
    if (busyRef.current || blocked || !adjustment) return
    setError('')
    let payload
    try { payload = adjustment.pendingPayload || cashAdjustmentPayload(adjustment.row, adjustment) }
    catch (problem) { setError(problem.message); return }
    busyRef.current = true
    setBusy(true)
    rememberPending('custom-cash-adjustment', { ...adjustment, pendingPayload: payload, uncertain: true }, setAdjustment)
    try {
      await api.adjustCash(adjustment.row.id, payload)
      setAdjustment(null)
      setMessage('餘額已更新，調整紀錄已保留。')
      await refreshBalances()
    } catch (problem) {
      const uncertain = !problem.status || problem.status >= 500
      setAdjustment(current => ({ ...current, uncertain, ...(uncertain ? {} : { pendingPayload: undefined }) }))
      setError(problem.message || '調整失敗，請重試。')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function reloadAdjustment() {
    if (busyRef.current || adjustmentUnconfirmed) return
    busyRef.current = true
    setBusy(true)
    try {
      const latest = await api.getManual()
      const row = latest.cash.find(item => item.id === adjustment.row.id)
      if (!row) throw new Error('項目已不存在，請取消這次調整並重新整理。')
      setAdjustment(current => ({ ...current, row, pendingPayload: undefined,
        operation_id: crypto.randomUUID() }))
      setError('')
      setMessage('已讀取最新餘額，請核對後再確認。')
    } catch (problem) { setError(problem.message || '讀取失敗，請重試。') }
    finally { busyRef.current = false; setBusy(false) }
  }

  return <section className="overflow-hidden rounded-md border border-sky-500/40 bg-surface">
    <div className="flex flex-wrap items-center justify-between gap-3 bg-panel p-4">
      <div><h2 className="text-sm font-semibold text-white">欠款與自由加減項目</h2>
        <p className="mt-1 text-xs text-slate-400">記下我欠誰、誰欠我，或自行命名的正負餘額。</p></div>
      <button type="button" aria-expanded={createOpen} disabled={busy || Boolean(adjustment) || createUnconfirmed}
        onClick={() => { setCreateOpen(open => !open); setError('') }}
        className="rounded border border-sky-400/60 px-3 py-2 text-sm text-sky-100 disabled:opacity-40">{createOpen ? '收合新增' : '新增項目'}</button>
    </div>
    <p className="px-4 py-3 text-xs leading-relaxed text-slate-400">這裡只記錄期初或欠款餘額，不會自動增加或扣除銀行餘額。實際借還款涉及銀行收支時，也請核對銀行帳戶，避免重複記帳。</p>
    {message ? <p role="status" className="px-4 pb-3 text-sm text-emerald-200">{message}</p> : null}
    {error ? <p role="alert" className="px-4 pb-3 text-sm text-rose-300">{error}</p> : null}
    {createUnconfirmed || adjustmentUnconfirmed ? <p role="status" className="px-4 pb-3 text-sm text-amber-200">上次操作結果尚未確認，請以原內容重試；重試不會重複入帳。</p> : null}

    {createOpen ? <form onSubmit={createEntry} className="grid gap-3 border-t border-line p-4">
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <label className="grid gap-1 text-xs text-slate-400">項目類型<select value={draft.category} disabled={createLocked} onChange={event => updateCreate('category', event.target.value)} className={inputClass}>{CASH_ENTRY_TYPES.map(type => <option key={type.category} value={type.category}>{type.label}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-slate-400">對象或用途名稱<input required maxLength={80} value={draft.name} disabled={createLocked} onChange={event => updateCreate('name', event.target.value)} placeholder="例如：小明借款、代墊餐費" className={inputClass} /></label>
        <label className="grid gap-1 text-xs text-slate-400">幣別<select value={draft.currency} disabled={createLocked} onChange={event => updateCreate('currency', event.target.value)} className={inputClass}><option>TWD</option><option>USD</option></select></label>
        <div className="grid gap-1 text-xs text-slate-400">{draft.category === '自訂資產' ? '初始餘額（可輸入正負數）' : '目前欠款金額（輸入正數）'}<MobileNumericInput label="新增項目金額" value={draft.amount} onChange={value => updateCreate('amount', value)} currency={draft.currency} allowNegative={draft.category === '自訂資產'} masked={hideAmounts} disabled={createLocked} /></div>
      </div>
      <p className="text-xs text-slate-400">我欠別人會以負數扣除淨額；別人欠我會以正數加入淨額。</p>
      {jobs.length ? <p className="text-xs text-amber-200">請先等候其他帳務儲存完成，再新增項目。</p> : null}
      <div className="flex gap-3"><button disabled={busy || Boolean(jobs.length)} className="rounded bg-sky-600 px-4 py-2 text-sm disabled:opacity-40">{busy ? '儲存中…' : draft.pendingPayload ? '重試新增' : '確認新增'}</button><button type="button" disabled={createLocked} onClick={() => setCreateOpen(false)} className="rounded border border-line px-4 py-2 text-sm disabled:opacity-40">稍後繼續</button></div>
    </form> : null}

    {entries.length ? <div className="divide-y divide-line border-t border-line">{entries.map(row => {
      const isDebt = row.category === '負債'
      const actions = isDebt ? [['decrease', '增加欠款'], ['increase', '償還欠款']]
        : row.category === '應收款' ? [['increase', '增加應收'], ['decrease', '收回欠款']]
          : [['increase', '增加 +'], ['decrease', '減少 −']]
      return <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 break-words"><span className="text-sm font-medium text-white">{row.name}</span><span className="ml-2 text-xs text-slate-400">{CASH_ENTRY_TYPES.find(type => type.category === row.category)?.label} · {row.currency}</span>
          <p className={`mt-1 text-sm tabular-nums ${Number(row.amount) < 0 ? 'text-rose-200' : 'text-emerald-200'}`}>{show(row.amount, row.currency)}{Number(row.amount) === 0 ? ' · 已結清' : ''}</p></div>
        <div className="flex flex-wrap gap-2">{[...actions, ['settle', '結清']].map(([mode, label]) => <button key={mode} type="button" disabled={Boolean(blocked || busy || adjustment || createUnconfirmed || (mode === 'settle' && Number(row.amount) === 0))} onClick={() => beginAdjustment(row, mode)} className="rounded border border-line px-3 py-2 text-xs text-slate-200 disabled:opacity-40">{label}</button>)}</div>
      </div>
    })}</div> : <p className="px-4 pb-4 text-sm text-slate-500">還沒有自訂項目，點「新增項目」即可記錄。</p>}
    {blocked && entries.length ? <p role="status" className="px-4 py-3 text-xs text-amber-200">{blocked}</p> : null}

    {adjustment ? <form onSubmit={saveAdjustment} className="grid gap-3 border-t border-line bg-panel/40 p-4">
      <h3 className="text-sm font-medium text-white">{adjustment.row.name} · {adjustment.mode === 'settle' ? '結清' : adjustment.mode === 'increase' ? '增加餘額 +' : '減少餘額 −'}</h3>
      <p className="text-sm text-slate-300">操作前餘額：{show(adjustment.row.amount, adjustment.row.currency)}</p>
      {adjustment.mode === 'settle' ? <p className="text-sm text-slate-300">確認後將此項目餘額設為 0，保留項目與調整紀錄。</p> : <div className="grid gap-1 text-xs text-slate-400">本次調整金額（輸入正數）<MobileNumericInput label="本次調整金額" value={adjustment.amount} onChange={value => updateAdjustment('amount', value)} currency={adjustment.row.currency} masked={hideAmounts} allowZero={false} disabled={adjustmentLocked} /></div>}
      <label className="grid gap-1 text-xs text-slate-400">調整原因<input required maxLength={200} value={adjustment.reason} disabled={adjustmentLocked} onChange={event => updateAdjustment('reason', event.target.value)} placeholder="例如：已還一部分、補記代墊款" className={inputClass} /></label>
      <div className="flex flex-wrap gap-3"><button disabled={busy || Boolean(blocked)} className="rounded bg-sky-600 px-4 py-2 text-sm disabled:opacity-40">{busy ? '儲存中…' : adjustment.pendingPayload ? '重試原操作' : '確認調整'}</button><button type="button" disabled={adjustmentLocked} onClick={() => { setAdjustment(null); setError('') }} className="rounded border border-line px-4 py-2 text-sm disabled:opacity-40">取消</button><button type="button" disabled={adjustmentLocked} onClick={reloadAdjustment} className="rounded border border-line px-3 py-2 text-xs disabled:opacity-40">讀取最新餘額</button></div>
    </form> : null}
    <div className="border-t border-line px-4 py-3"><Link to="/cash/ledger" className="text-xs text-sky-300 underline">查看餘額調整紀錄</Link></div>
  </section>
}
