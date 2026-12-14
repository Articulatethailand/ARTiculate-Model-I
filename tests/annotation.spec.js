import { test, expect } from '@playwright/test'

const firstRecording = 'demo-recording-001'
const secondRecording = 'demo-recording-002'
const storageKey = `articulate-preview-session-${firstRecording}`

async function blockExternalRequests(page) {
  // This suite uses synthetic local data only. Block all non-local requests.
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort()
  })
}

async function openPreview(page) {
  await blockExternalRequests(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Preview facilitator workflow locally/ }).click()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(firstRecording)
  await expect(page.getByRole('heading', { name: 'Facilitator observations' })).toBeVisible()
}

async function savedSession(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey)
}

async function attachSyntheticVideo(page) {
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

test('reload protects changes and supports cancel, save, and explicit discard', async ({ page }) => {
  await openPreview(page)
  const status = page.getByLabel('Session status', { exact: true })
  await status.selectOption('completed')
  await page.getByRole('button', { name: /Reload session/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(status).toHaveValue('completed')

  await page.getByRole('button', { name: /Reload session/ }).click()
  await dialog.getByRole('button', { name: 'Save and continue' }).click()
  await expect(dialog).toBeHidden()
  await expect(status).toHaveValue('completed')
  expect((await savedSession(page)).status).toBe('completed')

  await status.selectOption('draft')
  await page.getByRole('button', { name: /Reload session/ }).click()
  await dialog.getByRole('button', { name: 'Discard changes' }).click()
  await expect(status).toHaveValue('completed')
})

test('recording switch preserves changes when cancelled and saves before switching', async ({ page }) => {
  await openPreview(page)
  await page.getByLabel('Session status', { exact: true }).selectOption('completed')
  const recording = page.getByRole('combobox', { name: 'Recording', exact: true })
  await recording.selectOption(secondRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(recording).toHaveValue(firstRecording)
  await recording.selectOption(secondRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Save and continue' }).click()
  await expect(recording).toHaveValue(secondRecording)
  expect((await savedSession(page)).status).toBe('completed')
})

test('exit warns before discarding and stops warning after a successful save', async ({ page }) => {
  await openPreview(page)
  await page.getByLabel('Session status', { exact: true }).selectOption('completed')
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Exit preview' }).click()
  await expect(page.getByRole('heading', { name: 'Facilitator observations' })).toBeVisible()
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  let prompted = false
  page.once('dialog', dialog => { prompted = true; return dialog.dismiss() })
  await page.getByRole('button', { name: 'Exit preview' }).click()
  await expect(page.getByRole('button', { name: /Preview facilitator workflow locally/ })).toBeVisible()
  expect(prompted).toBe(false)
})

test('exit discards changes only after explicit confirmation', async ({ page }) => {
  await openPreview(page)
  await page.getByLabel('Session status', { exact: true }).selectOption('completed')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Exit preview' }).click()
  await expect(page.getByRole('button', { name: /Preview facilitator workflow locally/ })).toBeVisible()
  expect(await savedSession(page)).toBeNull()
})

test('dashboard navigation warns and preserves the annotation when cancelled', async ({ page }) => {
  await blockExternalRequests(page)
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(firstRecording)
  await page.getByLabel('Session status', { exact: true }).selectOption('completed')
  const prompt = page.waitForEvent('dialog')
  const navigation = page.getByRole('button', { name: 'Researcher dashboard' }).click()
  const dialog = await prompt
  expect(dialog.type()).toBe('confirm')
  await dialog.dismiss()
  await navigation
  await expect(page.getByRole('heading', { name: 'Facilitator observations' })).toBeVisible()
  await expect(page.getByLabel('Session status', { exact: true })).toHaveValue('completed')
  await expect(page.locator('.save-state')).toHaveText('Unsaved changes')
})

test('browser refresh warns about unsaved changes and preserves them when cancelled', async ({ page }) => {
  await openPreview(page)
  await page.getByLabel('Session status', { exact: true }).selectOption('completed')
  const dialogPromise = page.waitForEvent('dialog')
  await page.evaluate(() => { setTimeout(() => window.location.reload(), 0) })
  const dialog = await dialogPromise
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await expect(page.getByLabel('Session status', { exact: true })).toHaveValue('completed')
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await page.reload()
  await page.getByRole('button', { name: /Preview facilitator workflow locally/ }).click()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(firstRecording)
  await expect(page.getByLabel('Session status', { exact: true })).toHaveValue('completed')
})

test('unfinished note cannot be omitted from a save or overwritten by another capture', async ({ page }) => {
  await openPreview(page)
  await attachSyntheticVideo(page)
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  const capture = page.getByRole('button', { name: /Add note at current time/ })
  await capture.click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('An independent synthetic observation.')
  await expect(capture).toBeDisabled()
  await expect(page.locator('.save-state')).toHaveText('Unsaved changes')

  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.getByRole('alert')).toContainText('Add or cancel the unfinished observation')
  expect((await savedSession(page)).notes).toHaveLength(0)
  await expect(composer.getByRole('textbox')).toHaveValue('An independent synthetic observation.')

  await page.getByRole('button', { name: /Reload session/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(composer.getByRole('textbox')).toHaveValue('An independent synthetic observation.')
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Exit preview' }).click()
  await expect(composer).toBeVisible()

  await composer.getByRole('button', { name: /Add note/, exact: false }).click()
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  const saved = await savedSession(page)
  expect(saved.notes).toHaveLength(1)
  expect(saved.notes[0].text).toBe('An independent synthetic observation.')
  expect(saved.notes[0].timestampSeconds).toBeGreaterThanOrEqual(0)
  await page.getByRole('button', { name: /Reload session/ }).click()
  await expect(page.getByLabel(/Observation at/)).toHaveValue(saved.notes[0].text)
})

test('cancelled unfinished note is not saved and clears its dirty warning', async ({ page }) => {
  await openPreview(page)
  await attachSyntheticVideo(page)
  await page.getByRole('button', { name: /Save session/ }).click()
  await page.getByRole('button', { name: /Add note at current time/ }).click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('Deliberately cancelled synthetic draft.')
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.getByRole('alert')).toContainText('Add or cancel the unfinished observation')
  await composer.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(composer).toBeHidden()
  await expect(page.getByRole('alert')).toBeHidden()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await expect(page.getByRole('button', { name: /Add note at current time/ })).toBeEnabled()
  expect((await savedSession(page)).notes).toHaveLength(0)
})

test('failed local save retains observations, blocks save-and-switch, and can be retried', async ({ page }) => {
  await openPreview(page)
  await attachSyntheticVideo(page)
  await page.getByRole('button', { name: /Add note at current time/ }).click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('Keep this observation after storage failure.')
  await composer.getByRole('button', { name: /Add note/ }).click()
  await page.evaluate(() => {
    window.originalStorageWrite = Storage.prototype.setItem
    Storage.prototype.setItem = function () { throw new DOMException('Synthetic quota failure', 'QuotaExceededError') }
  })
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Save failed')
  await expect(page.getByRole('alert')).toContainText('Your observations are still open')
  await expect(page.getByRole('button', { name: /Save session/ })).toBeEnabled()
  await expect(page.getByLabel(/Observation at/)).toHaveValue('Keep this observation after storage failure.')
  expect(await savedSession(page)).toBeNull()

  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(secondRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Save and continue' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Recording', exact: true })).toHaveValue(firstRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageWrite })
  await page.getByRole('button', { name: /Save session/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  expect((await savedSession(page)).notes[0].text).toBe('Keep this observation after storage failure.')
  await page.getByRole('button', { name: /Reload session/ }).click()
  await expect(page.getByLabel(/Observation at/)).toHaveValue('Keep this observation after storage failure.')
})
