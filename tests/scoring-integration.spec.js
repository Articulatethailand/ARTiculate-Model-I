import { test, expect } from '@playwright/test'
import { mockScoringBackend, scoringRubric } from './helpers/scoringBackend.js'

async function openScoring(page) {
  await page.goto('/tests/fixtures/shared-facilitator.html')
  const workspace = page.locator('#shared-facilitator')
  await workspace.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('synthetic-recording')
  await workspace.getByRole('button', { name: 'Scoring', exact: true }).click()
  await workspace.getByRole('combobox', { name: 'Rubric', exact: true }).selectOption(scoringRubric.id)
  return workspace
}

test('acknowledged submission stays locked when subsequent reads fail, and reopens after recovery', async ({ page }) => {
  await mockScoringBackend(page)
  const workspace = await openScoring(page)
  await workspace.getByLabel('Synthetic criterion', { exact: true }).fill('4')
  await page.evaluate(() => { window.scoringBackend.failAfterWrite = true })
  await workspace.getByRole('button', { name: 'Submit scores', exact: true }).click()
  await expect(workspace.getByText('Submitted', { exact: true })).toBeVisible()
  await expect(workspace.getByLabel('Synthetic criterion', { exact: true })).toBeDisabled()
  await expect(workspace.getByRole('button', { name: 'Submit scores', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.scoringBackend.writes.length)).toBe(1)
  await page.evaluate(() => { window.scoringBackend.failReads = false })
  await workspace.getByRole('button', { name: 'Reload', exact: true }).click()
  await workspace.getByRole('button', { name: 'Scoring', exact: true }).click()
  await workspace.getByRole('combobox', { name: 'Rubric', exact: true }).selectOption(scoringRubric.id)
  await expect(workspace.getByLabel('Synthetic criterion', { exact: true })).toHaveValue('4')
  await expect(workspace.getByText('Submitted', { exact: true })).toBeVisible()
})

test('a signal checklist remains submitted when the write succeeds but later reads fail', async ({ page }) => {
  const rubric = { id: scoringRubric.id, name: 'rubric_abcdef12_2026-12-16', version: 'm1-test-0123456789abcdef01234567', components: [
    { id: 'C1', label: 'Asks a question', category: 'Listening', max: 1 },
    { id: 'C2', label: 'Summarises the answer', category: 'Listening', max: 1 },
  ] }
  await mockScoringBackend(page, { rubrics: [rubric] })
  const workspace = await openScoring(page)
  await workspace.getByRole('checkbox', { name: 'Observed: Asks a question' }).check()
  await workspace.getByRole('checkbox', { name: /I assessed every signal/ }).check()
  await page.evaluate(() => { window.scoringBackend.failAfterWrite = true })
  await workspace.getByRole('button', { name: 'Submit checklist', exact: true }).click()
  await expect(workspace.getByText('Submitted', { exact: true })).toBeVisible()
  await expect(workspace.getByRole('checkbox', { name: 'Observed: Asks a question' })).toBeDisabled()
  expect(await page.evaluate(() => window.scoringBackend.writes[0].params.p_scores)).toEqual({ C1: 1, C2: 0 })
})

test('a rejected score write retains the draft and allows a successful retry', async ({ page }) => {
  await mockScoringBackend(page)
  const workspace = await openScoring(page)
  await workspace.getByLabel('Synthetic criterion', { exact: true }).fill('0')
  await page.evaluate(() => { window.scoringBackend.failWrites = true })
  await workspace.getByRole('button', { name: 'Submit scores', exact: true }).click()
  await expect(workspace.getByRole('alert')).toHaveText('Synthetic write failure')
  await expect(workspace.getByLabel('Synthetic criterion', { exact: true })).toHaveValue('0')
  await expect(workspace.getByRole('button', { name: 'Submit scores', exact: true })).toBeEnabled()
  await page.evaluate(() => { window.scoringBackend.failWrites = false })
  await workspace.getByRole('button', { name: 'Submit scores', exact: true }).click()
  await expect(workspace.getByText('Submitted', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.scoringBackend.rows.length)).toBe(1)
})

test('researchers see an expert submission as Expert without a type selector', async ({ page }) => {
  await mockScoringBackend(page)
  const scorer = await openScoring(page)
  await scorer.getByLabel('Synthetic criterion', { exact: true }).fill('4')
  await scorer.getByRole('button', { name: 'Submit scores', exact: true }).click()
  await expect(scorer.getByText('Submitted', { exact: true })).toBeVisible()
  const saved = await page.evaluate(() => window.scoringBackend.rows[0])
  await page.addInitScript(row => { window.scoringBackend.rows.push(row) }, saved)
  await page.goto('/tests/fixtures/shared-researcher.html')
  const researcher = page.locator('#shared-researcher')
  await researcher.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await researcher.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('SYN-001')
  await researcher.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(researcher.getByLabel('Type for synthetic-facilitator', { exact: true })).toHaveText('Expert')
  await expect(researcher.getByRole('combobox', { name: 'Type for synthetic-facilitator' })).toHaveCount(0)
  await researcher.getByLabel('Select synthetic-facilitator', { exact: true }).check()
  await expect(researcher.getByRole('button', { name: 'Add to benchmark' })).toBeEnabled()
  await expect(researcher.getByRole('button', { name: 'Evaluate selected' })).toBeDisabled()
})

test('assessment types stay tied to the submission and older estimates are identified', async ({ page }) => {
  const rows = [
    { id: 'old', facilitator_id: 'older-expert', assessment_type: 'expert', type_source: 'current_role' },
    { id: 'new', facilitator_id: 'promoted-later', assessment_type: 'new', type_source: 'at_submission' },
    { id: 'research', facilitator_id: 'researcher', assessment_type: 'researcher', type_source: 'at_submission' },
    { id: 'unknown', facilitator_id: 'unknown-person' },
  ].map(row => ({ ...row, recording_id: 'synthetic-recording', rubric_id: scoringRubric.id, scores: { C1: 4 }, created_at: '2026-01-01' }))
  await mockScoringBackend(page, { rows })
  await page.goto('/tests/fixtures/shared-researcher.html')
  const researcher = page.locator('#shared-researcher')
  await researcher.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await researcher.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('SYN-001')
  await researcher.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(researcher.getByLabel('Type for older-expert')).toHaveText('Expert (role at setup)')
  await expect(researcher.getByLabel('Type for promoted-later')).toHaveText('New')
  await expect(researcher.getByLabel('Type for researcher')).toHaveText('Researcher')
  await expect(researcher.getByLabel('Type for unknown-person')).toHaveText('Role unavailable')
  await expect(researcher.getByLabel('Select researcher')).toBeDisabled()
  await expect(researcher.getByLabel('Select unknown-person')).toBeDisabled()
})

test('all scoring queries page past row caps and any failed page rejects the entire load', async ({ page }) => {
  const rubrics = Array.from({ length: 1002 }, (_, i) => ({ ...scoringRubric, id: `r-${String(i).padStart(4, '0')}` }))
  const rows = rubrics.map((r, i) => ({ id: `a-${String(i).padStart(4, '0')}`, recording_id: 'synthetic-recording', facilitator_id: 'synthetic-facilitator', rubric_id: r.id, scores: { C1: 4 }, created_at: '2026-01-01' }))
  const usage = rows.map(r => ({ assessment_id: r.id, kind: 'benchmark', expert_ids: [] }))
  await mockScoringBackend(page, { rows, rubrics, usage, serverLimit: 50 })
  await page.goto('/')
  const counts = await page.evaluate(async () => {
    const store = await import('/src/lib/scoringStore.js')
    const video = await store.getVideoAssessments(false, 'synthetic-recording')
    const own = await store.getOwnScores(false, 'synthetic-recording', 'synthetic-facilitator')
    return { rows: video.rows.length, unique: new Set(video.rows.map(r => r.id)).size, rubrics: video.rubrics.length, usage: video.usage.length, own: own.length, calls: window.scoringBackend.calls }
  })
  expect(counts).toMatchObject({ rows: 1002, unique: 1002, rubrics: 1002, usage: 1002, own: 1002 })
  expect(counts.calls.every(c => c.orders.at(-1) === (c.table === 'model2_usage' ? 'assessment_id' : 'id'))).toBe(true)
  expect(counts.calls.filter(c => c.ids).every(c => c.ids.length <= 100)).toBe(true)
  for (const table of ['rubric_assessments', 'model2_usage', 'scoring_rubrics']) {
    const result = await page.evaluate(async table => {
      window.scoringBackend.failAt = { table, from: 50 }
      try { await (await import('/src/lib/scoringStore.js')).getVideoAssessments(false, 'synthetic-recording'); return 'partial success' }
      catch (error) { return error.message }
    }, table)
    expect(result).toBe('Synthetic read failure')
  }
})

test('select-all processes at most 200 assessments and leaves the rest for the next batch', async ({ page }) => {
  const rows = Array.from({ length: 201 }, (_, i) => ({ id: `a-${String(i).padStart(3, '0')}`, recording_id: 'synthetic-recording', facilitator_id: `expert-${i}`, rubric_id: scoringRubric.id, scores: { C1: 4 }, assessment_type: 'expert', type_source: 'at_submission', created_at: '2026-01-01' }))
  await mockScoringBackend(page, { rows })
  await page.goto('/tests/fixtures/shared-researcher.html')
  const workspace = page.locator('#shared-researcher')
  await workspace.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await workspace.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('SYN-001')
  await workspace.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(workspace.getByText('201 submitted assessments')).toBeVisible()
  await expect(workspace.getByLabel('Type for expert-0', { exact: true })).toHaveText('Expert')
  await workspace.getByLabel('Select first 200 unused assessments', { exact: true }).check()
  await expect(workspace.getByText('200 selected', { exact: true })).toBeVisible()
  await expect(workspace.getByLabel('Select expert-200', { exact: true })).toBeDisabled()
  await workspace.getByRole('button', { name: 'Add to benchmark', exact: true }).click()
  await expect(workspace.getByText('200 in benchmark', { exact: true })).toBeVisible()
  await workspace.getByLabel('Select all unused assessments', { exact: true }).check()
  await expect(workspace.getByText('1 selected', { exact: true })).toBeVisible()
  await workspace.getByRole('button', { name: 'Add to benchmark', exact: true }).click()
  await expect(workspace.getByText('201 in benchmark', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.scoringBackend.writes.map(w => w.params.p_ids.length))).toEqual([200, 1])
})

test('saved benchmark action blocks duplicate retries until a failed refresh recovers', async ({ page }) => {
  const rows = [{ id: 'expert-assessment', recording_id: 'synthetic-recording', facilitator_id: 'expert-1', rubric_id: scoringRubric.id, scores: { C1: 4 }, assessment_type: 'expert', type_source: 'at_submission', created_at: '2026-01-01' }]
  await mockScoringBackend(page, { rows })
  await page.goto('/tests/fixtures/shared-researcher.html')
  const workspace = page.locator('#shared-researcher')
  await workspace.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await workspace.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('SYN-001')
  await workspace.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(workspace.getByLabel('Type for expert-1', { exact: true })).toHaveText('Expert')
  await workspace.getByLabel('Select expert-1', { exact: true }).check()
  await page.evaluate(() => { window.scoringBackend.failAfterWrite = true })
  await workspace.getByRole('button', { name: 'Add to benchmark', exact: true }).click()
  await expect(workspace.getByRole('alert')).toContainText('The change was saved')
  await expect(workspace.getByLabel('Select expert-1', { exact: true })).toBeDisabled()
  await expect(workspace.getByRole('button', { name: 'Add to benchmark', exact: true })).toBeDisabled()
  await page.evaluate(() => { window.scoringBackend.failReads = false })
  await workspace.getByRole('button', { name: 'Refresh assessments', exact: true }).click()
  await expect(workspace.getByText('1 in benchmark', { exact: true })).toBeVisible()
  await expect(workspace.getByRole('alert')).toHaveCount(0)
  expect(await page.evaluate(() => window.scoringBackend.writes.length)).toBe(1)
})

test('researchers see facilitator and reviewer names instead of account IDs', async ({ page }) => {
  const row = (id, facilitator_id, assessment_type, C1) => ({ id, facilitator_id, assessment_type, type_source: 'at_submission', recording_id: 'synthetic-recording', rubric_id: scoringRubric.id, scores: { C1 }, created_at: '2026-01-01' })
  const rows = [row('e1', 'expert-a', 'expert', 4), row('e2', 'expert-b', 'expert', 5), row('n1', 'newcomer', 'new', 4), row('n2', 'no-profile', 'new', 3)]
  const usage = [
    { assessment_id: 'e1', kind: 'benchmark', expert_ids: [] },
    { assessment_id: 'e2', kind: 'benchmark', expert_ids: [] },
    { assessment_id: 'n1', kind: 'evaluation', expert_ids: ['e1', 'e2'], created_at: '2026-01-02T00:00:00Z' },
  ]
  const reviews = [{ id: 'rv1', assessment_id: 'n1', evaluation_created_at: '2026-01-02T00:00:00Z', decision: 'credible', reviewed_by: 'researcher-1', reviewed_at: '2026-01-03T00:00:00Z' }]
  const people = [
    { id: 'expert-a', display_name: 'Aisha Rahman', email: 'aisha@example.test' },
    { id: 'expert-b', display_name: null, email: 'tom@example.test' },
    { id: 'newcomer', display_name: 'Sam Lee', email: 'sam@example.test' },
    { id: 'researcher-1', display_name: 'Maya Chen', email: 'maya@example.test' },
  ]
  await mockScoringBackend(page, { rows, usage, reviews, people })
  await page.goto('/tests/fixtures/shared-researcher.html')
  const researcher = page.locator('#shared-researcher')
  await researcher.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await researcher.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('SYN-001')
  await researcher.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(researcher.getByRole('columnheader', { name: 'Facilitator', exact: true }).first()).toBeVisible()
  await expect(researcher.getByRole('columnheader', { name: 'Facilitator ID' })).toHaveCount(0)
  await expect(researcher.getByLabel('Type for Aisha Rahman', { exact: true })).toHaveText('Expert')
  // No display name: the email is shown. No readable profile: the account ID is shown.
  await expect(researcher.getByLabel('Type for tom@example.test', { exact: true })).toHaveText('Expert')
  await expect(researcher.getByLabel('Select no-profile', { exact: true })).toBeEnabled()
  await expect(researcher.locator('td.rw-name', { hasText: 'Aisha Rahman' })).toHaveAttribute('title', 'expert-a')
  await researcher.getByRole('button', { name: 'Sam Lee', exact: true }).click()
  await expect(researcher.locator('.rw-section .rw-name').filter({ hasText: 'Sam Lee' }).last()).toBeVisible()
  await expect(researcher.getByText(/^Reviewed by Maya Chen · /)).toBeVisible()
  expect(await page.evaluate(() => window.scoringBackend.calls.filter(c => c.table === 'profiles' && c.ids).every(c => c.ids.length <= 100 && c.orders.at(-1) === 'id'))).toBe(true)
})
