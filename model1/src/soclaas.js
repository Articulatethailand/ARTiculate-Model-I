// The browser talks only to its own site's Signal Discovery bridge: the local server
// (npm run dev) or the hosted relay. The API key stays on the server.
// getToken supplies the signed-in researcher's session token for the hosted relay.
export function createSoclaasClient({ fetchImpl = fetch, base = '/api/signal-discovery', getToken = null, unavailable = 'Start the app with npm run dev.' } = {}) {
  async function request(path, options = {}) {
    const token = getToken ? await getToken() : null
    const headers = { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    let response
    try {
      response = await fetchImpl(`${base}${path}`, { ...options, headers })
    } catch (error) {
      if (error.name === 'AbortError') throw error
      throw Object.assign(new Error(`Cannot reach the Signal Discovery API bridge. ${unavailable}`), { name: 'ProviderError' })
    }
    let data
    try { data = await response.json() } catch { throw Object.assign(new Error(`The Signal Discovery API bridge is unavailable. ${unavailable}`), { name: 'ProviderError' }) }
    if (!response.ok) throw Object.assign(new Error(data.error || `SOCLAAS request failed (${response.status}).`), { name: 'ProviderError' })
    return data
  }
  return {
    provider: 'SOCLAAS',
    version: async () => ({ version: 'API' }),
    show: async () => ({ details: null, capabilities: [] }),
    tags: async () => ({ models: [] }),
    status: () => request('/status'),
    chat: async ({ model, messages, format, options, signal }) => request('/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, format, options }), signal,
    }),
  }
}
