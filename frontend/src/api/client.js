const BASE = import.meta.env.VITE_API_BASE || '/api'
const TOKEN_KEY = 'stock_web_token'

// --- token 保管 -----------------------------------------------------------
let token = null
try {
  token = localStorage.getItem(TOKEN_KEY)
} catch {
  token = null
}

const unauthorizedHandlers = new Set()
const retryOperations = new Map()

export const auth = {
  getToken: () => token,
  setToken(value) {
    token = value
    try {
      if (value) localStorage.setItem(TOKEN_KEY, value)
      else localStorage.removeItem(TOKEN_KEY)
    } catch {
      // localStorage 不可用時仍能在記憶體中運作
    }
  },
  clear() {
    auth.setToken(null)
  },
  onUnauthorized(handler) {
    unauthorizedHandlers.add(handler)
    return () => unauthorizedHandlers.delete(handler)
  },
}

class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** 欄位代號 → 看得懂的名稱。FastAPI 只會回英文欄位名。 */
const FIELD_LABELS = {
  ticker: '代號',
  price: '價格',
  buy_qty: '買入股數',
  sell_qty: '賣出股數',
  qty: '股數',
  date: '日期',
  account: '帳戶',
  fee: '手續費',
  amount: '金額',
  currency: '幣別',
  movement_date: '日期',
  from_bucket: '來源',
  to_bucket: '去向',
}

/**
 * 把 FastAPI 的錯誤內容轉成一句人看得懂的話。
 *
 * 422 驗證錯誤的 detail 是**物件陣列**：
 *   [{ loc: ["body","price"], msg: "Input should be greater than 0", ... }]
 * 直接丟給 new Error() 會變成字串 "[object Object]" ——
 * 這就是新增交易頁那個紅框的來源。
 */
function formatDetail(detail) {
  if (!detail) return ''
  if (typeof detail === 'string') return detail
  if (!Array.isArray(detail)) return detail.msg || JSON.stringify(detail)

  return detail
    .map((item) => {
      if (typeof item === 'string') return item
      const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : ''
      const label = FIELD_LABELS[field] || field
      const msg = item.msg || '格式不正確'
      return label ? `${label}：${msg}` : msg
    })
    .join('；')
}

async function request(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) }
  if (token) headers.Authorization = `Bearer ${token}`

  const method = options.method || 'GET'
  const operationKey = `${method}:${path}:${options.body || ''}`
  let url = path
  let body = options.body
  if (['POST', 'PATCH', 'DELETE'].includes(method) && !path.startsWith('/auth') && !path.startsWith('/jobs')) {
    const id = retryOperations.get(operationKey) || crypto.randomUUID()
    retryOperations.set(operationKey, id)
    if (body) { const payload = JSON.parse(body); body = JSON.stringify({ ...payload, operation_id: payload.operation_id || id }) }
    else if (method === 'DELETE') url += `${url.includes('?') ? '&' : '?'}operation_id=${id}`
  }
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(`${BASE}${url}`, { ...options, body, headers, signal })
    if (res.status === 401) {
      auth.clear()
      unauthorizedHandlers.forEach((handler) => handler())
      throw new ApiError('請重新登入', 401)
    }
    if (!res.ok) {
      // A rejected request cannot have committed this operation. Unknown 5xx
      // results retain their ID so a later retry can confirm the original write.
      if (res.status >= 400 && res.status < 500) retryOperations.delete(operationKey)
      let message = `API error: ${res.status}`
      try {
        const errorBody = await res.json()
        message = formatDetail(errorBody.detail) || message
      } catch (error) {
        if (signal.aborted) throw error
        // An invalid error body still has a useful HTTP status.
      }
      throw new ApiError(message, res.status)
    }
    const result = await res.json()
    // Reading/parsing the body can fail after the server committed a write.
    // Release the retry ID only after a complete successful response arrives.
    retryOperations.delete(operationKey)
    return result
  } catch (error) {
    if (error instanceof ApiError) throw error
    const message = controller.signal.aborted
      ? '連線逾時，請重試；同一操作不會重複入帳。'
      : options.signal?.aborted ? '請求已取消；已送出的操作請以相同內容重試確認結果。'
        : error instanceof SyntaxError ? '回應資料不完整，請以相同內容重試；同一操作不會重複入帳。'
          : '網路連線失敗，請檢查連線後重試。'
    throw new ApiError(message, 0)
  } finally {
    clearTimeout(timeout)
  }
}

export const api = {
  recordCreditPayment: data => request('/manual/credit-card-payments', { method: 'POST', body: JSON.stringify(data) }),
  health: () => request('/health'),

  // --- 認證 ---
  login: async (password) => {
    const result = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    })
    auth.setToken(result.token)
    return result
  },
  me: () => request('/auth/me'),
  logout: () => auth.clear(),

  // --- 讀取（一律只讀快取）---
  getSummary: () => request('/summary'),
  getDashboardHistory: (account, days) => request(`/dashboard/history?account=${encodeURIComponent(account)}&days=${days}`),
  getPortfolio: (account) => request(`/portfolio/${encodeURIComponent(account)}`),
  // 每筆買單被賣掉多少、賣出均價 —— FIFO 由後端算，含分割調整
  getBuyLots: (account, ticker) =>
    request(`/portfolio/${encodeURIComponent(account)}/lots/${encodeURIComponent(ticker)}`),

  // --- 刷新（唯一會去抓最新報價的入口）---
  refreshAll: () => request('/jobs/refresh', { method: 'POST' }),
  getJobStatus: () => request('/jobs/status'),

  getTrades: (account, params = {}) => {
    const query = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value) query.set(key, value)
    })
    const suffix = query.toString() ? `?${query}` : ''
    return request(`/trades/${encodeURIComponent(account)}${suffix}`)
  },
  getTradeTickers: (account) => request(`/trades/${encodeURIComponent(account)}/tickers`),
  getTickerInfo: (account, ticker) =>
    request(`/trades/${encodeURIComponent(account)}/ticker/${encodeURIComponent(ticker)}`),
  addTrade: (data) => request('/trades', { method: 'POST', body: JSON.stringify(data) }),
  updateTrade: (id, data) =>
    request(`/trades/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTrade: (id) => request(`/trades/${id}`, { method: 'DELETE' }),

  // --- 除權息 / 分割 ---
  getCorporateActions: (symbol) =>
    request(`/actions${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ''}`),
  addCorporateAction: (data) => request('/actions', { method: 'POST', body: JSON.stringify(data) }),
  deleteCorporateAction: (id) => request(`/actions/${id}`, { method: 'DELETE' }),
  suggestSplitWindow: (account, ticker) =>
    request(`/actions/suggest/${encodeURIComponent(account)}/${encodeURIComponent(ticker)}`),

  getManual: () => request('/manual'),
  updateManualValue: (key, value, meta = {}) =>
    request('/manual/value', { method: 'PATCH', body: JSON.stringify({ key, value, ...meta }) }),
  updateCash: (id, amount, currency, meta = {}) =>
    request(`/manual/cash/${id}`, { method: 'PATCH', body: JSON.stringify({ amount, currency, ...meta }) }),
  createCash: (data) => request('/manual/cash', { method: 'POST', body: JSON.stringify(data) }),
  adjustCash: (id, data) => request(`/manual/cash/${encodeURIComponent(id)}/adjustments`, { method: 'POST', body: JSON.stringify(data) }),
  createInvestment: (data) => request('/manual/investment', { method: 'POST', body: JSON.stringify(data) }),
  updateInvestment: (id, data) =>
    request(`/manual/investment/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  updateInvestments: (investments) =>
    request('/manual/investments', { method: 'PATCH', body: JSON.stringify({ investments }) }),
  deleteInvestment: (id) => request(`/manual/investment/${id}`, { method: 'DELETE' }),
  getCapitalMovements: (month) =>
    request(`/manual/capital-movements?month=${encodeURIComponent(month)}`),
  getBalanceAdjustments: month => request(`/manual/balance-adjustments?month=${encodeURIComponent(month)}`),
  createCapitalMovement: (data) => request('/manual/capital-movements', { method: 'POST', body: JSON.stringify(data) }),
  updateCapitalMovement: (id, data) =>
    request(`/manual/capital-movements/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCapitalMovement: (id) => request(`/manual/capital-movements/${id}`, { method: 'DELETE' }),
  getCapitalMovementOptions: (category = 'income_source') =>
    request(`/manual/capital-movement-options?category=${encodeURIComponent(category)}`),
  createCapitalMovementOption: (data) =>
    request('/manual/capital-movement-options', { method: 'POST', body: JSON.stringify(data) }),
  deleteCapitalMovementOption: (id) => request(`/manual/capital-movement-options/${id}`, { method: 'DELETE' }),
}

export { ApiError }
