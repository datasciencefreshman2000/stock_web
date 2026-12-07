export const CASH_ENTRY_TYPES = [
  { category: '負債', label: '我欠別人', sign: -1 },
  { category: '應收款', label: '別人欠我', sign: 1 },
  { category: '自訂資產', label: '自由正負項目', sign: 0 },
]

// Parse cents from text so invalid drafts and fractions of a cent cannot be
// silently rounded into a different financial operation.
export function cashEntryCents(raw) {
  const text = String(raw ?? '').trim()
  if (!/^[+-]?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) {
    throw new Error('請輸入完整金額，最多兩位小數。')
  }
  const negative = text.startsWith('-')
  const [whole, fraction = ''] = text.replace(/^[+-]/, '').split('.')
  const cents = Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) throw new Error('金額太大，請分開記錄。')
  return negative ? -cents : cents
}

export function customCashRows(rows) {
  return rows.filter(row => row.name !== '信用卡欠錢'
    && CASH_ENTRY_TYPES.some(type => type.category === row.category))
}

export function createCashEntryPayload(draft, rows) {
  const name = draft.name.trim()
  const type = CASH_ENTRY_TYPES.find(item => item.category === draft.category)
  if (!name) throw new Error('請填寫對象或用途名稱。')
  if (name.length > 80) throw new Error('名稱最多 80 個字。')
  if (!type || !['TWD', 'USD'].includes(draft.currency)) throw new Error('請選擇項目類型與幣別。')
  if (rows.some(row => row.name === name && row.currency === draft.currency)) {
    throw new Error('此名稱與幣別已存在，請調整原項目或使用不同名稱。')
  }
  const cents = cashEntryCents(draft.amount)
  if (type.sign && cents < 0) throw new Error('欠款金額請輸入正數，系統會依類型設定正負號。')
  return { name, currency: draft.currency, category: type.category,
    amount: cents * (type.sign || 1) / 100, operation_id: draft.operation_id }
}

export function cashAdjustmentPayload(row, draft) {
  if (!row) throw new Error('項目已不存在，請重新整理。')
  const before = cashEntryCents(row.amount)
  let delta
  if (draft.mode === 'settle') delta = -before
  else {
    if (!['increase', 'decrease'].includes(draft.mode)) throw new Error('請選擇增加或減少。')
    const cents = cashEntryCents(draft.amount)
    if (cents <= 0) throw new Error('調整金額必須大於 0。')
    delta = cents * (draft.mode === 'increase' ? 1 : -1)
  }
  if (!delta) throw new Error('此項目已結清。')
  const after = before + delta
  if (!Number.isSafeInteger(after)) throw new Error('調整後金額太大，請分開記錄。')
  if ((row.category === '負債' && before <= 0 && after > 0)
    || (row.category === '應收款' && before >= 0 && after < 0)) {
    throw new Error('本次金額超過剩餘欠款，請調整金額或使用結清。')
  }
  const reason = draft.reason.trim()
  if (!reason) throw new Error('請填寫本次調整原因。')
  if (reason.length > 200) throw new Error('調整原因最多 200 個字。')
  return { delta: delta / 100, reason, operation_id: draft.operation_id,
    ...(row.updated_at ? { expected_updated_at: row.updated_at } : {}) }
}
