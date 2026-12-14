// The browser talks only to the same-origin local bridge. The API key stays on the server.
export function createSoclaasClient({ fetchImpl = fetch, base = '/api/signal-discovery' } = {}) {
  async function request(path, options = {}) {
    let response
    try {
      response = await fetchImpl(`${base}${path}`, options)
    } catch (error) {
      if (error.name === 'AbortError') throw error
      throw Object.assign(new Error('Cannot reach the Signal Discovery API bridge. Start the app with npm run dev.'), { name: 'ProviderError' })
    }
    let data
    try { data = await response.json() } catch { throw Object.assign(new Error('The Signal Discovery API bridge is unavailable. Start the app with npm run dev.'), { name: 'ProviderError' }) }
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
