import { expect } from '@playwright/test'

export const firstRecording = 'demo-recording-001'
export const secondRecording = 'demo-recording-002'
export const storageKey = `articulate-preview-session-${firstRecording}`

export async function blockExternalRequests(page) {
  // This suite uses synthetic local data only. Block all non-local requests.
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort()
  })
}

export async function openPreview(page, { expectSession = true } = {}) {
  await blockExternalRequests(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Preview facilitator workflow locally/ }).click()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(firstRecording)
  if (expectSession) await expect(page.getByRole('heading', { name: 'Facilitator observations' })).toBeVisible()
}

export async function savedSession(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey)
}

export async function attachSyntheticVideo(page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const context = canvas.getContext('2d')
    const stream = canvas.captureStream(10)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    const chunks = []
    recorder.ondataavailable = event => chunks.push(event.data)
    const stopped = new Promise(resolve => { recorder.onstop = resolve })
    recorder.start()
    for (let i = 0; i < 5; i++) {
      context.fillStyle = i % 2 ? '#223344' : '#445566'
      context.fillRect(0, 0, canvas.width, canvas.height)
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    recorder.stop()
    await stopped
    stream.getTracks().forEach(track => track.stop())
    return Array.from(new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer()))
  })
  await page.locator('input[type="file"]').setInputFiles({ name: 'synthetic.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) })
  await expect.poll(() => page.locator('video').evaluate(video => video.readyState)).toBeGreaterThanOrEqual(2)
}
