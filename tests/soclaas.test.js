import test from 'node:test'
import assert from 'node:assert/strict'
import { createDirectSoclaasClient, loadSoclaasConfig } from '../server/soclaas.js'
import { createSoclaasClient } from '../model1/src/soclaas.js'
import { chatJson } from '../model1/src/structured.js'

const config = { base: 'https://example.test/v1', key: 'secret-test-key', model: 'test-model' }

test('SOCLAAS request keeps the credential on the server and maps chat responses', async () => {
  let call
  const client = createDirectSoclaasClient(config, async (url, options) => {
    call = { url, options }
    return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"ok":true}\n```' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5 } }))
  })
  const result = await client.chat({ model: config.model, messages: [{ role: 'user', content: 'synthetic' }], format: { type: 'object' } })
  assert.equal(call.url, 'https://example.test/v1/chat/completions')
  assert.equal(call.options.headers.Authorization, `Bearer ${config.key}`)
  assert.equal(JSON.parse(result.message.content).ok, true)
  assert.equal(result.prompt_eval_count, 5)
  await assert.rejects(client.chat({ model: 'other', messages: [], format: {} }), /configured for/)
})

test('API errors and truncated responses are not mistaken for annotation failures', async () => {
  const client = createDirectSoclaasClient(config, async () => new Response('sensitive response body', { status: 401 }))
  await assert.rejects(client.chat({ model: config.model, messages: [], format: {} }), (error) => error.name === 'ProviderError' && !error.message.includes('sensitive'))
  const truncated = createDirectSoclaasClient(config, async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'length' }] })))
  await assert.rejects(truncated.chat({ model: config.model, messages: [], format: {} }), /truncated/)
})

test('browser requests do not contain an API key', async () => {
  let sent
  const client = createSoclaasClient({ fetchImpl: async (url, options) => { sent = { url, options }; return Response.json({ message: { content: '{}' } }) } })
  await client.chat({ model: config.model, messages: [], format: {} })
  assert.equal(sent.url, '/api/signal-discovery/chat')
  assert.doesNotMatch(JSON.stringify(sent), /secret-test-key|Authorization/)
})

test('SOCLAAS responses are checked against the schema and retried', async () => {
  let count = 0
  const client = { provider: 'SOCLAAS', chat: async () => ({ message: { content: ++count === 1 ? '{}' : '{"ok":true}' } }) }
  const result = await chatJson(client, { model: 'x', system: '', user: '', schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } } })
  assert.equal(result.value.ok, true)
  assert.equal(count, 2)
})

test('configuration rejects insecure endpoints without disclosing keys', () => {
  assert.throws(() => loadSoclaasConfig({ SOCLAAS_ENV_FILE: '/nonexistent', SOCLAAS_BASE_URL: 'http://example.test', SOCLAAS_API_KEY: 'secret-test-key' }), (error) => !error.message.includes('secret-test-key') && /HTTPS/.test(error.message))
})

test('local bridge exposes no secret and rejects cross-origin requests', async () => {
  const { soclaasMiddleware } = await import('../server/soclaas.js')
  const old = { base: process.env.SOCLAAS_BASE_URL, key: process.env.SOCLAAS_API_KEY, model: process.env.SOCLAAS_MODEL }
  Object.assign(process.env, { SOCLAAS_BASE_URL: config.base, SOCLAAS_API_KEY: config.key, SOCLAAS_MODEL: config.model })
  const request = (method, path, headers = {}) => {
    const req = { method, url: path, headers: { host: 'localhost:5173', ...headers }, socket: { remoteAddress: '127.0.0.1' } }
    const response = {}
    const res = { writeHead: (code) => { response.code = code }, end: (body) => { response.body = body } }
    soclaasMiddleware(req, res, () => { throw new Error('unexpected next') })
    return response
  }
  try {
    const status = request('GET', '/api/signal-discovery/status')
    assert.equal(JSON.parse(status.body).model, config.model)
    assert.doesNotMatch(status.body, /secret-test-key/)
    assert.equal(request('POST', '/api/signal-discovery/chat', { origin: 'https://evil.test', 'content-type': 'application/json' }).code, 403)
    assert.equal(request('POST', '/api/signal-discovery/chat', { 'content-type': 'application/json' }).code, 403)
  } finally {
    for (const [key, value] of Object.entries({ SOCLAAS_BASE_URL: old.base, SOCLAAS_API_KEY: old.key, SOCLAAS_MODEL: old.model })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
  }
})
