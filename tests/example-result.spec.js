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
  // step 1 describes the ai service in general terms, so it stays right if the provider changes
  const step1 = page.locator('.sd-card').filter({ hasText: 'Check the AI connection' })
  await expect(step1.locator('.sd-help').first()).toHaveText('Signal Discovery sends facilitator notes and the feature list to an external AI service for analysis.')
  await expect(step1).not.toContainText('SOCLAAS')
  // the example used one model for both steps, so its name shows once
  await expect(page.locator('.sd-run-meta').first()).toContainText('deepseek-v4.1-flash')
  await expect(page.locator('.sd-run-meta').first()).not.toContainText('+')
  await expect(page.getByRole('button', { name: /Example result.*52 synthetic notes/ })).toBeVisible()
  await expect(page.getByText('No API key is needed to view or download it.')).toBeVisible()
  await expect(page.getByText('It was generated before the second pass was removed.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  const fastNote = page.locator('.sd-review-item').filter({ hasText: 'Spoke very fast throughout, hard to follow even for me.' })
  // the new behaviour sits with the catalogue matches, marked as new, and the old interpretation block is gone
  const fastMatches = fastNote.locator('.sd-sources')
  await expect(fastMatches.getByText('Catalogue matches')).toBeVisible()
  await expect(fastMatches.locator('.sd-feature', { hasText: 'Speaks very fast throughout' }).locator('.sd-new')).toHaveText('New')
  await expect(fastNote.getByText('Recorded interpretation of this note')).toHaveCount(0)
  await expect(fastNote.getByText('Behaviour: Present')).toHaveCount(0)
  await expect(page.getByText('Recorded interpretation of this note')).toHaveCount(0)
  const priorityNote = page.locator('.sd-review-item').filter({ hasText: 'Asked her to rank them: education fund vs hospital cover, which matters more?' })
  await expect(priorityNote.locator('.sd-sources').getByText('I010 Priorities among goals (general feature: G005)')).toBeVisible()
  const prioritySignal = page.locator('.sd-signal').filter({ hasText: 'Asks the customer to identify which protection goal or priority matters most.' })
  await prioritySignal.locator('summary').click()
  await expect(prioritySignal.locator('.sd-sources').getByText('I010 Priorities among goals (general feature: G005)').first()).toBeVisible()
  // each note behind a signal lists its own matches too
  await expect(prioritySignal.locator('.sd-note .sd-sources').first().getByText('Catalogue matches')).toBeVisible()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const exported = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-example-preferences-v1')).selection_confirmation.catalogue)
  expect(exported.review_status).toBe('pending_facilitator_review')
  const observations = exported.categories.flatMap((category) => category.signals.flatMap((signal) => signal.evidence_observations || []))
  expect(observations).toContainEqual(expect.objectContaining({ note_id: 'fake-note-034', source_type: 'new_behaviour', occurrence: 'present', facilitator_view: 'negative', interpretation_source: 'manual_example' }))
  expect(JSON.stringify(observations)).not.toContain('Spoke very fast throughout, hard to follow even for me.')
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await expect(page.locator('input[aria-label^="Send to Model 2:"]').first()).toBeEnabled()
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  expect(analysesStarted).toBe(0)
})

test('possible matches remain visible and downloadable without becoming confirmed tags', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const run = { ...example, id: 'possible-match-test', label: 'Possible match test', source: 'imported', bundled: false, review: undefined, tags: {
    'fake-note-010': { ...example.tags['fake-note-010'], features: [example.tags['fake-note-010'].features[0]], possible_features: [{ feature_id: 'G020', evidence: 'cost worry', doubt: 'May be a simple reflection.', requires_review: false, evidence_verified: true }] },
    'fake-note-024': { ...example.tags['fake-note-024'], features: [example.tags['fake-note-024'].features[0]], possible_features: [{ feature_id: 'G054', evidence: 'after you sign', doubt: 'Might be dismissive.', requires_review: true, evidence_verified: true }] },
  } }
  await page.addInitScript((saved) => {
    localStorage.setItem('signal-discovery-runs', JSON.stringify([{ id: saved.id, label: saved.label, status: saved.status, created_at: saved.created_at }]))
    localStorage.setItem(`signal-discovery-run-${saved.id}`, JSON.stringify(saved))
  }, run)
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  const panel = page.locator('details.sd-review').filter({ hasText: 'Possible matches' })
  await expect(panel.locator('summary')).toContainText('2 notes')
  await panel.locator('summary').click()
  await expect(panel.getByText('May be a simple reflection.')).toBeVisible()
  await expect(panel.getByText('Might be dismissive. (Needs review)')).toBeVisible()
  const needsReview = page.locator('details.sd-review').filter({ has: page.locator('.sd-review-title', { hasText: 'Needs review' }) })
  await expect(needsReview.getByText(/Possible G054.*needs review/)).toBeVisible()
  await expect(needsReview.getByText('May be a simple reflection.')).toHaveCount(0)
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download everything' }).click()
  const download = await pending
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'))
  expect(exported.tags.find((tag) => tag.note_id === 'fake-note-010').possible_features[0].feature_id).toBe('G020')
  expect(JSON.stringify(exported.for_model_2)).not.toContain('possible_features')
})
