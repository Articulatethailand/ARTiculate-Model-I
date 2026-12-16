import { test, expect } from '@playwright/test'

// a researcher corrects flagged matches on the built-in example, then rebuilds the signals from them
test('review decisions are saved and a rebuild sends the corrected tags without reading notes again', async ({ page }) => {
  let posted = null
  await page.route('**/api/signal-discovery/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake-model' } })
    if (path.endsWith('/jobs') && request.method() === 'GET') return route.fulfill({ json: { jobs: posted ? [{ run: { ...posted.run, status: 'running' }, progress: { runId: posted.run.id, stage: 'grouping', message: 'Grouping', done: 52, total: 52 } }] : [] } })
    if (path.endsWith('/jobs') && request.method() === 'POST') {
      posted = request.postDataJSON()
      return route.fulfill({ status: 202, json: { run: posted.run, progress: { runId: posted.run.id, stage: 'grouping', done: 52, total: 52 } } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('button', { name: 'Rebuild signals' })).toBeDisabled()

  const reflection = page.locator('.sd-review-item').filter({ hasText: 'Customer says the premium might be too much' })
  await reflection.getByLabel('Decision for G020').selectOption('change:G010')
  // choosing an option does not mark the note as reviewed, that stays the researcher's call
  await expect(reflection.getByRole('button', { name: 'Mark as reviewed' })).toBeVisible()
  await reflection.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(reflection.getByRole('button', { name: 'Undo' })).toBeVisible()

  const opener = page.locator('.sd-review-item').filter({ hasText: 'Opened by asking what she hoped the cover would do' })
  await expect(opener.getByLabel('Decision for G044').locator('option', { hasText: 'Change to I020' })).toHaveCount(1)
  await opener.getByLabel('Decision for G044').selectOption('change:I020')

  const fast = page.locator('.sd-review-item').filter({ hasText: 'Spoke very fast throughout' })
  await fast.getByLabel('Decision for the new behaviour').selectOption('drop')
  await fast.getByRole('button', { name: 'Mark as reviewed' }).click()

  // the opener's change is not used until that note is marked as reviewed
  const card = page.locator('.sd-rebuild')
  await expect(card).toContainText('2 notes marked as reviewed, 2 changes')
  await expect(card).toContainText('1 change on notes not marked as reviewed will not be used')
  await opener.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(card).toContainText('3 notes marked as reviewed, 3 changes')
  await expect(card.locator('.sd-unused')).toHaveCount(0)
  await card.getByText('Show the changes').click()
  await expect(card).toContainText('Merged G020')
  await expect(card).toContainText('Changed G044 Discover before recommending to I020')

  // decisions on the example are kept in this browser
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByLabel('Show notes already reviewed').check()
  await expect(page.locator('.sd-review-item').filter({ hasText: 'Customer says the premium might be too much' }).getByLabel('Decision for G020')).toHaveValue('change:G010')

  await page.getByRole('button', { name: 'Rebuild signals' }).click()
  await expect.poll(() => posted).not.toBeNull()
  const { run, notes } = posted
  expect(notes).toHaveLength(52)
  expect(Object.keys(run.tags)).toHaveLength(52)
  expect(Object.values(run.tags).some((tag) => 'text' in tag)).toBe(false)
  expect(run.config.reviewedFrom).toMatchObject({ notes_reviewed: 3, changes: 3 })
  expect(run.label).toMatch(/\(after review\)$/)
  const changed = Object.values(run.tags).flatMap((tag) => tag.features).find((found) => found.reviewed?.decision === 'changed')
  expect(changed).toMatchObject({ feature_id: 'I020', reviewed: { from: 'G044' } })
  expect(Object.values(run.tags).filter((tag) => tag.reviewed)).toHaveLength(3)
  expect(Object.values(run.tags).filter((tag) => tag.reviewed?.confirmed)).toHaveLength(3)
  expect(Object.values(run.tags).some((tag) => tag.new_behaviour?.startsWith('Speaks very fast'))).toBe(false)
})

test('editing a review keeps the sent selection and the review decision after reload', async ({ page }) => {
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const fast = page.locator('.sd-review-item').filter({ hasText: 'Spoke very fast throughout' })
  await fast.getByLabel('Decision for the new behaviour').selectOption('drop')
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await expect(page.locator('.sd-review-item').filter({ hasText: 'Spoke very fast throughout' }).getByLabel('Decision for the new behaviour')).toHaveValue('drop')
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
})
