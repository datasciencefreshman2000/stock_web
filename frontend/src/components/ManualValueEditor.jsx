import { RotateCcw, Save, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'

import { api } from '../api/client'
import { usePersistentState } from '../hooks/usePersistentState'
import MobileNumericInput from './cash/MobileNumericInput'
import { usePrivacy } from '../context/PrivacyContext'
import { money, percent, pnlClass } from '../utils/format'

const NUMERIC_FIELDS = ['cost', 'cash_amount', 'value']

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object || {}, key)
}

function parseAmount(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : NaN
}

export default function ManualValueEditor({ investments = [], onSaved }) {
  const { hideAmounts } = usePrivacy()
  const [saving, setSaving] = useState('')
  const mutationInFlight = useRef(false)
  const [error, setError] = useState('')
  const [conflicted, setConflicted] = useState(false)
  const [drafts, setDrafts] = usePersistentState('investments', {})
  const dirtyIds = useMemo(() => Object.keys(drafts), [drafts])
  const hasChanges = dirtyIds.length > 0

  async function handleSaveError(err) {
    if (err.status !== 409) return setError(err.message || '儲存失敗')
    setConflicted(true)
    setError('資料已被其他操作更新，本次未儲存。草稿仍保留，請先複製需要的內容，再放棄草稿並依最新資料重新輸入。')
    try { await onSaved?.() } catch { /* keep the conflict blocked until the user reloads */ }
  }

  async function discardConflictingDrafts() {
    if (!window.confirm('放棄目前未儲存的投資草稿，重新讀取最新資料？')) return
    try {
      await onSaved?.()
      setDrafts({})
      setConflicted(false)
      setError('')
    } catch { setError('重新讀取失敗，草稿已保留，請稍後再試。') }
  }

  function rowCurrency(row) {
    return drafts[row.id]?.currency ?? row.currency ?? 'TWD'
  }

  function inputValue(row, key) {
    const draft = drafts[row.id]
    if (hasOwn(draft, key)) return draft[key]
    return row[key] ?? 0
  }

  function numericValue(row, key) {
    const draft = drafts[row.id]
    if (hasOwn(draft, key)) return parseAmount(draft[key])
    return Number(row[key] || 0)
  }

  function update(row, patch) {
    setDrafts((current) => ({
      ...current,
      [row.id]: { expected_updated_at: row.updated_at, ...(current[row.id] || {}), ...patch, operation_id: crypto.randomUUID() },
    }))
  }

  function updateNumber(row, key, value) {
    update(row, { [key]: value })
  }

  function clearDraft(row, operationId) {
    setDrafts((current) => {
      if (operationId && current[row.id]?.operation_id !== operationId) return current
      const next = { ...current }
      delete next[row.id]
      return next
    })
  }

  function payloadFor(row) {
    const draft = drafts[row.id] || {}
    const numericPayload = {}
    NUMERIC_FIELDS.forEach((key) => {
      numericPayload[key] = hasOwn(draft, key) ? parseAmount(draft[key]) : Number(row[key] || 0)
    })
    return {
      operation_id: draft.operation_id,
      expected_updated_at: draft.expected_updated_at ?? row.updated_at,
      name: draft.name ?? row.name,
      asset_type: draft.asset_type ?? row.asset_type,
      ...numericPayload,
      currency: rowCurrency(row),
    }
  }

  async function saveRow(row) {
    if (!drafts[row.id] || mutationInFlight.current || conflicted) return
    const payload = payloadFor(row)
    mutationInFlight.current = true
    setSaving(row.id)
    setError('')
    try {
      await api.updateInvestment(row.id, payload)
      clearDraft(row, payload.operation_id)
      await onSaved?.()
    } catch (err) {
      await handleSaveError(err)
    } finally {
      mutationInFlight.current = false
      setSaving('')
    }
  }

  async function saveAll() {
    if (mutationInFlight.current || conflicted) return
    const rows = investments.filter((row) => drafts[row.id])
    if (!rows.length) return
    const submitted = rows.map((row) => ({ id: row.id, ...payloadFor(row) }))
    mutationInFlight.current = true
    setSaving('all')
    setError('')
    try {
      await api.updateInvestments(submitted)
      setDrafts(current => {
        const next = { ...current }
        submitted.forEach(row => {
          if (next[row.id]?.operation_id === row.operation_id) delete next[row.id]
        })
        return next
      })
      await onSaved?.()
    } catch (err) {
      await handleSaveError(err)
    } finally {
      mutationInFlight.current = false
      setSaving('')
    }
  }

  async function addInvestment() {
    if (mutationInFlight.current) return
    mutationInFlight.current = true
    setSaving('add')
    setError('')
    try {
      await api.createInvestment({
        name: '新增標的',
        asset_type: '其他',
        cost: 0,
        cash_amount: 0,
        value: 0,
        currency: 'TWD',
      })
      await onSaved?.()
    } catch (err) {
      setError(err.message || '新增失敗')
    } finally {
      mutationInFlight.current = false
      setSaving('')
    }
  }

  async function removeInvestment(row) {
    if (mutationInFlight.current) return
    if (!window.confirm(`刪除 ${row.name}？`)) return
    mutationInFlight.current = true
    setSaving(row.id)
    setError('')
    try {
      await api.deleteInvestment(row.id)
      clearDraft(row)
      await onSaved?.()
    } catch (err) {
      setError(err.message || '刪除失敗')
    } finally {
      mutationInFlight.current = false
      setSaving('')
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-md border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-panel px-3 py-3 sm:px-4">
        <div className="text-sm font-medium">基金與其他投資</div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={saveAll}
            disabled={!hasChanges || Boolean(saving) || conflicted}
            className="inline-flex items-center gap-2 rounded-md border border-emerald-500 bg-emerald-500/15 px-3 py-2 text-sm text-emerald-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Save size={15} />
            儲存變更
          </button>
          <button
            type="button"
            onClick={() => conflicted ? discardConflictingDrafts() : setDrafts({})}
            disabled={!hasChanges || Boolean(saving)}
            className="rounded-md border border-line px-3 py-2 text-slate-300 hover:border-sky-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            title="取消未儲存變更"
          >
            <RotateCcw size={15} />
          </button>
          <button type="button" onClick={addInvestment} disabled={Boolean(saving)} className="rounded-md border border-sky-500 bg-sky-500/15 px-3 py-2 text-sm text-sky-100 disabled:opacity-40">
            新增標的
          </button>
        </div>
      </div>
      {error ? <div className="border-b border-rose-900/60 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">{error}</div> : null}
      {conflicted ? <button type="button" onClick={discardConflictingDrafts} className="m-3 rounded border border-amber-500 px-3 py-2 text-sm text-amber-100">放棄草稿，重新讀取最新資料</button> : null}
      <div className="divide-y divide-line">
        {investments.map((row) => {
          const draft = drafts[row.id] || {}
          const isDirty = Boolean(drafts[row.id])
          const currency = rowCurrency(row)
          const cost = numericValue(row, 'cost')
          const cash = numericValue(row, 'cash_amount')
          const value = numericValue(row, 'value')
          const currentTotal = cash + value
          const cashRatio = currentTotal > 0 ? cash / currentTotal : null
          const pnl = currentTotal - cost
          const roi = cost > 0 ? pnl / cost : null
          const rowSaving = saving === row.id || saving === 'all'
          return (
            <div key={row.id} className="investment-editor-row grid min-w-0 gap-3 px-3 py-3 sm:grid-cols-2 sm:px-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.72fr)_minmax(0,0.58fr)_minmax(0,0.82fr)_minmax(0,0.82fr)_minmax(0,0.82fr)_minmax(0,1fr)_auto] xl:items-center">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 sm:col-span-2 xl:col-span-1 xl:block">
                <input
                  className="min-w-0 w-full rounded-md border border-line bg-[#0b1020] px-3 py-2 outline-none focus:border-sky-500"
                  value={draft.name ?? row.name}
                  onChange={(event) => update(row, { name: event.target.value })}
                  disabled={rowSaving}
                />
                <button
                  type="button"
                  onClick={() => removeInvestment(row)}
                  disabled={Boolean(saving)}
                  className="rounded-md border border-line px-3 text-slate-400 hover:border-rose-500 hover:text-rose-300 xl:hidden"
                  title="刪除"
                >
                  <Trash2 size={16} />
                </button>
              </div>
              <select
                className="min-w-0 w-full rounded-md border border-line bg-[#0b1020] px-3 py-2"
                value={draft.asset_type ?? row.asset_type}
                onChange={(event) => update(row, { asset_type: event.target.value })}
                disabled={rowSaving}
              >
                <option value="台股">台股</option>
                <option value="美股">美股</option>
                <option value="其他">其他</option>
              </select>
              <select
                className="min-w-0 w-full rounded-md border border-line bg-[#0b1020] px-3 py-2"
                value={currency}
                onChange={(event) => update(row, { currency: event.target.value })}
                disabled={rowSaving}
              >
                <option value="TWD">TWD</option>
                <option value="USD">USD</option>
              </select>
              <div className="grid min-w-0 gap-1 text-xs text-slate-400 xl:block">
                <span>投入金額</span>
                <MobileNumericInput
                  value={inputValue(row, 'cost')}
                  onChange={(value) => updateNumber(row, 'cost', value)}
                  label={`${row.name}投入金額`}
                  currency={currency}
                  masked={hideAmounts}
                  disabled={rowSaving}
                />
              </div>
              <div className="grid min-w-0 gap-1 text-xs text-slate-400 xl:block">
                <span>現金量</span>
                <MobileNumericInput
                  value={inputValue(row, 'cash_amount')}
                  onChange={(value) => updateNumber(row, 'cash_amount', value)}
                  label={`${row.name}現金量`}
                  currency={currency}
                  masked={hideAmounts}
                  disabled={rowSaving}
                />
              </div>
              <div className="grid min-w-0 gap-1 text-xs text-slate-400 xl:block">
                <span>市值</span>
                <MobileNumericInput
                  value={inputValue(row, 'value')}
                  onChange={(value) => updateNumber(row, 'value', value)}
                  label={`${row.name}市值`}
                  currency={currency}
                  masked={hideAmounts}
                  disabled={rowSaving}
                />
              </div>
              <div className={`min-w-0 break-words rounded-md bg-panel/60 px-3 py-2 text-right text-sm xl:bg-transparent xl:px-0 ${pnlClass(pnl)}`}>
                <div className="text-xs text-slate-400">現金 {percent(cashRatio)}</div>
                <div>{hideAmounts ? percent(roi) : `${money(pnl, currency)} / ${percent(roi)}`}</div>
                {rowSaving ? <span className="ml-2 text-slate-400">儲存中</span> : isDirty ? <span className="ml-2 text-amber-300">未儲存</span> : null}
              </div>
              <div className="flex flex-wrap justify-end gap-1 sm:col-span-2 xl:col-span-1 xl:flex-nowrap">
                {isDirty ? (
                  <>
                    <button
                      type="button"
                      onClick={() => saveRow(row)}
                      disabled={Boolean(saving)}
                      className="rounded-md border border-emerald-500/70 p-2 text-emerald-100 hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-40"
                      title="儲存"
                    >
                      <Save size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => clearDraft(row)}
                      disabled={Boolean(saving)}
                      className="rounded-md border border-line p-2 text-slate-400 hover:border-sky-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                      title="取消"
                    >
                      <RotateCcw size={16} />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => removeInvestment(row)}
                  disabled={Boolean(saving)}
                  className="hidden rounded-md p-2 text-slate-400 hover:bg-panel hover:text-rose-300 xl:block"
                  title="刪除"
                >
                  <Trash2 size={17} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
