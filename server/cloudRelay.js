// Hosted Signal Discovery relay (Vercel Functions). The browser runs Model 1 step by step;
// each AI call comes here. Only signed-in researchers may use it, and the SOCLAAS key is
// read from the host's server-side environment, never sent to the browser.
import { createDirectSoclaasClient, loadSoclaasConfig } from './soclaas.js'

const MAX_BODY = 4_000_000 // Vercel rejects request bodies above about 4.5 MB.
// Stop just before the function's own time limit so the browser gets a clear error.
const DEFAULT_CALL_LIMIT_MS = 285_000

function send(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body
  if (typeof req.body === 'string') return JSON.parse(req.body)
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > MAX_BODY) throw Object.assign(new Error('Request too large.'), { status: 413 })
  }
  return JSON.parse(raw)
}

// Confirms the bearer token belongs to a signed-in account whose role is researcher.
export async function requireResearcher(req, { env = process.env, fetchImpl = fetch } = {}) {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
  if (!url || !anonKey) throw Object.assign(new Error('Supabase is not configured on the server.'), { status: 503 })
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1]
  if (!token) throw Object.assign(new Error('Sign in as a researcher to use Signal Discovery.'), { status: 401 })
  const headers = { apikey: anonKey, Authorization: `Bearer ${token}` }
  const userResponse = await fetchImpl(`${url}/auth/v1/user`, { headers })
  if (!userResponse.ok) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
  const user = await userResponse.json()
  if (!user?.id) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
  // Row-level security lets each account read its own profile, so this uses the caller's token.
  const profileResponse = await fetchImpl(`${url}/rest/v1/profiles?select=role&id=eq.${encodeURIComponent(user.id)}`, { headers })
  if (!profileResponse.ok) throw Object.assign(new Error('Could not check your role.'), { status: 503 })
  const [profile] = await profileResponse.json()
  if (profile?.role !== 'researcher') throw Object.assign(new Error('Signal Discovery is available to researchers only.'), { status: 403 })
  return user.id
}

export function createRelayHandler(action, { env = process.env, fetchImpl = fetch, callLimitMs = DEFAULT_CALL_LIMIT_MS } = {}) {
  return async function handler(req, res) {
    try {
      // Browsers send Origin on cross-site requests; only this deployment may call the relay.
      const origin = req.headers.origin
      if (origin && origin !== `https://${req.headers.host}` && origin !== `http://${req.headers.host}`) return send(res, 403, { error: 'Invalid request origin.' })
      if (action === 'status' && req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' })
      if (action === 'chat' && (req.method !== 'POST' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))) return send(res, 405, { error: 'Method not allowed.' })
      await requireResearcher(req, { env, fetchImpl })
      let config
      try { config = loadSoclaasConfig(env) } catch (error) { return send(res, 503, { error: error.message }) }
      if (action === 'status') return send(res, 200, { model: config.model })
      let input
      try { input = await readBody(req) } catch (error) { return send(res, error.status || 400, { error: error.status ? error.message : 'Invalid request.' }) }
      const { model, messages, format } = input || {}
      if (typeof model !== 'string' || !Array.isArray(messages) || !format || typeof format !== 'object') return send(res, 400, { error: 'Invalid model request.' })
      const limit = AbortSignal.timeout(callLimitMs)
      try {
        return send(res, 200, await createDirectSoclaasClient(config, fetchImpl).chat({ model, messages, format, signal: limit }))
      } catch (error) {
        if (limit.aborted) return send(res, 504, { error: 'The AI step took longer than the hosting time limit. Resume the run to try again.' })
        return send(res, 502, { error: error.message })
      }
    } catch (error) {
      return send(res, error.status || 500, { error: error.status ? error.message : 'Signal Discovery relay failed.' })
    }
  }
}
