import { test, expect } from '@playwright/test'
import { openPreview, openEditedPreview, savedSession, storageKey, firstRecording, editedObservation } from './helpers/preview.js'

const quickAutosave = (page) => page.addInitScript(() => { window.__ARTICULATE_AUTOSAVE_MS__ = 150 })

test('edited notes save automatically without clicking Save notes', async ({ page }) => {
  await quickAutosave(page)
  const observation = await openEditedPreview(page)
  await expect(page.locator('.save-state')).toHaveText('Saved')
  expect((await savedSession(page)).notes[0].text).toBe(editedObservation)

  // Typing stays possible, and a later edit is saved too.
  await observation.fill('Second edit.')
  await expect(observation).toBeEditable()
  await expect.poll(async () => (await savedSession(page)).notes[0].text).toBe('Second edit.')
  await expect(page.locator('.save-state')).toHaveText('Saved')

  // Leaving no longer asks about unsaved work.
  let prompted = false
  page.on('dialog', dialog => { prompted = true; return dialog.dismiss() })
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await expect(page.getByRole('heading', { name: 'Review', exact: true, level: 1 })).toBeVisible()
  expect(prompted).toBe(false)
})

test('a deleted note is saved automatically', async ({ page }) => {
  await quickAutosave(page)
  await openEditedPreview(page)
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await page.getByRole('button', { name: 'Delete note at 00:12' }).click()
  await expect.poll(async () => (await savedSession(page)).notes.length).toBe(0)
  await expect(page.locator('.save-state')).toHaveText('Saved')
})

test('the most recently written note is listed first', async ({ page }) => {
  await page.addInitScript(({ key, recordingId }) => {
    localStorage.setItem(key, JSON.stringify({
      id: 'synthetic-order-session', recordingId, recordingCode: 'TA-DEMO-001',
      facilitatorId: 'preview-facilitator', status: 'draft', videoFilename: '',
      notes: [
        { id: 'note-old', timestampSeconds: 50, text: 'Written first, later in the video.', createdAt: '2026-12-01T10:00:00.000Z' },
        { id: 'note-new', timestampSeconds: 12, text: 'Written last, earlier in the video.', createdAt: '2026-12-01T11:00:00.000Z' },
        { id: 'note-mid', timestampSeconds: 30, text: 'Written second.', createdAt: '2026-12-01T10:30:00.000Z' },
      ],
    }))
  }, { key: storageKey, recordingId: firstRecording })
  await openPreview(page)
  await expect(page.locator('.ws-log textarea')).toHaveText(['Written last, earlier in the video.', 'Written second.', 'Written first, later in the video.'])
})
