function positiveAmount(raw, label) {
  const value = Number(raw)
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(String(raw).trim()) || !Number.isFinite(value) || value <= 0) {
    throw new Error(`請輸入大於 0、最多兩位小數的${label}。`)
  }
  return value
}

function taggedNote(tags, note) {
  return [tags.filter(Boolean).join(', '), note.trim()].filter(Boolean).join(' - ')
}

export function buildMovementPayload(mode, form, { bankNames = [], fallbackCash = '身上現金' } = {}) {
  const selectedDate = new Date(`${form.movement_date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.movement_date) || !Number.isFinite(selectedDate.getTime())
    || selectedDate.toISOString().slice(0, 10) !== form.movement_date) {
    throw new Error('請選擇有效的記帳日期。')
  }
  if (!['income', 'expense', 'transfer', 'other'].includes(mode)) throw new Error('請選擇記帳類型。')
  const exchange = mode === 'transfer' && form.currency !== form.to_currency
  const payload = {
    operation_id: form.operation_id,
    affects_balance: form.affects_balance !== false,
    movement_date: form.movement_date,
    from_bucket: null,
    to_bucket: form.to_bucket,
    amount: positiveAmount(form.amount, '金額'),
    currency: form.currency,
    to_amount: exchange ? positiveAmount(form.to_amount, '換入金額') : null,
    to_currency: exchange ? form.to_currency : null,
    note: form.note.trim(),
  }
  if (mode === 'income') payload.note = taggedNote([form.income_source], form.note)
  else if (mode === 'transfer') payload.from_bucket = form.from_bucket
  else if (mode === 'expense') {
    payload.from_bucket = form.from_bucket
    payload.to_bucket = '支出'
    payload.note = taggedNote(form.expense_tags.length ? form.expense_tags : ['其他'], form.note)
  } else {
    const debt = form.other_type.includes('待還款')
    payload.from_bucket = debt ? form.other_type : null
    payload.to_bucket = debt ? (bankNames[0] || fallbackCash) : form.other_type
    payload.note = taggedNote([form.other_type], form.note)
  }
  if (!payload.to_bucket || (['expense', 'transfer'].includes(mode) && !payload.from_bucket)) {
    throw new Error('請選擇收付帳戶。')
  }
  if (mode === 'transfer' && payload.from_bucket === payload.to_bucket && !exchange) {
    throw new Error('來源與目的地不能是同一帳戶及幣別。')
  }
  return payload
}

export function nextMovementDraft(form, operationId) {
  // A new entry keeps the selected date and repeat-entry choices, while its
  // amount/note and operation identity always start afresh.
  return { ...form, operation_id: operationId, amount: '', to_amount: '', note: '' }
}

export function movementBalanceEffects(payload) {
  if (payload.affects_balance === false) return []
  return [
    ...(payload.from_bucket ? [{ bucket: payload.from_bucket, amount: -payload.amount, currency: payload.currency }] : []),
    ...(payload.to_bucket === '支出' ? [] : [{ bucket: payload.to_bucket,
      amount: payload.to_amount ?? payload.amount, currency: payload.to_currency || payload.currency }]),
  ]
}
