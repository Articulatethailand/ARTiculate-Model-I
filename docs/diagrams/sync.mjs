// Copies each docs/diagrams/<name>.mmd into the developer guide, inside
// <pre class="mermaid" data-diagram="<name>">…</pre>, so the page works when opened
// straight from disk. Run after editing a diagram:
//   node docs/diagrams/sync.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const page = join(here, '..', 'developer-guide', 'index.html')
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
let html = readFileSync(page, 'utf8')
let count = 0
html = html.replace(/(<pre class="mermaid" data-diagram="([a-z0-9-]+)">)[\s\S]*?(<\/pre>)/g, (_, open, name, close) => {
  count += 1
  return `${open}\n${escape(readFileSync(join(here, `${name}.mmd`), 'utf8').trimEnd())}\n${close}`
})
writeFileSync(page, html)
console.log(`Updated ${count} diagram(s) in ${page}`)
