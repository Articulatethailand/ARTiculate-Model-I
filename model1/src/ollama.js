// small client for the local ollama server (https://github.com/ollama/ollama/blob/main/docs/api.md)

export function normaliseHost(value) {
  let host = String(value || '127.0.0.1:11434').trim()
  if (!/^https?:\/\//.test(host)) host = `http://${host}`
  // 0.0.0.0 means "listen everywhere" on the server side, but we need a real address to connect to
  return host.replace('://0.0.0.0', '://127.0.0.1').replace(/\/+$/, '')
}

function connectionError(base, path, error, timeoutMs) {
  if (error.name === 'AbortError') return Object.assign(new Error('Stopped'), { name: 'AbortError' })
  if (error.name === 'TimeoutError') return new Error(`Ollama did not finish within ${Math.round(timeoutMs / 1000)}s (${path})`)
  const code = error.cause?.code || ''
  if (code === 'ECONNREFUSED') return new Error(`Cannot reach Ollama at ${base}. Start the Ollama app or run "ollama serve".`)
  return new Error(`Request to Ollama at ${base}${path} failed: ${error.cause?.message || error.message}${code ? ` (${code})` : ''}`)
}

// browsers do not all let you loop over a response body directly, so read it chunk by chunk
async function* chunksOf(body) {
  if (!body.getReader) {
    yield* body
    return
  }
  const reader = body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    reader.releaseLock()
  }
}

// reads ollama's streamed reply (one json object per line) and joins it into one answer.
// streaming matters: node's fetch gives up if no data arrives for 5 minutes, and a long reply
// from a slow model can take longer than that when nothing is sent until the end
export async function readChatStream(body) {
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let final = null
  const handle = (line) => {
    if (!line.trim()) return
    const part = JSON.parse(line)
    if (part.error) throw new Error(`Ollama error: ${part.error}`)
    content += part.message?.content ?? ''
    if (part.done) final = part
  }
  for await (const chunk of chunksOf(body)) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    lines.forEach(handle)
  }
  handle(buffer + decoder.decode())
  if (!final) throw new Error('Ollama stream ended before the reply was complete')
  return { ...final, message: { role: 'assistant', content } }
}

export function createOllamaClient({ host = process.env.OLLAMA_HOST, timeoutMs = 30 * 60 * 1000, fetchImpl = fetch } = {}) {
  const base = normaliseHost(host)

  // stop is an optional AbortSignal so a run can be stopped part way through a reply
  async function send(method, path, body, stop) {
    const timeout = AbortSignal.timeout(timeoutMs)
    let response
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: stop ? AbortSignal.any([timeout, stop]) : timeout,
      })
    } catch (error) {
      throw connectionError(base, path, error, timeoutMs)
    }
    if (!response.ok) {
      const text = await response.text()
      if (response.status === 404 && body?.model) throw new Error(`Model "${body.model}" is not installed. Run: ollama pull ${body.model}`)
      throw new Error(`Ollama ${path} failed with ${response.status}: ${text.slice(0, 300)}`)
    }
    return response
  }

  async function call(method, path, body) {
    return (await send(method, path, body)).json()
  }

  return {
    host: base,
    version: () => call('GET', '/api/version'),
    tags: () => call('GET', '/api/tags'),
    show: (model) => call('POST', '/api/show', { model }),
    chat: async ({ model, messages, format, options, think, keepAlive = '15m', signal }) => {
      const path = '/api/chat'
      const response = await send('POST', path, {
        model,
        messages,
        format,
        options,
        stream: true,
        keep_alive: keepAlive,
        // only send "think" to models that support it, older ollama builds reject it otherwise
        ...(think === undefined ? {} : { think }),
      }, signal)
      try {
        return await readChatStream(response.body)
      } catch (error) {
        if (error.message.startsWith('Ollama')) throw error
        throw connectionError(base, path, error, timeoutMs)
      }
    },
  }
}
