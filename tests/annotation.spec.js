import { test, expect } from '@playwright/test'

import { firstRecording, secondRecording, openPreview, savedSession, attachSyntheticVideo, blockExternalRequests, openEditedPreview, originalObservation, editedObservation } from './helpers/preview.js'

test('reload protects changes and supports cancel, save, and explicit discard', async ({ page }) => {
  const observation = await openEditedPreview(page)
  await page.getByRole('button', { name: /^Reload/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(observation).toHaveValue(editedObservation)

  await page.getByRole('button', { name: /^Reload/ }).click()
  await dialog.getByRole('button', { name: 'Save and continue' }).click()
  await expect(dialog).toBeHidden()
  await expect(observation).toHaveValue(editedObservation)
  expect((await savedSession(page)).notes[0].text).toBe(editedObservation)

  await observation.fill('A change to discard.')
  await page.getByRole('button', { name: /^Reload/ }).click()
  await dialog.getByRole('button', { name: 'Discard changes' }).click()
  await expect(observation).toHaveValue(editedObservation)
})

test('recording switch preserves changes when cancelled and saves before switching', async ({ page }) => {
  const observation = await openEditedPreview(page)
  const recording = page.getByRole('combobox', { name: 'Recording', exact: true })
  await recording.selectOption(secondRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(recording).toHaveValue(firstRecording)
  await expect(observation).toHaveValue(editedObservation)
  await recording.selectOption(secondRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Save and continue' }).click()
  await expect(recording).toHaveValue(secondRecording)
  expect((await savedSession(page)).notes[0].text).toBe(editedObservation)
})

test('changing preview role warns before discarding and stops warning after a successful save', async ({ page }) => {
  await openEditedPreview(page)
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible()
  await expect(page.getByLabel('Preview as', { exact: true })).toHaveValue('expert_facilitator')
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  let prompted = false
  page.once('dialog', dialog => { prompted = true; return dialog.dismiss() })
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await expect(page.getByRole('heading', { name: 'Review', exact: true, level: 1 })).toBeVisible()
  expect(prompted).toBe(false)
})

test('changing preview role discards changes only after explicit confirmation', async ({ page }) => {
  await openEditedPreview(page)
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await expect(page.getByRole('heading', { name: 'Review', exact: true, level: 1 })).toBeVisible()
  expect((await savedSession(page)).notes[0].text).toBe(originalObservation)
})

test('a researcher starts on Review without opening the facilitator workspace', async ({ page }) => {
  await blockExternalRequests(page)
  await page.goto('/tests/fixtures/researcher.html')
  await expect(page.getByRole('heading', { name: 'Review', exact: true, level: 1 })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Recording', exact: true })).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeHidden()
})

test('a failed preview recording save shows an error and allows retry', async ({ page }) => {
  await openPreview(page)
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await page.getByRole('button', { name: /^Add recording/ }).click()
  await page.getByLabel('Recording ID', { exact: true }).fill('SYNTHETIC-RETRY-001')
  await page.getByLabel('Display name', { exact: true }).fill('Synthetic retry check')
  await page.getByLabel('YouTube link', { exact: true }).fill('https://youtu.be/dQw4w9WgXcQ')
  await page.evaluate(() => {
    window.originalRecordingWrite = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'articulate-preview-recordings') throw new DOMException('Synthetic storage quota failure', 'QuotaExceededError')
      return window.originalRecordingWrite.call(this, key, value)
    }
  })
  await page.locator('form').getByRole('button', { name: /^Add recording/ }).click()
  await expect(page.getByRole('alert')).toContainText('Synthetic storage quota failure')
  await expect(page.getByLabel('Recording ID', { exact: true })).toBeEnabled()
  await expect(page.getByLabel('Recording ID', { exact: true })).toHaveValue('SYNTHETIC-RETRY-001')
  await expect(page.getByRole('button', { name: /Try again/ })).toBeEnabled()
  expect(await page.evaluate(() => localStorage.getItem('articulate-preview-recordings'))).toBeNull()
  await page.evaluate(() => { Storage.prototype.setItem = window.originalRecordingWrite })
  await page.getByRole('button', { name: /Try again/ }).click()
  await expect(page.locator('form')).toBeHidden()
  await expect(page.getByText('SYNTHETIC-RETRY-001', { exact: true })).toBeVisible()
})

test('browser refresh warns about unsaved changes and preserves them when cancelled', async ({ page }) => {
  await openEditedPreview(page)
  const dialogPromise = page.waitForEvent('dialog')
  await page.evaluate(() => { setTimeout(() => window.location.reload(), 0) })
  const dialog = await dialogPromise
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await expect(page.getByRole('textbox', { name: 'Observation at 00:12', exact: true })).toHaveValue(editedObservation)
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await page.reload()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(firstRecording)
  await expect(page.getByRole('textbox', { name: 'Observation at 00:12', exact: true })).toHaveValue(editedObservation)
})

test('unfinished note cannot be omitted from a save or overwritten by another capture', async ({ page }) => {
  await openPreview(page)
  await attachSyntheticVideo(page)
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  const capture = page.getByRole('button', { name: /Add note at current time/ })
  await capture.click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('An independent synthetic observation.')
  await expect(capture).toBeDisabled()
  await expect(page.locator('.save-state')).toHaveText('Unsaved changes')

  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.getByRole('alert')).toContainText('Add or cancel the unfinished observation')
  expect((await savedSession(page)).notes).toHaveLength(0)
  await expect(composer.getByRole('textbox')).toHaveValue('An independent synthetic observation.')

  await page.getByRole('button', { name: /^Reload\b/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(composer.getByRole('textbox')).toHaveValue('An independent synthetic observation.')
  const leavePrompt = page.waitForEvent('dialog')
  await page.evaluate(() => { setTimeout(() => window.location.reload(), 0) })
  const leaveDialog = await leavePrompt
  expect(leaveDialog.type()).toBe('beforeunload')
  await leaveDialog.dismiss()
  await expect(composer.getByRole('textbox')).toHaveValue('An independent synthetic observation.')

  await composer.getByRole('button', { name: /Add note/, exact: false }).click()
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  const saved = await savedSession(page)
  expect(saved.notes).toHaveLength(1)
  expect(saved.notes[0].text).toBe('An independent synthetic observation.')
  expect(saved.notes[0].timestampSeconds).toBeGreaterThanOrEqual(0)
  await page.getByRole('button', { name: /^Reload\b/ }).click()
  await expect(page.getByLabel(/Observation at/)).toHaveValue(saved.notes[0].text)
})

test('cancelled unfinished note is not saved and clears its dirty warning', async ({ page }) => {
  await openPreview(page)
  await attachSyntheticVideo(page)
  await page.getByRole('button', { name: /Save notes/ }).click()
  await page.getByRole('button', { name: /Add note at current time/ }).click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('Deliberately cancelled synthetic draft.')
  await page.getByRole('button', { name: /Save notes/ }).click()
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
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Save failed')
  await expect(page.getByRole('alert')).toContainText('Your observations are still open')
  await expect(page.getByRole('button', { name: /Save notes/ })).toBeEnabled()
  await expect(page.getByLabel(/Observation at/)).toHaveValue('Keep this observation after storage failure.')
  expect(await savedSession(page)).toBeNull()

  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(secondRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Save and continue' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Recording', exact: true })).toHaveValue(firstRecording)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageWrite })
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  expect((await savedSession(page)).notes[0].text).toBe('Keep this observation after storage failure.')
  await page.getByRole('button', { name: /^Reload\b/ }).click()
  await expect(page.getByLabel(/Observation at/)).toHaveValue('Keep this observation after storage failure.')
})

test('a failed shared session load shows its error and retries the selected recording', async ({ page }) => {
  await blockExternalRequests(page)
  await page.route('**/src/lib/supabaseClient.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: [
      "export const supabaseConfigured = false, supabaseUrl = '', supabaseAnonKey = '', VIDEO_BUCKET = 'trusted-advisor-videos';",
      "export const supabase = { from(table) {",
      "  const query = { select() { return query }, eq() { return query },",
      "    order() { return Promise.resolve({ data: [{ id: 'synthetic-only-recording', recording_code: 'SYNTHETIC-ONLY', video_status: 'ready' }], error: null }) },",
      "    maybeSingle() {",
      "      window.syntheticSessionReads = (window.syntheticSessionReads || 0) + 1;",
      "      return Promise.resolve({ data: null, error: window.syntheticSessionReads === 1 ? { message: 'Synthetic temporary connection failure' } : null });",
      "    }",
      "  }; return query;",
      "} };",
    ].join('\n'),
  }))
  await page.goto('/tests/fixtures/shared-facilitator.html')
  const workspace = page.locator('#shared-facilitator')
  const recording = workspace.getByRole('combobox', { name: 'Recording', exact: true })
  await recording.selectOption('synthetic-only-recording')
  await expect(workspace.getByRole('alert')).toContainText('Synthetic temporary connection failure')
  await expect(recording).toHaveValue('synthetic-only-recording')
  await workspace.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(workspace.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible()
  await expect(workspace.getByRole('alert')).toBeHidden()
  await expect(workspace.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.syntheticSessionReads)).toBe(2)
})
