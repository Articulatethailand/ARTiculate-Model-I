import { test, expect } from '@playwright/test'

test('shared assessment lists every accessible recording and retries a failed load', async ({ page }) => {
  await page.addInitScript(() => {
    window.failRecordings = true
    window.recordingPages = []
    window.syntheticRecordings = [
      { id: 'recording-1', recording_code: 'REC-001', display_name: 'First video' },
      { id: 'recording-2', recording_code: 'REC-002', display_name: 'Second video' },
    ]
  })
  await page.route('**/src/lib/supabaseClient.js*', route => route.fulfill({ contentType: 'application/javascript', body: `
    function query(table) {
      const order = []
      const q = {
        select() { return q }, eq() { return q }, in() { return q },
        order(column) { order.push(column); return q },
        async range(start) {
          if (table !== 'recordings') return { data: [], error: null }
          window.recordingPages.push({ start, order })
          if (window.failRecordings) return { data: null, error: { message: 'Synthetic database failure' } }
          return { data: window.syntheticRecordings.slice(start, start + 1), error: null }
        },
      }
      return q
    }
    export const supabase = { from: table => query(table) }
  ` }))
  await page.goto('/tests/fixtures/assessment-shared.html')
  await expect(page.getByRole('alert')).toContainText('Synthetic database failure')
  await expect(page.getByRole('combobox', { name: 'Recording' })).toBeDisabled()
  await page.evaluate(() => { window.failRecordings = false })
  await page.getByRole('button', { name: 'Refresh recordings' }).click()
  const picker = page.getByRole('combobox', { name: 'Recording' })
  await expect(picker).toBeEnabled()
  await expect(picker.getByRole('option')).toHaveCount(3)
  await expect(picker.getByRole('option', { name: 'REC-002 — Second video' })).toHaveCount(1)
  const pages = await page.evaluate(() => window.recordingPages)
  expect(pages.slice(-3)).toEqual([
    { start: 0, order: ['recording_code', 'id'] },
    { start: 1, order: ['recording_code', 'id'] },
    { start: 2, order: ['recording_code', 'id'] },
  ])
  await picker.selectOption('REC-002')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'REC-002' })).toBeVisible()
  await expect(page.getByText('No submitted scores')).toBeVisible()
  await page.evaluate(() => window.syntheticRecordings.push({ id: 'recording-3', recording_code: 'REC-003', display_name: 'New video' }))
  await page.getByRole('button', { name: 'Refresh recordings' }).click()
  await expect(picker.getByRole('option', { name: 'REC-003 — New video' })).toHaveCount(1)
})
