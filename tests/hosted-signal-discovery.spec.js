import { test, expect } from '@playwright/test'

// On a hosted deployment the tab runs Model 1 itself and each AI step goes to the relay.
// The relay is replaced here by a fake model; no real notes or API key are used.
async function fakeRelay(context, { delayMs = 0, holdAfterTags = Infinity } = {}) {
  const calls = { status: 0, chat: 0, tags: 0, jobs: 0 }
  let release
  const held = new Promise((resolve) => { release = resolve })
  await context.addInitScript(() => { window.__ARTICULATE_SIGNAL_MODE__ = 'hosted' })
  await context.route('**/api/signal-discovery/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/status')) { calls.status += 1; return route.fulfill({ json: { model: 'fake-model' } }) }
    if (!path.endsWith('/chat')) { calls.jobs += 1; return route.fulfill({ status: 404, json: { error: 'Not found' } }) }
    calls.chat += 1
    const { messages } = request.postDataJSON()
    const system = messages[0].content
    if (system.includes('Decide which communication features')) {
      calls.tags += 1
      if (calls.tags > holdAfterTags) await held
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
      const text = messages[1].content.split('"""\n')[1].split('\n"""')[0]
      return route.fulfill({ json: { message: { content: JSON.stringify({ features: [{ evidence: text.slice(0, 8), feature_id: 'G010', occurrence: 'present', facilitator_view: 'positive', confidence: 'high', doubt: '' }], possible_features: [], new_behaviour: '', new_behaviour_occurrence: 'not_applicable', new_behaviour_view: 'not_applicable', relevant: true }) } } })
    }
    if (system.includes('Group them into broader competency categories')) {
      return route.fulfill({ json: { message: { content: JSON.stringify({ categories: [{ category: 'Listening', description: 'x', item_keys: ['G010'] }] }) } } })
    }
    const evidence = JSON.parse(messages[1].content.match(/evidence records: (\[.*\])/)[1])
    return route.fulfill({ json: { message: { content: JSON.stringify({ signals: [{ signal: 'Restates the customer\'s concern.', item_keys: ['G010'], evidence_note_ids: evidence.map((record) => record.note_id), importance_score: 4.5, rationale: 'Noticed often.' }] }) } } })
  })
  return { calls, release }
}

test('a hosted run goes through the relay in this tab and finishes', async ({ context, page }) => {
  const { calls } = await fakeRelay(context, { delayMs: 30 })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('Signal Discovery sends facilitator notes and the feature list to an external AI service for analysis.')).toBeVisible()
  await page.getByLabel('Sample notes (fake)').check()
  await page.getByRole('button', { name: /Find signals/ }).click()
  await expect(page.getByText('Keep this tab open until the run finishes.')).toBeVisible()
  await expect(page.getByText('Restates the customer\'s concern.').first()).toBeVisible({ timeout: 20000 })
  expect(calls.tags).toBeGreaterThan(1)
  // The local background-job service is never used on a hosted deployment.
  expect(calls.jobs).toBe(0)
})

test('a hosted run closed part-way can be resumed without re-analysing saved notes', async ({ context, page }) => {
  const { calls, release } = await fakeRelay(context, { holdAfterTags: 3 })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByLabel('Sample notes (fake)').check()
  await page.getByRole('button', { name: /Find signals/ }).click()
  await expect.poll(() => calls.tags).toBeGreaterThan(3)
  page.on('dialog', (dialog) => dialog.accept())
  await page.close({ runBeforeUnload: true })
  release()

  const reopened = await context.newPage()
  await reopened.goto('/tests/fixtures/researcher.html')
  await reopened.getByRole('button', { name: 'Signal Discovery' }).click()
  const savedRun = () => reopened.evaluate(() => {
    const id = JSON.parse(localStorage.getItem('signal-discovery-runs'))[0].id
    const run = JSON.parse(localStorage.getItem(`signal-discovery-run-${id}`))
    return { notes: run.note_ids.length, tagged: Object.values(run.tags || {}).filter((tag) => !tag.error).length }
  })
  const before = await savedRun()
  expect(before.tagged).toBeGreaterThanOrEqual(3)
  expect(before.tagged).toBeLessThan(before.notes)
  const tagsBefore = calls.tags
  await reopened.getByRole('button', { name: 'Resume' }).click()
  await expect(reopened.getByText('Restates the customer\'s concern.').first()).toBeVisible({ timeout: 20000 })
  // Notes analysed before the tab closed are kept and not sent to the AI again.
  expect(calls.tags - tagsBefore).toBe(before.notes - before.tagged)
  expect((await savedRun()).tagged).toBe(before.notes)
})
