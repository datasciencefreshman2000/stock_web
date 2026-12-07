import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = (await readFile(new URL('../src/api/client.js', import.meta.url), 'utf8'))
  .replace('import.meta.env.VITE_API_BASE', 'undefined')
let moduleId = 0
async function loadClient(t, send) {
  const timers = []
  t.mock.method(globalThis, 'fetch', send)
  t.mock.method(globalThis, 'setTimeout', callback => {
    const timer = { callback, cleared: false }
    timers.push(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', timer => { timer.cleared = true })
  const client = await import(`data:text/javascript;base64,${Buffer.from(`${source}\n// test ${moduleId++}`).toString('base64')}`)
  return { ...client, timers }
}
const success = data => ({ ok: true, status: 200, json: async () => data })
const write = api => api.createCash({ name: '測試', currency: 'TWD', amount: 1 })

test('truncated success body keeps the same operation ID until a valid response arrives', async t => {
  const ids = []
  let calls = 0
  const { api } = await loadClient(t, async (_url, options) => {
    ids.push(JSON.parse(options.body).operation_id)
    if (!calls++) return { ok: true, status: 200, json: async () => { throw new SyntaxError('truncated JSON') } }
    return success({ success: true })
  })
  await assert.rejects(write(api), error => error.name === 'ApiError' && error.status === 0 && /回應資料不完整/.test(error.message))
  await write(api)
  await write(api)
  assert.equal(ids[0], ids[1], 'retry must identify the possibly committed original operation')
  assert.notEqual(ids[1], ids[2], 'a new operation after confirmed success needs a fresh ID')
})

test('timeout stays active while the response body is being read and an external signal is combined', async t => {
  let bodyStarted
  const started = new Promise(resolve => { bodyStarted = resolve })
  let requestSignal
  const { api, timers } = await loadClient(t, async (_url, options) => {
    requestSignal = options.signal
    return { ok: true, status: 200, json: () => new Promise((_resolve, reject) => {
      bodyStarted()
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }) }
  })
  const external = new AbortController()
  // Public API calls do not expose a signal; use the request exported only in
  // this isolated test module so the production export surface stays unchanged.
  const testModule = await import(`data:text/javascript;base64,${Buffer.from(`${source}\nexport { request };\n// test ${moduleId++}`).toString('base64')}`)
  const pending = testModule.request('/manual/cash', {
    method: 'POST', body: JSON.stringify({ name: '測試', currency: 'TWD', amount: 1 }), signal: external.signal,
  })
  await started
  assert.equal(timers.at(-1).cleared, false, 'headers must not clear the body timeout')
  timers.at(-1).callback()
  await assert.rejects(pending, error => error.status === 0 && /逾時/.test(error.message))
  assert.equal(requestSignal.aborted, true)
  assert.equal(external.signal.aborted, false, 'internal timeout must not abort the caller controller')
  assert.equal(timers.at(-1).cleared, true)
  assert.ok(api)
})

test('network failures and 5xx responses retain the original operation ID for retry', async t => {
  const ids = []
  let calls = 0
  const { api } = await loadClient(t, async (_url, options) => {
    ids.push(JSON.parse(options.body).operation_id)
    if (!calls++) throw new TypeError('connection reset')
    if (calls === 2) return { ok: false, status: 500, json: async () => ({ detail: 'temporarily unavailable' }) }
    return success({ success: true })
  })
  await assert.rejects(write(api), error => error.status === 0)
  await assert.rejects(write(api), error => error.status === 500)
  await write(api)
  assert.equal(ids[0], ids[1])
  assert.equal(ids[1], ids[2])
})

test('4xx rejections release automatically assigned IDs while explicit caller IDs stay unchanged', async t => {
  const ids = []
  let calls = 0
  const { api } = await loadClient(t, async (_url, options) => {
    ids.push(JSON.parse(options.body).operation_id)
    if (!calls++) return { ok: false, status: 422, json: async () => ({ detail: 'invalid amount' }) }
    return success({ success: true })
  })
  await assert.rejects(write(api), error => error.status === 422)
  await write(api)
  assert.notEqual(ids[0], ids[1])
  await api.createCash({ name: '測試', amount: 1, operation_id: 'caller-id' })
  assert.equal(ids.at(-1), 'caller-id')
})
