import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('the bundled synthetic result can be viewed and downloaded without an API key', async ({ page }) => {
  let analysesStarted = 0
  await page.route('**/api/signal-discovery/**', async (route) => {
    if (route.request().method() === 'POST') analysesStarted += 1
    await route.fulfill({ status: 503, json: { error: 'No API key configured' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('button', { name: /Example result.*52 synthetic notes/ })).toBeVisible()
  await expect(page.getByText('No API key is needed to view or download it.')).toBeVisible()
  await expect(page.getByText('It was generated before the second pass was removed.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: /Download for Model 2 \(44\)/ })).toBeEnabled()
  const fastNote = page.locator('.sd-review-item').filter({ hasText: 'Spoke very fast throughout, hard to follow even for me.' })
  await expect(fastNote.getByText('No catalogue match; a new behaviour was identified.')).toBeVisible()
  await expect(fastNote.getByText('Behaviour: Present')).toBeVisible()
  await expect(fastNote.getByText('Facilitator’s view: Negative')).toBeVisible()
  await expect(fastNote.getByText('Manually labelled for this synthetic example')).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /Download for Model 2 \(44\)/ }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^signal_catalogue_.*\.json$/)
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'))
  const observations = exported.categories.flatMap((category) => category.signals.flatMap((signal) => signal.evidence_observations || []))
  expect(observations).toContainEqual(expect.objectContaining({ note_id: 'fake-note-034', source_type: 'new_behaviour', occurrence: 'present', facilitator_view: 'negative', interpretation_source: 'manual_example' }))
  expect(JSON.stringify(observations)).not.toContain('Spoke very fast throughout, hard to follow even for me.')
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(page.getByRole('button', { name: /Download for Model 2 \(0\)/ })).toBeDisabled()
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('button', { name: /Download for Model 2 \(0\)/ })).toBeDisabled()
  expect(analysesStarted).toBe(0)
})
