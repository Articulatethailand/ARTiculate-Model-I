import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// signals scoring 4.5 or above are always sent to model 2 and have no tick box, so counts include them
const exampleSignals = JSON.parse(readFileSync('model1/sample-data/signal_discovery_example.json', 'utf8')).output.categories.flatMap((category) => category.signals)
const ALWAYS = exampleSignals.filter((signal) => signal.importance_score >= 4.5).length
const OPTIONAL = exampleSignals.length - ALWAYS
import { readFile } from 'node:fs/promises'

test('signal categories show live subtotals and preserve binary scores in Model 2', async ({ page }) => {
  const rubric = {
    id: 'grouped-rubric', name: 'Communication signals', version: 'm1-grouped-0123456789abcdef01234567',
    components: [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `L${i + 1}`, label: `Listening signal ${i + 1}`, category: 'Listening', max: 1 })),
      { id: 'Q1', label: 'Questioning signal 1', category: 'Questioning', max: 1 },
      { id: 'Q2', label: 'Questioning signal 2', category: 'Questioning', max: 1 },
    ],
  }
  // Seed once, so moving between pages keeps the submitted scores.
  await page.addInitScript((r) => { if (!localStorage.getItem('articulate-rubric-scoring-v17')) localStorage.setItem('articulate-rubric-scoring-v17', JSON.stringify({ rubrics: [r], assessments: [], usage: [] })) }, rubric)
  // Researchers have no recording workspace; an expert facilitator scores in the preview.
  await page.goto('/')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('demo-recording-001')
  await page.getByRole('button', { name: 'Complete session', exact: true }).click()
  await page.getByRole('button', { name: 'Scoring', exact: true }).click()
  await page.getByLabel('Preview facilitator ID').fill('synthetic-facilitator')
  await expect(page.getByText('Import rubric', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Rubric template' })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Rubric' }).selectOption(rubric.id)
  const listening = page.getByRole('region', { name: 'Listening' })
  const questioning = page.getByRole('region', { name: 'Questioning' })
  await expect(listening.getByRole('checkbox')).toHaveCount(6)
  await expect(questioning.getByRole('checkbox')).toHaveCount(2)
  await expect(listening.getByLabel('Listening score')).toHaveText('0 / 6')
  await listening.getByRole('checkbox', { name: 'Observed: Listening signal 1' }).check()
  await listening.getByRole('checkbox', { name: 'Observed: Listening signal 2' }).check()
  await questioning.getByRole('checkbox', { name: 'Observed: Questioning signal 1' }).check()
  await expect(listening.getByLabel('Listening score')).toHaveText('2 / 6')
  await expect(questioning.getByLabel('Questioning score')).toHaveText('1 / 2')
  await expect(page.locator('.rw-total')).toContainText('3 / 8')
  await listening.getByRole('checkbox', { name: 'Observed: Listening signal 2' }).uncheck()
  await expect(listening.getByLabel('Listening score')).toHaveText('1 / 6')
  await page.getByRole('checkbox', { name: /I assessed every signal/ }).check()
  await page.getByRole('button', { name: 'Submit checklist' }).click()
  await expect(page.getByText('Submitted', { exact: true })).toBeVisible()
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')).assessments[0])
  expect(stored.total_score).toBe(2)
  expect(stored.max_score).toBe(8)
  expect(stored.scores).toEqual({ L1: 1, L2: 0, L3: 0, L4: 0, L5: 0, L6: 0, Q1: 1, Q2: 0 })
  await expect(listening.getByLabel('Listening score')).toHaveText('1 / 6')

  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption({ label: 'TA-DEMO-001' })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'View scores' }).click()
  await expect(page.getByRole('region', { name: 'Listening' }).getByLabel('Listening score')).toHaveText('1 / 6')
  await expect(page.getByRole('region', { name: 'Questioning' }).getByLabel('Questioning score')).toHaveText('1 / 2')
  await expect(page.getByRole('region', { name: 'Listening' }).getByText('Listening signal 1')).toBeVisible()
})

test('confirmed edited signals become a shared preview rubric and checkbox assessment', async ({ page }) => {
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: 'Clear all' }).click()
  const choices = page.locator('input[aria-label^="Send to Model 2:"]')
  await choices.nth(0).check()
  await choices.nth(1).check()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('.sd-signal-row').first().locator('summary').click()
  const dialog = page.getByRole('dialog', { name: 'Edit signal' })
  await dialog.getByRole('textbox', { name: 'Signal wording' }).fill('Asks the customer which goal matters most.')
  await dialog.getByRole('button', { name: 'Save signal' }).click()
  const downloads = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 2}\\)`) }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const catalogue = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-example-preferences-v1')).selection_confirmation.catalogue)
  expect(downloads).toEqual([])
  const preview = await page.evaluate(() => JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')))
  expect(preview.rubrics).toHaveLength(1)
  const rubric = preview.rubrics[0]
  expect(rubric.name).toMatch(/^rubric_sample_[0-9a-f]{8}_2026-12-14$/)
  expect(rubric.components).toHaveLength(ALWAYS + 2)
  expect(rubric.components[0]).toEqual(expect.objectContaining({ label: 'Asks the customer which goal matters most.', max: 1 }))
  expect(rubric.components.map((item) => item.id)).toEqual(catalogue.categories.flatMap((category) => category.signals.map((signal) => signal.signal_id)))
  expect(JSON.stringify(rubric)).not.toContain('Spoke very fast throughout')

  // The sent indicator persists and an intentional resend reuses the same rubric.
  await expect(page.getByRole('button', { name: '✓ Sent to Model 2' })).toBeDisabled()
  await page.getByRole('button', { name: 'Send again' }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const retried = await page.evaluate(() => JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')))
  expect(retried.rubrics).toHaveLength(1)
  expect(retried.rubrics[0].id).toBe(rubric.id)

  await page.getByRole('button', { name: 'Open in Model 2' }).click()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption({ label: 'TA-DEMO-001' })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Rubric' })).toHaveValue(rubric.id)
  await expect(page.getByText('No submitted scores')).toBeVisible()

  // Researchers have no recording workspace; an expert facilitator scores in the preview.
  await page.goto('/')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('demo-recording-001')
  await page.getByRole('button', { name: 'Complete session', exact: true }).click()
  await page.getByRole('button', { name: 'Scoring', exact: true }).click()
  await page.getByLabel('Preview facilitator ID').fill('synthetic-facilitator')
  await page.getByRole('combobox', { name: 'Rubric' }).selectOption(rubric.id)
  await expect(page.getByRole('combobox', { name: 'Rubric' }).locator('option:checked')).toHaveText(rubric.name)
  await expect(page.getByRole('checkbox', { name: 'Observed: Asks the customer which goal matters most.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Submit checklist' })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Observed: Asks the customer which goal matters most.' }).check()
  await page.getByRole('checkbox', { name: /I assessed every signal/ }).check()
  await page.getByRole('button', { name: 'Submit checklist' }).click()
  await expect(page.getByText('Submitted', { exact: true })).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')))
  expect(saved.assessments[0].scores).toEqual(Object.fromEntries(rubric.components.map((item, index) => [item.id, index === 0 ? 1 : 0])))
})

test('a failed save leaves the selection editable and can be retried without duplicates', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    window.failRubricWrite = true
    Storage.prototype.setItem = function (key, value) {
      if (key === 'articulate-rubric-scoring-v17' && window.failRubricWrite) throw new Error('Synthetic storage failure')
      return original.call(this, key, value)
    }
  })
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByRole('alert')).toContainText('Synthetic storage failure')
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await page.evaluate(() => { window.failRubricWrite = false })
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const db = await page.evaluate(() => JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')))
  expect(db.rubrics).toHaveLength(1)
  expect(db.rubrics[0].components).toHaveLength(44)
})

test('a failed update keeps the earlier published rubric and the new draft selection', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    window.failRubricWrite = false
    Storage.prototype.setItem = function (key, value) {
      if (key === 'articulate-rubric-scoring-v17' && window.failRubricWrite) throw new Error('Synthetic storage failure')
      return original.call(this, key, value)
    }
  })
  await page.route('**/api/signal-discovery/**', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-example-preferences-v1')))
  await page.locator('input[aria-label^="Send to Model 2:"]').first().uncheck()
  await page.evaluate(() => { window.failRubricWrite = true })
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ }).click()
  await expect(page.getByRole('alert')).toContainText('Synthetic storage failure')
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-example-preferences-v1')))
  expect(after.rubric_publication).toEqual(before.rubric_publication)
  expect(after.selection_confirmation).toEqual(before.selection_confirmation)
  expect(after.excluded_signal_ids).toHaveLength(1)
  await expect(page.getByRole('button', { name: 'Open in Model 2' })).toBeEnabled()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ })).toBeEnabled()
})

test('shared publication calls the researcher RPC and reports errors', async ({ page }) => {
  await page.goto('/tests/fixtures/researcher.html')
  const result = await page.evaluate(async () => {
    const { publishSignalRubric } = await import('/src/lib/scoringStore.js')
    const rubric = { name: 'Communication signals', version: 'm1-test-0123456789abcdef01234567', components: [{ id: 'SIG-1', label: 'Asks a question.', max: 1, category: 'Listening' }] }
    let call
    const client = { rpc: async (name, args) => { call = { name, args }; return { data: 'synthetic-rubric-id', error: null } } }
    const id = await publishSignalRubric(false, rubric, { client })
    let failure
    try { await publishSignalRubric(false, rubric, { client: { rpc: async () => ({ error: { message: 'Permission denied' } }) } }) } catch (error) { failure = error.message }
    return { call, id, failure }
  })
  expect(result.call.name).toBe('publish_signal_rubric')
  expect(result.call.args.p_rubric.components).toEqual([{ id: 'SIG-1', label: 'Asks a question.', max: 1, category: 'Listening' }])
  expect(result.id).toBe('synthetic-rubric-id')
  expect(result.failure).toBe('Permission denied')
})

test('a renamed preview retry reuses the previously published legacy rubric', async ({ page }) => {
  await page.goto('/tests/fixtures/researcher.html')
  const result = await page.evaluate(async () => {
    const { publishSignalRubric } = await import('/src/lib/scoringStore.js')
    const components = [{ id: 'SIG-1', label: 'Asks a question.', max: 1, category: 'Listening' }]
    const version = 'm1-test-0123456789abcdef01234567'
    localStorage.setItem('articulate-rubric-scoring-v17', JSON.stringify({ rubrics: [{ id: 'old-id', name: 'Communication signals', version, components }], assessments: [], usage: [] }))
    const id = await publishSignalRubric(true, { name: 'rubric_abcdef12_2026-12-16', version, components })
    return { id, rubrics: JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')).rubrics.length }
  })
  expect(result).toEqual({ id: 'old-id', rubrics: 1 })
})

test('a rubric sent to local preview is not marked as sent to Supabase', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const confirmation = { confirmed_at: '2026-12-16T00:00:00Z', catalogue: example.output }
  await page.addInitScript(confirmation => {
    localStorage.setItem('signal-discovery-example-preferences-v1', JSON.stringify({ selection_confirmation: confirmation, rubric_publication: { rubric_id: 'preview-only', storage: 'preview', confirmed_at: confirmation.confirmed_at } }))
  }, confirmation)
  await page.route('**/src/lib/supabaseClient.js*', route => route.fulfill({ contentType: 'application/javascript', body: `
    export const supabaseUrl = 'https://synthetic.invalid', supabaseAnonKey = 'synthetic', VIDEO_BUCKET = 'synthetic', supabaseConfigured = true;
    function query() { const q = { select() { return q }, order() { return q }, eq() { return q }, range: async () => ({ data: [], error: null }) }; return q }
    export const supabase = { auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, from: () => query() };
  ` }))
  await page.route('**/api/signal-discovery/**', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher-shared.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText(/last rubric was sent to a different workspace/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Open in Model 2' })).toHaveCount(0)
})

test('a shared run retries the same Supabase rubric after a failed publication', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const run = { ...example, id: 'shared-selection', source: 'app', bundled: false, label: 'Shared selection' }
  await page.addInitScript((saved) => {
    localStorage.setItem('signal-discovery-runs', JSON.stringify([{ id: saved.id, label: saved.label, status: saved.status, created_at: saved.created_at }]))
    localStorage.setItem(`signal-discovery-run-${saved.id}`, JSON.stringify(saved))
    window.rubricCalls = []
  }, run)
  await page.route('**/src/lib/supabaseClient.js*', (route) => route.fulfill({ contentType: 'application/javascript', body: `
    export const supabaseUrl = 'https://synthetic.invalid', supabaseAnonKey = 'synthetic', VIDEO_BUCKET = 'synthetic', supabaseConfigured = true;
    function query() { const q = { select() { return q }, order() { return q }, eq() { return q }, range: async () => ({ data: [], error: null }), then(resolve) { resolve({ data: [], error: null }) } }; return q }
    export const supabase = { auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, from: () => query(), rpc: async (name, args) => { window.rubricCalls.push({ name, args }); return window.rubricCalls.length === 1 ? { data: null, error: { message: 'Synthetic database failure' } } : { data: 'shared-rubric-id', error: null } } };
  ` }))
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher-shared.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: 'Clear all' }).click()
  await page.locator('input[aria-label^="Send to Model 2:"]').first().check()
  await page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 1}\\)`) }).click()
  await expect(page.getByRole('alert')).toContainText('Synthetic database failure')
  await expect(page.getByRole('button', { name: 'Open in Model 2' })).toHaveCount(0)
  await page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 1}\\)`) }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 and saved to Supabase.')).toBeVisible()
  const calls = await page.evaluate(() => window.rubricCalls)
  expect(calls).toHaveLength(2)
  expect(calls[0].name).toBe('publish_signal_rubric')
  expect(calls[0].args).toEqual(calls[1].args)
  expect(calls[0].args.p_rubric.name).toMatch(/^rubric_sample_[0-9a-f]{8}_2026-12-14$/)
  expect(calls[0].args.p_rubric.components).toHaveLength(ALWAYS + 1)
  expect(calls[0].args.p_rubric.components[0].max).toBe(1)
  expect(JSON.stringify(calls[0].args)).not.toContain('evidence_note_ids')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-run-shared-selection')))
  expect(saved.rubric_publication.rubric_id).toBe('shared-rubric-id')
})

test('a change in another tab during a send stays editable and does not alter the sent snapshot', async ({ context, page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const run = { ...example, id: 'concurrent-selection', source: 'app', bundled: false, label: 'Concurrent selection' }
  await context.addInitScript(saved => {
    if (localStorage.getItem('signal-discovery-runs')) return
    localStorage.setItem('signal-discovery-runs', JSON.stringify([{ id: saved.id, label: saved.label, status: saved.status, created_at: saved.created_at }]))
    localStorage.setItem(`signal-discovery-run-${saved.id}`, JSON.stringify(saved))
  }, run)
  await context.route('**/src/lib/supabaseClient.js*', route => route.fulfill({ contentType: 'application/javascript', body: `
    export const supabaseUrl = 'https://synthetic.invalid', supabaseAnonKey = 'synthetic', VIDEO_BUCKET = 'synthetic', supabaseConfigured = true;
    function query() { const q = { select() { return q }, order() { return q }, eq() { return q }, range: async () => ({ data: [], error: null }), then(resolve) { resolve({ data: [], error: null }) } }; return q }
    export const supabase = { auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, from: () => query(), rpc: (name, args) => new Promise(resolve => { window.sentRubric = args.p_rubric; window.finishRubric = () => resolve({ data: 'concurrent-rubric', error: null }) }) };
  ` }))
  await context.route('**/api/signal-discovery/**', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto('/tests/fixtures/researcher-shared.html')
    await tab.getByRole('button', { name: 'Signal Discovery' }).click()
    await expect(tab.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ })).toBeEnabled()
  }
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled()
  await other.locator('input[aria-label^="Send to Model 2:"]').first().uncheck()
  await expect(other.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ })).toBeEnabled()
  await page.evaluate(() => window.finishRubric())
  await expect(page.getByText(/selection has changed since it was sent/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ })).toBeEnabled()
  const state = await page.evaluate(() => ({ run: JSON.parse(localStorage.getItem('signal-discovery-run-concurrent-selection')), sent: window.sentRubric }))
  expect(state.sent.components).toHaveLength(44)
  expect(state.run.selection_confirmation.catalogue.selection.selected_signals).toBe(44)
  expect(state.run.excluded_signal_ids).toHaveLength(1)
  expect(state.run.rubric_publication.rubric_id).toBe('concurrent-rubric')
})
