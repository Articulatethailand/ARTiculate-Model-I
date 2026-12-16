import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('an updated version includes newly saved notes and preserves the confirmed checklist', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const run = { ...example, id: 'version-original', source: 'app', bundled: false, label: 'Original checklist', note_ids: ['old-note'], config: { model: 'fake', recordingCodes: [], includeDrafts: false } }
  await page.addInitScript((saved) => {
    localStorage.setItem('signal-discovery-runs', JSON.stringify([{ id: saved.id, label: saved.label, status: saved.status, created_at: saved.created_at }]))
    localStorage.setItem(`signal-discovery-run-${saved.id}`, JSON.stringify(saved))
    localStorage.setItem('articulate-preview-session-demo-recording-001', JSON.stringify({
      id: 'preview-session', recordingId: 'demo-recording-001', recordingCode: 'TA-DEMO-001', facilitatorId: 'preview-facilitator', status: 'completed', notes: [
        { id: 'old-note', timestampSeconds: 10, text: 'Original observation.' },
      ],
    }))
  }, run)
  let posted = null
  await page.route('**/api/signal-discovery/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake' } })
    if (path.endsWith('/jobs') && request.method() === 'GET') return route.fulfill({ json: { jobs: [] } })
    if (path.endsWith('/jobs') && request.method() === 'POST') {
      posted = request.postDataJSON()
      return route.fulfill({ status: 202, json: { run: posted.run, progress: { runId: posted.run.id, stage: 'tagging', done: 0, total: posted.notes.length } } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const frozen = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-run-version-original')).selection_confirmation)
  await page.evaluate(() => {
    const key = 'articulate-preview-session-demo-recording-001'
    const session = JSON.parse(localStorage.getItem(key))
    session.notes.push({ id: 'new-note', timestampSeconds: 20, text: 'New observation.' })
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.getByRole('button', { name: 'Prepare updated version' }).click()
  await expect(page.getByText('1 selected note(s) were not in the previous run.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Find signals' }).click()
  await expect.poll(() => posted?.notes.length).toBe(2)
  expect(posted.notes.map((note) => note.note_id)).toEqual(['old-note', 'new-note'])
  expect(posted.run.tags).toEqual({})
  expect(posted.run.config.versionFrom).toEqual({ run_id: 'version-original', label: 'Original checklist', confirmed_at: frozen.confirmed_at, new_notes: 1 })
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-run-version-original')).selection_confirmation)).toEqual(frozen)
  expect(posted.run.selection_confirmation).toBeUndefined()
})
