import { test, expect } from '@playwright/test'
import { blockExternalRequests } from './helpers/preview.js'

async function openSharedSession(page, { empty = false } = {}) {
  await blockExternalRequests(page)
  await page.addInitScript((empty) => { window.syntheticEmptySession = empty }, empty)
  await page.route('**/src/lib/supabaseClient.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export const supabaseConfigured = false, supabaseUrl = '', supabaseAnonKey = '', VIDEO_BUCKET = 'trusted-advisor-videos';
      const recording = { id: 'synthetic-recording', recording_code: 'SYNTHETIC-SAVE', video_status: 'ready' };
      window.syntheticSession = window.syntheticEmptySession ? null : {
        id: 'synthetic-session', recording_id: recording.id, facilitator_id: 'synthetic-facilitator',
        status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z',
      };
      window.syntheticNotes = window.syntheticEmptySession ? [] : [
        { id: 'keep-note', timestamp_seconds: 12.345, note_text: 'Original observation.' },
        { id: 'remove-note', timestamp_seconds: 20, note_text: 'Observation to delete.' },
      ];
      window.syntheticSaveCalls = [];
      export const supabase = {
        from(table) {
          const query = {
            select() { return query }, eq() { return query }, order() { return query },
            then(resolve) { return Promise.resolve({ data: table === 'recordings' ? [recording] : window.syntheticNotes, error: null }).then(resolve) },
            maybeSingle() { return Promise.resolve({ data: window.syntheticSession, error: null }) },
          };
          return query;
        },
        async rpc(name, params) {
          if (name !== 'save_annotation_session') throw new Error('Unexpected RPC');
          window.syntheticSaveCalls.push(params);
          if (window.syntheticSaveDelay) await new Promise(r => setTimeout(r, window.syntheticSaveDelay));
          if (window.syntheticSaveError) return { data: null, error: window.syntheticSaveError };
          window.syntheticSession = {
            id: params.p_session_id, recording_id: params.p_recording_id, facilitator_id: 'synthetic-facilitator',
            status: params.p_status, video_filename: params.p_video_filename,
            created_at: window.syntheticSession?.created_at || '2026-01-01T00:00:00Z',
            updated_at: '2026-01-03T00:00:00.123456Z',
          };
          window.syntheticNotes = params.p_notes;
          return { data: window.syntheticSession, error: null };
        },
      };
    `,
  }))
  await page.goto('/tests/fixtures/shared-facilitator.html')
  const workspace = page.locator('#shared-facilitator')
  await workspace.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('synthetic-recording')
  await expect(workspace.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible()
  return workspace
}

test('failed shared completion keeps edits and deletions open, then retries and reopens the saved result', async ({ page }) => {
  const workspace = await openSharedSession(page)
  await workspace.getByRole('textbox', { name: 'Observation at 00:12', exact: true }).fill('Revised synthetic observation.')
  await workspace.getByRole('button', { name: 'Delete note at 00:20', exact: true }).click()
  await page.evaluate(() => { window.syntheticSaveError = { code: '23514', message: 'Synthetic note write failure' } })
  await workspace.getByRole('button', { name: 'Complete session', exact: true }).click()
  await expect(workspace.locator('.save-state')).toHaveText('Save failed')
  await expect(workspace.getByRole('alert')).toContainText('Synthetic note write failure')
  await expect(workspace.getByRole('textbox', { name: 'Observation at 00:12', exact: true })).toHaveValue('Revised synthetic observation.')
  await expect(workspace.getByRole('textbox', { name: 'Observation at 00:20', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.syntheticSession.status)).toBe('draft')
  expect(await page.evaluate(() => window.syntheticNotes.length)).toBe(2)

  await page.evaluate(() => { window.syntheticSaveError = null })
  await workspace.getByRole('button', { name: /Save notes/ }).click()
  await expect(workspace.locator('.save-state')).toHaveText('Saved')
  const calls = await page.evaluate(() => window.syntheticSaveCalls)
  expect(calls).toHaveLength(2)
  expect(calls[1]).toEqual(calls[0])
  expect(calls[1]).toMatchObject({ p_session_id: 'synthetic-session', p_recording_id: 'synthetic-recording', p_status: 'completed', p_expected_updated_at: '2026-01-02T00:00:00Z', p_notes: [{ id: 'keep-note', timestamp_seconds: 12.345, note_text: 'Revised synthetic observation.' }] })
  expect(calls[1]).not.toHaveProperty('facilitator_id')
  await workspace.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(workspace.getByRole('textbox', { name: 'Observation at 00:12', exact: true })).toHaveValue('Revised synthetic observation.')
  await expect(workspace.locator('.status-completed')).toHaveText('Completed')
  await expect(workspace.getByRole('textbox', { name: 'Observation at 00:20', exact: true })).toHaveCount(0)
})

test('shared first saves send no server revision and later saves use the returned revision unchanged', async ({ page }) => {
  const workspace = await openSharedSession(page, { empty: true })
  await workspace.getByRole('button', { name: /Save notes/ }).click()
  await expect(workspace.locator('.save-state')).toHaveText('Saved')
  await workspace.getByRole('button', { name: 'Complete session', exact: true }).click()
  await expect(workspace.locator('.save-state')).toHaveText('Saved')
  const calls = await page.evaluate(() => window.syntheticSaveCalls)
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({ p_expected_updated_at: null, p_status: 'draft', p_notes: [] })
  expect(calls[1]).toMatchObject({ p_session_id: calls[0].p_session_id, p_expected_updated_at: '2026-01-03T00:00:00.123456Z', p_status: 'completed', p_notes: [] })
})

for (const failure of [
  { code: '40001', message: 'This session changed in another browser.', badge: 'Conflict detected', alert: 'Reload it before saving' },
  { code: 'PGRST202', message: 'Synthetic save function is unavailable.', badge: 'Save failed', alert: 'Synthetic save function is unavailable.' },
]) {
  test(`shared save ${failure.code} retains unsaved work and prevents leaving after a failed save`, async ({ page }) => {
    const workspace = await openSharedSession(page)
    const observation = workspace.getByRole('textbox', { name: 'Observation at 00:12', exact: true })
    await observation.fill('Keep this unsaved observation.')
    await page.evaluate(error => { window.syntheticSaveError = error }, failure)
    await workspace.getByRole('button', { name: /Save notes/ }).click()
    await expect(workspace.locator('.save-state')).toHaveText(failure.badge)
    await expect(workspace.getByRole('alert')).toContainText(failure.alert)
    await expect(observation).toHaveValue('Keep this unsaved observation.')
    await workspace.getByRole('button', { name: 'Reload', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Save and continue', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(observation).toHaveValue('Keep this unsaved observation.')
    expect(await page.evaluate(() => window.syntheticSession.updated_at)).toBe('2026-01-02T00:00:00Z')
    expect(await page.evaluate(() => window.syntheticNotes[0].note_text)).toBe('Original observation.')
  })
}

test('edits typed while an autosave is running are saved afterwards', async ({ page }) => {
  await page.addInitScript(() => { window.__ARTICULATE_AUTOSAVE_MS__ = 150; window.syntheticSaveDelay = 600 })
  const workspace = await openSharedSession(page)
  const note = workspace.getByRole('textbox', { name: 'Observation at 00:12', exact: true })
  await note.fill('First change.')
  await expect(workspace.locator('.save-state')).toHaveText('Saving…')
  await note.fill('Typed during the save.')
  await expect(workspace.locator('.save-state')).toHaveText('Saved', { timeout: 5000 })
  const calls = await page.evaluate(() => window.syntheticSaveCalls)
  expect(calls.length).toBe(2)
  expect(calls[1].p_notes.find(n => n.id === 'keep-note').note_text).toBe('Typed during the save.')
  expect(calls[1].p_expected_updated_at).toBe('2026-01-03T00:00:00.123456Z')
})
