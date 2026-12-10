import { useState } from 'react'

import TradeForm from '../components/TradeForm'
import { useTradeMutations } from '../hooks/queries'

export default function AddTrade() {
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const { add } = useTradeMutations()
  const submitting = add.isPending

  async function submit(payload) {
    setError('')
    setMessage('')
    try {
      // 成功後 useTradeMutations 會讓總覽 / 持倉 / 紀錄的快取失效
      await add.mutateAsync(payload)
      setMessage(`已新增 ${payload.date} 的 ${payload.ticker} ${payload.buy_qty ? '買入' : '賣出'}交易，可繼續新增。`)
      return true
    } catch (err) {
      setError(err.message)
      return false
    }
  }

  return (
    <div className="grid gap-5">
      <header>
        <h1 className="text-2xl font-semibold">新增交易</h1>
        <p className="mt-2 text-sm leading-6 text-slate-400">連續補登同一天的交易，日期只要選一次。每筆儲存後清空代號與金額，保留日期、帳戶和買賣方向。</p>
      </header>
      {error ? <div role="alert" className="rounded-md border border-rose-900 bg-rose-950/40 p-4 text-rose-100">{error}</div> : null}
      {message ? <div role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-4 text-sm leading-6 text-emerald-100">{message}</div> : null}
      <TradeForm onSubmit={submit} submitting={submitting} />
    </div>
  )
}
