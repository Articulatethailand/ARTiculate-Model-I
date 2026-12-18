import { cpSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { soclaasMiddleware } from './server/soclaas.js'

// Publishes the guides with the site: /user-guide/ and /developer-guide/.
// Both load their shared styles, script and logo from ../assets/ (docs/assets),
// which is copied next to Vite's own hashed files in dist/assets.
const guideFolders = [
  ['docs/user-guide', 'dist/user-guide'],
  ['docs/developer-guide', 'dist/developer-guide'],
  ['docs/assets', 'dist/assets'],
]

const userGuidePlugin = {
  name: 'copy-user-guide',
  closeBundle() {
    for (const [from, to] of guideFolders) {
      const source = resolve(process.cwd(), from)
      if (existsSync(source)) cpSync(source, resolve(process.cwd(), to), { recursive: true })
    }
  },
}

// Only the dedicated local launcher enables this service; production static builds do not proxy it.
export default defineConfig(() => {
  const token = process.env.MODEL2_LOCAL_TOKEN
  const port = process.env.MODEL2_LOCAL_PORT || '8765'
  return { optimizeDeps: { include: ['xlsx/xlsx.mjs'] }, plugins: [userGuidePlugin, { name: 'signal-discovery-soclaas', configureServer(server) { server.middlewares.use(soclaasMiddleware) }, configurePreviewServer(server) { server.middlewares.use(soclaasMiddleware) } }], server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/model1/output/**'] }, host: '127.0.0.1', ...(token ? { cors: false } : {}), ...(token ? { proxy: {
    '/model2-api': { target: `http://127.0.0.1:${port}`, configure(proxy) {
      proxy.on('proxyReq', (proxyReq, req) => {
        proxyReq.removeHeader('X-Local-Model2-Token')
        // Browser cross-origin requests cannot obtain the internal token.
        const origin = req.headers.origin
        const host = req.headers.host
        if (req.method === 'POST' && origin === `http://${host}` && ['127.0.0.1:5173','localhost:5173'].includes(host)) proxyReq.setHeader('X-Local-Model2-Token', token)
      })
    } }
  } } : {}) } }
})
