import { signalJobsMiddleware } from './signalJobs.js'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const defaultEnv = join(homedir(), 'Documents/ChatGPT/articulate/communication_signal_research/.env')

export function loadSoclaasConfig(env = process.env) {
  let file = ''
  try { file = readFileSync(env.SOCLAAS_ENV_FILE || defaultEnv, 'utf8') } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read the SOCLAAS configuration file.')
  }
  const values = {}
  for (const line of file.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?(SOCLAAS_(?:BASE_URL|API_KEY|MODEL))\s*=\s*(.*?)\s*$/)
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  const base = env.SOCLAAS_BASE_URL || values.SOCLAAS_BASE_URL
  const key = env.SOCLAAS_API_KEY || values.SOCLAAS_API_KEY
  const configuredModel = env.SOCLAAS_MODEL || values.SOCLAAS_MODEL
  // The research project uses this model even when the shared file says "default".
  const model = !configuredModel || configuredModel === 'default' ? 'deepseek-v4.1-flash' : configuredModel
  if (!base || !key) throw new Error('SOCLAAS configuration is missing. Set SOCLAAS_ENV_FILE or SOCLAAS_BASE_URL and SOCLAAS_API_KEY.')
  let url
  try { url = new URL(base) } catch { throw new Error('SOCLAAS_BASE_URL must be a valid HTTPS API root.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('SOCLAAS_BASE_URL must be an HTTPS API root without credentials, query or fragment.')
  return { base: base.replace(/\/+$/, ''), key, model }
}

export function createDirectSoclaasClient(config = loadSoclaasConfig(), fetchImpl = fetch) {
  return {
    provider: 'SOCLAAS',
    version: async () => ({ version: 'API' }),
    show: async () => ({ details: null, capabilities: [] }),
    tags: async () => ({ models: [] }),
    chat: async ({ model, messages, format, signal }) => {
      try { return await chat({ model, messages, format, signal }) } catch (error) {
        if (error.name !== 'AbortError') error.name = 'ProviderError'
        throw error
      }
    },
  }
  async function chat({ model, messages, format, signal }) {
      if (model !== config.model) throw new Error(`This bridge is configured for ${config.model}. Start a new run with the configured model.`)
      if (!Array.isArray(messages) || !format || typeof format !== 'object') throw new Error('Invalid model request.')
      const prompt = [...messages, { role: 'user', content: `Return only a JSON object matching this schema, without markdown or extra prose:\n${JSON.stringify(format)}` }]
      let response
      try {
        response = await fetchImpl(`${config.base}/chat/completions`, {
          method: 'POST', headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: prompt, temperature: 0, max_tokens: 32768, reasoning_effort: 'low' }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : AbortSignal.timeout(600000),
        })
      } catch (error) {
        if (error.name === 'AbortError') throw error
        throw new Error('Could not reach SOCLAAS. Check the network, VPN and API endpoint.')
      }
      if (!response.ok) throw new Error(`SOCLAAS returned HTTP ${response.status}. Check API access, model availability and input size.`)
      let body
      try { body = await response.json() } catch { throw new Error('SOCLAAS returned an invalid response.') }
      const choice = body.choices?.[0]
      if (choice?.finish_reason === 'length') throw new Error('SOCLAAS truncated the model response.')
      if (typeof choice?.message?.content !== 'string') throw new Error('SOCLAAS returned an empty model response.')
      const content = choice.message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
      return { message: { role: 'assistant', content }, prompt_eval_count: body.usage?.prompt_tokens, eval_count: body.usage?.completion_tokens }
  }
}

export function soclaasMiddleware(req, res, next) {
  if (!req.url?.startsWith('/api/signal-discovery/')) return next()
  const respond = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)) }
  const peer = req.socket.remoteAddress
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) return respond(403, { error: 'The SOCLAAS bridge only accepts local requests.' })
  const host = req.headers.host || ''
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return respond(403, { error: 'Invalid local host.' })
  if (req.headers.origin && req.headers.origin !== `http://${host}`) return respond(403, { error: 'Invalid request origin.' })
  if (req.url === '/api/signal-discovery/jobs' || req.url.startsWith('/api/signal-discovery/jobs/')) return signalJobsMiddleware(req, res)
  let config
  try { config = loadSoclaasConfig() } catch (error) { return respond(503, { error: error.message }) }
  if (req.method === 'GET' && req.url === '/api/signal-discovery/status') return respond(200, { model: config.model })
  if (req.method !== 'POST' || req.url !== '/api/signal-discovery/chat' || req.headers.origin !== `http://${host}` || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return respond(403, { error: 'Invalid request.' })
  const controller = new AbortController()
  res.on('close', () => { if (!res.writableEnded) controller.abort() })
  let body = ''
  req.on('data', (chunk) => { body += chunk; if (body.length > 5_000_000) req.destroy() })
  req.on('end', async () => {
    try {
      const input = JSON.parse(body)
      const result = await createDirectSoclaasClient(config).chat({ ...input, signal: controller.signal })
      if (!res.destroyed) respond(200, result)
    } catch (error) {
      if (!res.destroyed) respond(502, { error: error instanceof SyntaxError ? 'Invalid request.' : error.message })
    }
  })
}
