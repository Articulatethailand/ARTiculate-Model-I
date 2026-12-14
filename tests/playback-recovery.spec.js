import { test, expect } from '@playwright/test'
import { firstRecording, secondRecording, storageKey, openPreview, savedSession, attachSyntheticVideo, blockExternalRequests } from './helpers/preview.js'

function syntheticSession(recordingId = firstRecording) {
  return {
    id: `session-${recordingId}`, recordingId,
    recordingCode: recordingId === firstRecording ? 'TA-DEMO-001' : 'TA-DEMO-002',
    facilitatorId: 'preview-facilitator', status: 'draft', videoFilename: '',
    createdAt: null, serverUpdatedAt: null,
    notes: [{ id: `note-${recordingId}`, timestampSeconds: 12.345, text: '  Preserve this synthetic observation\nexactly as written.  ' }],
  }
}

async function seedPreview(page, raw, other = null) {
  await page.addInitScript(({ key, raw, otherKey, other }) => {
    localStorage.setItem(key, raw)
    if (other !== null) localStorage.setItem(otherKey, other)
  }, { key: storageKey, raw, otherKey: `articulate-preview-session-${secondRecording}`, other })
}

test('failed external playback shows an error and retries the media request', async ({ page }) => {
  await blockExternalRequests(page)
  let requests = 0
  await page.route('**/synthetic-external.webm', route => {
    requests++
    return route.fulfill({ status: 404, contentType: 'text/plain', headers: { 'cache-control': 'no-store' }, body: 'Synthetic unavailable video' })
  })
  await page.addInitScript(() => localStorage.setItem('articulate-preview-recordings', JSON.stringify([{
    id: 'preview-external', recording_code: 'SYNTHETIC-EXTERNAL', display_name: 'Synthetic external playback',
    external_video_url: `${location.origin}/synthetic-external.webm`, video_status: 'ready',
  }])))
  await page.goto('/')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('preview-external')
  await expect(page.getByRole('alert')).toContainText('This video link could not be played')
  await expect(page.getByRole('button', { name: /Add note at current time/ })).toBeDisabled()
  const previousRequests = requests
  await page.getByRole('button', { name: 'Retry playback', exact: true }).click()
  await expect.poll(() => requests).toBeGreaterThan(previousRequests)
  await expect(page.getByRole('alert')).toContainText('This video link could not be played')
})

test('invalid video cannot produce a timestamp, and valid replacement restores capture', async ({ page }) => {
  await openPreview(page)
  const capture = page.getByRole('button', { name: /Add note at current time/ })
  await expect(capture).toBeDisabled()
  const invalidVideo = { name: 'unplayable-synthetic.webm', mimeType: 'video/webm', buffer: Buffer.from('Synthetic invalid media.') }
  await page.locator('input[type="file"]').setInputFiles(invalidVideo)
  await expect(page.getByRole('alert')).toContainText('Playback unavailable')
  await expect(capture).toBeDisabled()
  await expect(page.getByRole('region', { name: 'New observation' })).toBeHidden()

  await attachSyntheticVideo(page)
  await expect(page.getByRole('alert')).toBeHidden()
  await expect(capture).toBeEnabled()
  await capture.click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await expect(composer.locator('.captured-time')).toHaveText('00:00')
  await composer.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.locator('input[type="file"]').setInputFiles(invalidVideo)
  await expect(page.getByRole('alert')).toContainText('Playback unavailable')
  await expect(capture).toBeDisabled()
})

test('capture resumes after seeking and saves the actual playback timestamp', async ({ page }) => {
  await openPreview(page)
  await attachSyntheticVideo(page)
  await page.locator('video').evaluate(video => { video.currentTime = 0.2 })
  const capture = page.getByRole('button', { name: /Add note at current time/ })
  await expect.poll(() => page.locator('video').evaluate(video => video.seeking)).toBe(false)
  await expect(capture).toBeEnabled()
  await capture.click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('Synthetic timestamp check.')
  await composer.getByRole('button', { name: /Add note/ }).click()
  await page.getByRole('button', { name: /Save notes/ }).click()
  const saved = await savedSession(page)
  expect(saved.notes[0].timestampSeconds).toBeCloseTo(0.2, 2)
  expect(saved.notes[0].text).toBe('Synthetic timestamp check.')
})

test('damaged preview stays intact until a scoped reset is explicitly confirmed', async ({ page }) => {
  const damaged = '{unreadable'
  const other = JSON.stringify(syntheticSession(secondRecording))
  await seedPreview(page, damaged, other)
  await openPreview(page, { expectSession: false })
  const recovery = page.getByRole('region', { name: 'Local preview recovery' })
  await expect(recovery.getByRole('alert')).toContainText('not readable')
  await expect(page.getByRole('combobox', { name: 'Recording', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: /Opening/ })).toBeHidden()
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(damaged)
  await recovery.getByRole('button', { name: 'Retry opening preview' }).click()
  await expect(recovery).toBeVisible()
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(damaged)

  const resetTrigger = recovery.getByRole('button', { name: 'Reset saved local preview…' })
  await resetTrigger.click()
  const dialog = page.getByRole('dialog', { name: 'Reset this recording’s saved preview?' })
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  const reset = dialog.getByRole('button', { name: 'Reset local preview', exact: true })
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(reset).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(resetTrigger).toBeFocused()
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(damaged)

  await resetTrigger.click()
  await cancel.click()
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(damaged)
  await resetTrigger.click()
  await reset.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Facilitator observations' })).toBeVisible()
  await expect(page.locator('.notes-empty')).toBeVisible()
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull()
  expect(await page.evaluate(key => localStorage.getItem(key), `articulate-preview-session-${secondRecording}`)).toBe(other)
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(secondRecording)
  await expect(page.getByLabel(/Observation at/)).toHaveValue(syntheticSession(secondRecording).notes[0].text)
})

test('unsupported saved shape can be retried after repair without losing note text or precision', async ({ page }) => {
  const valid = syntheticSession()
  await seedPreview(page, JSON.stringify({ ...valid, notes: 'unsupported' }))
  await openPreview(page, { expectSession: false })
  const recovery = page.getByRole('region', { name: 'Local preview recovery' })
  await expect(recovery.getByRole('alert')).toContainText('unsupported format')
  await page.evaluate(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), { key: storageKey, session: valid })
  await recovery.getByRole('button', { name: 'Retry opening preview' }).click()
  await expect(recovery).toBeHidden()
  await expect(page.getByLabel(/Observation at/)).toHaveValue(valid.notes[0].text)
  expect((await savedSession(page)).notes[0].timestampSeconds).toBe(12.345)
  await expect(page.locator('.save-state')).toHaveText('Saved')
})

test('storage access failure exits loading and can be retried without resetting saved work', async ({ page }) => {
  const valid = syntheticSession()
  await seedPreview(page, JSON.stringify(valid))
  await page.addInitScript(key => {
    window.originalPreviewRead = Storage.prototype.getItem
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new DOMException('Synthetic access failure', 'SecurityError')
      return window.originalPreviewRead.call(this, name)
    }
  }, storageKey)
  await openPreview(page, { expectSession: false })
  const recovery = page.getByRole('region', { name: 'Local preview recovery' })
  await expect(recovery.getByRole('alert')).toContainText('Browser storage is unavailable')
  await expect(page.getByRole('combobox', { name: 'Recording', exact: true })).toBeEnabled()
  await page.evaluate(() => { Storage.prototype.getItem = window.originalPreviewRead })
  expect(await savedSession(page)).toEqual(valid)
  await recovery.getByRole('button', { name: 'Retry opening preview' }).click()
  await expect(page.getByLabel(/Observation at/)).toHaveValue(valid.notes[0].text)
})

test('failed reset stays in the dialog and preserves the damaged data', async ({ page }) => {
  const damaged = '{unreadable'
  await seedPreview(page, damaged)
  await openPreview(page, { expectSession: false })
  await page.evaluate(() => {
    Storage.prototype.removeItem = function () { throw new DOMException('Synthetic reset failure', 'SecurityError') }
  })
  const trigger = page.getByRole('button', { name: 'Reset saved local preview…' })
  await trigger.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Reset local preview', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('could not be reset')
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(damaged)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})

test('unsaved-changes dialog keeps keyboard focus inside and restores its trigger', async ({ page }) => {
  await openPreview(page)
  await page.getByLabel('Session status', { exact: true }).selectOption('completed')
  const trigger = page.getByRole('button', { name: /^Reload\b/ })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Save before continuing?' })
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  const save = dialog.getByRole('button', { name: 'Save and continue' })
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(save).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Discard changes' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(page.getByLabel('Session status', { exact: true })).toHaveValue('completed')

  const recording = page.getByRole('combobox', { name: 'Recording', exact: true })
  await recording.focus()
  await recording.selectOption(secondRecording)
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(recording).toBeFocused()
  await expect(recording).toHaveValue(firstRecording)
})
