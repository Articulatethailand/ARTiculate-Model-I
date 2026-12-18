// Draws numbered boxes onto a screenshot, so the annotations are part of the image.
//
// - Each box is measured from the live element (and everything inside it, so
//   overflowing text such as "Sign out" stays inside), padded by PAD pixels.
// - Each number sits outside its box, in the first spot that covers no text,
//   control, icon, other box or other number. If there is no free spot on the
//   screenshot, the number goes in the white margin with a short leader line.
// - A margin is added on every side, so nothing is cut off at the image edge.

const PAD = 6 // space between an element and its box
const MARGIN = 56 // white space around the screenshot
const RADIUS = 17 // number circle
const RING = 3 // white ring around the circle
const CLEAR = RADIUS + RING + 2 // how far a circle keeps from anything else
const COLOR = '#e4572e'
const BAND = 5 // half the outline width plus at least 3px of clear space to outside text

// The element's own box joined with every visible descendant and text run.
async function measure(locator) {
  return locator.evaluate((root) => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    const add = (r) => {
      if (!r.width || !r.height) return
      left = Math.min(left, r.left); top = Math.min(top, r.top)
      right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom)
    }
    add(root.getBoundingClientRect())
    // checkVisibility skips content that isn't drawn, such as a closed <details>.
    const shown = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    root.querySelectorAll('*').forEach((el) => { if (shown(el)) add(el.getBoundingClientRect()) })
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim() || !shown(walker.currentNode.parentElement)) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      for (const r of range.getClientRects()) add(r)
    }
    return { left, top, right, bottom }
  })
}

// Rectangles a number must not cover: text, form controls, buttons, images and icons.
async function obstacles(page) {
  return page.evaluate(() => {
    const rects = []
    const visible = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    const push = (r) => { if (r.width && r.height) rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }) }
    document.querySelectorAll('input, select, textarea, button, img, svg, video, iframe, canvas, [role="img"], .role-pill, .session-status-badge').forEach((el) => { if (visible(el)) push(el.getBoundingClientRect()) })
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (!node.textContent.trim() || !node.parentElement || !visible(node.parentElement)) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const r of range.getClientRects()) push(r)
    }
    return rects
  })
}

const hitsRect = (x, y, r, rect) => {
  const dx = Math.max(rect.left - x, 0, x - rect.right)
  const dy = Math.max(rect.top - y, 0, y - rect.bottom)
  return dx * dx + dy * dy < r * r
}

// Pads each element by PAD, but where two neighbours are closer than that,
// splits the gap so their outlines never overlap.
// Also pulls a side in when its outline would cross text outside the element.
function separate(raw, blockers) {
  const boxes = raw.map((r) => {
    // Anything mostly inside the element belongs to it; only outside content counts.
    const outside = blockers.filter((o) => { const cx = (o.left + o.right) / 2, cy = (o.top + o.bottom) / 2; return !(cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) })
    const crosses = (band) => outside.some((o) => o.left < band.right && band.left < o.right && o.top < band.bottom && band.top < o.bottom)
    const pad = (makeBand) => { for (let p = PAD; p >= 1; p--) if (!crosses(makeBand(p))) return p; return 1 }
    const left = pad((p) => ({ left: r.left - p - BAND, right: r.left - p + BAND, top: r.top - PAD, bottom: r.bottom + PAD }))
    const right = pad((p) => ({ left: r.right + p - BAND, right: r.right + p + BAND, top: r.top - PAD, bottom: r.bottom + PAD }))
    const top = pad((p) => ({ left: r.left - PAD, right: r.right + PAD, top: r.top - p - BAND, bottom: r.top - p + BAND }))
    const bottom = pad((p) => ({ left: r.left - PAD, right: r.right + PAD, top: r.bottom + p - BAND, bottom: r.bottom + p + BAND }))
    return { left: r.left - left, top: r.top - top, right: r.right + right, bottom: r.bottom + bottom }
  })
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  raw.forEach((a, i) => raw.forEach((b, j) => {
    if (j <= i || overlap(a, b) || !overlap(boxes[i], boxes[j])) return
    const split = (lowEnd, highStart, setLow, setHigh) => { const mid = (lowEnd + highStart) / 2; setLow(mid - 2); setHigh(mid + 2) }
    if (a.bottom <= b.top) split(a.bottom, b.top, (v) => { boxes[i].bottom = Math.min(boxes[i].bottom, v) }, (v) => { boxes[j].top = Math.max(boxes[j].top, v) })
    else if (b.bottom <= a.top) split(b.bottom, a.top, (v) => { boxes[j].bottom = Math.min(boxes[j].bottom, v) }, (v) => { boxes[i].top = Math.max(boxes[i].top, v) })
    else if (a.right <= b.left) split(a.right, b.left, (v) => { boxes[i].right = Math.min(boxes[i].right, v) }, (v) => { boxes[j].left = Math.max(boxes[j].left, v) })
    else split(b.right, a.left, (v) => { boxes[j].right = Math.min(boxes[j].right, v) }, (v) => { boxes[i].left = Math.max(boxes[i].left, v) })
  }))
  return boxes
}

// Picks a spot for each number. Boxes and obstacles are in screenshot pixels.
function place(boxes, blockers, width, height) {
  const placed = []
  const fits = (x, y, own) => {
    if (x - CLEAR < -MARGIN || x + CLEAR > width + MARGIN || y - CLEAR < -MARGIN || y + CLEAR > height + MARGIN) return false
    if (blockers.some((rect) => hitsRect(x, y, CLEAR, rect))) return false
    if (boxes.some((box, i) => hitsRect(x, y, i === own ? CLEAR - 1 : CLEAR, box))) return false
    return placed.every((p) => Math.hypot(p.x - x, p.y - y) >= 2 * CLEAR)
  }
  boxes.forEach((b, i) => {
    const d = CLEAR * 0.72 // on the diagonal just past a corner, touching nothing
    const side = CLEAR + 3
    const near = [
      [b.left - d, b.top - d], [b.left - side, b.top + CLEAR], [b.right + d, b.top - d], [b.right + side, b.top + CLEAR],
      [b.left - d, b.bottom + d], [b.right + d, b.bottom + d], [b.left + CLEAR, b.top - side], [b.left + CLEAR, b.bottom + side],
      [b.left - side, (b.top + b.bottom) / 2], [b.right + side, (b.top + b.bottom) / 2],
    ]
    let spot = near.find(([x, y]) => fits(x, y, i))
    let leader = false
    if (!spot) {
      // In the margin, level with the box, joined to it by a short line.
      const clampY = (y) => Math.min(Math.max(y, -MARGIN + CLEAR), height + MARGIN - CLEAR)
      const clampX = (x) => Math.min(Math.max(x, -MARGIN + CLEAR), width + MARGIN - CLEAR)
      const far = [
        [-MARGIN / 2, clampY(b.top + CLEAR)], [width + MARGIN / 2, clampY(b.top + CLEAR)],
        [clampX(b.left + CLEAR), -MARGIN / 2], [clampX(b.left + CLEAR), height + MARGIN / 2],
      ]
      spot = far.find(([x, y]) => fits(x, y, i))
      leader = true
    }
    if (!spot) throw new Error(`No room for marker ${i + 1}`)
    placed.push({ x: spot[0], y: spot[1], leader })
  })
  return placed
}

// Saves `${name}-annotated.png`. The clean screenshot must already be on the page.
export async function annotate(page, { items, height, file }) {
  const width = page.viewportSize().width
  const raw = []
  for (const locator of items) raw.push(await measure(locator))
  const bottom = Math.max(...raw.map((r) => r.bottom)) + PAD + 2
  const h = Math.min(page.viewportSize().height, Math.max(height, Math.ceil(bottom)))
  const blockers = (await obstacles(page)).filter((r) => r.bottom > -MARGIN && r.top < h + MARGIN)
  const boxes = separate(raw, blockers)
  const spots = place(boxes, blockers, width, h)
  const image = (await page.screenshot({ clip: { x: 0, y: 0, width, height: h } })).toString('base64')

  const canvasPage = await page.context().browser().newPage({ viewport: { width: width + 2 * MARGIN, height: h + 2 * MARGIN } })
  const png = await canvasPage.evaluate(async ({ image, boxes, spots, width, h, MARGIN, RADIUS, RING, COLOR }) => {
    const img = new Image()
    await new Promise((resolve) => { img.onload = resolve; img.src = `data:image/png;base64,${image}` })
    const canvas = document.createElement('canvas')
    canvas.width = width + 2 * MARGIN
    canvas.height = h + 2 * MARGIN
    const g = canvas.getContext('2d')
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(img, MARGIN, MARGIN)
    g.strokeStyle = '#d5dae3'
    g.lineWidth = 1
    g.strokeRect(MARGIN - 0.5, MARGIN - 0.5, width + 1, h + 1)
    g.translate(MARGIN, MARGIN)
    boxes.forEach((b, i) => {
      g.strokeStyle = COLOR
      g.lineWidth = 3
      g.beginPath()
      g.roundRect(b.left, b.top, b.right - b.left, b.bottom - b.top, 7)
      g.stroke()
      const s = spots[i]
      if (s.leader) {
        const x = Math.min(Math.max(s.x, b.left), b.right), y = Math.min(Math.max(s.y, b.top), b.bottom)
        g.lineWidth = 2
        g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(x, y); g.stroke()
      }
    })
    spots.forEach((s, i) => {
      g.beginPath(); g.arc(s.x, s.y, RADIUS + RING, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill()
      g.beginPath(); g.arc(s.x, s.y, RADIUS, 0, Math.PI * 2); g.fillStyle = COLOR; g.fill()
      g.fillStyle = '#ffffff'
      g.font = '700 18px system-ui, -apple-system, Segoe UI, sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(String(i + 1), s.x, s.y + 1)
    })
    return canvas.toDataURL('image/png').split(',')[1]
  }, { image, boxes, spots, width, h, MARGIN, RADIUS, RING, COLOR })
  await canvasPage.close()
  const { writeFile } = await import('node:fs/promises')
  await writeFile(file, Buffer.from(png, 'base64'))
  return { width: width + 2 * MARGIN, height: h + 2 * MARGIN, spots }
}
