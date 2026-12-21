import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createRelayHandler } from '../server/cloudRelay.js'
import { signalDiscoveryMode } from '../src/signalDiscovery/mode.js'

const env = {
  SOCLAAS_ENV_FILE: '/nonexistent', SOCLAAS_BASE_URL: 'https://ai.example.test/v1', SOCLAAS_API_KEY: 'secret-test-key', SOCLAAS_MODEL: 'test-model',
  VITE_SUPABASE_URL: 'https://db.example.test', VITE_SUPABASE_ANON_KEY: 'public-anon-key',
}

// Fake Supabase (token → user → role) and SOCLAAS endpoints.
function fakeBackend({ role = 'researcher', validToken = 'good-token' } = {}) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    if (String(url).endsWith('/auth/v1/user')) {
      return options.headers.Authorization === `Bearer ${validToken}` ? Response.json({ id: 'user-1' }) : new Response('{}', { status: 401 })
    }
    if (String(url).includes('/rest/v1/profiles')) return Response.json(role ? [{ role }] : [])
    if (String(url).endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: {} })
    throw new Error(`unexpected ${url}`)
  }
  return { calls, fetchImpl }
}

async function call(action, { method = 'POST', token = 'good-token', body, headers = {}, backend = fakeBackend(), callLimitMs } = {}) {
  const raw = body === undefined ? '' : JSON.stringify(body)
  const req = Object.assign(Readable.from(raw ? [raw] : []), {
    method,
    headers: { host: 'app.example.test', ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  })
  const res = { statusCode: 0, headers: {}, setHeader(name, value) { this.headers[name] = value }, end(value) { this.body = JSON.parse(value) } }
  await createRelayHandler(action, { env, fetchImpl: backend.fetchImpl, callLimitMs })(req, res)
  return { status: res.statusCode, body: res.body, backend }
}

const chatBody = { model: 'test-model', messages: [{ role: 'user', content: 'synthetic' }], format: { type: 'object' } }

test('a signed-in researcher can use the relay and the key stays on the server', async () => {
  const status = await call('status', { method: 'GET' })
  assert.deepEqual([status.status, status.body], [200, { model: 'test-model' }])
  const chat = await call('chat', { body: chatBody })
  assert.equal(chat.status, 200)
  assert.equal(JSON.parse(chat.body.message.content).ok, true)
  assert.doesNotMatch(JSON.stringify(chat.body), /secret-test-key/)
  const ai = chat.backend.calls.find((entry) => entry.url.endsWith('/chat/completions'))
  assert.equal(ai.options.headers.Authorization, 'Bearer secret-test-key')
})

test('the relay refuses signed-out callers, other roles and expired sessions before calling the AI', async () => {
  for (const [options, expected] of [
    [{ token: null }, 401],
    [{ token: 'expired' }, 401],
    [{ backend: fakeBackend({ role: 'expert_facilitator' }) }, 403],
    [{ backend: fakeBackend({ role: 'admin' }) }, 403],
    [{ backend: fakeBackend({ role: null }) }, 403],
  ]) {
    const result = await call('chat', { body: chatBody, ...options })
    assert.equal(result.status, expected)
    assert.ok(!result.backend.calls.some((entry) => entry.url.endsWith('/chat/completions')))
  }
})

test('the relay rejects other sites, wrong methods and malformed requests', async () => {
  assert.equal((await call('chat', { body: chatBody, headers: { origin: 'https://evil.example' } })).status, 403)
  assert.equal((await call('chat', { body: chatBody, headers: { origin: 'https://app.example.test' } })).status, 200)
  assert.equal((await call('chat', { method: 'GET' })).status, 405)
  assert.equal((await call('status', { body: {} })).status, 405)
  assert.equal((await call('chat', { body: { model: 'test-model' } })).status, 400)
})

test('an AI step that exceeds the hosting limit returns a clear, resumable error', async () => {
  const backend = fakeBackend()
  const slow = { calls: backend.calls, fetchImpl: async (url, options) => {
    if (!String(url).endsWith('/chat/completions')) return backend.fetchImpl(url, options)
    // Unlike a real request, a bare Promise does not keep Node alive while the
    // relay waits for AbortSignal.timeout. Bound the mock request independently.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Mock request never aborted')), 1000)
      options.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(options.signal.reason)
      }, { once: true })
    })
  } }
  const result = await call('chat', { body: chatBody, backend: slow, callLimitMs: 20 })
  assert.equal(result.status, 504)
  assert.match(result.body.error, /Resume the run/)
})

test('Signal Discovery runs locally on this computer and through the relay when hosted', () => {
  assert.equal(signalDiscoveryMode({ location: { hostname: 'localhost' }, env: {} }), 'local')
  assert.equal(signalDiscoveryMode({ location: { hostname: '127.0.0.1' }, env: {} }), 'local')
  assert.equal(signalDiscoveryMode({ location: { hostname: 'articulate.vercel.app' }, env: {} }), 'hosted')
  assert.equal(signalDiscoveryMode({ location: { hostname: 'articulate.vercel.app' }, env: { VITE_SIGNAL_DISCOVERY_MODE: 'local' } }), 'local')
})
