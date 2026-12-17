import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// signals scoring 4.5 or above are always sent to model 2 and have no tick box, so counts include them
const exampleSignals = JSON.parse(readFileSync('model1/sample-data/signal_discovery_example.json', 'utf8')).output.categories.flatMap((category) => category.signals)
const ALWAYS = exampleSignals.filter((signal) => signal.importance_score >= 4.5).length
const OPTIONAL = exampleSignals.length - ALWAYS
import { readFile } from 'node:fs/promises'
import XLSX from 'xlsx'

test('edit mode opens a signal popup and saves wording into confirmed exports', async ({ page }) => {
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: 'Clear all' }).click()
  await page.locator('input[aria-label^="Send to Model 2:"]').first().check()
  const first = page.locator('.sd-signal-row').first()
  const original = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8')).output.categories[0].signals[0].signal
  await expect(page.getByRole('button', { name: /^Edit signal SIG/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.move(0, 0)
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCSS('background-color', 'rgb(161, 63, 55)')
  await expect(first.locator('details')).not.toHaveAttribute('open')
  await first.locator('summary').focus()
  await first.locator('summary').press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Edit signal' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Signal wording' })).toBeFocused()
  await dialog.getByRole('textbox', { name: 'Signal wording' }).fill('Discard this draft.')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(first.locator('summary')).toBeFocused()
  await expect(first).toContainText(original)
  await first.locator('summary').click()
  await dialog.getByRole('textbox', { name: 'Signal wording' }).fill('Asks which goal matters most.')
  await dialog.getByRole('button', { name: 'Save signal' }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await first.locator('summary').click()
  await expect(first.locator('.sd-signal-edit p').first()).toContainText(original)
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  const revised = page.locator('.sd-signal-row').first()
  await expect(revised).toContainText('Asks which goal matters most.')
  await page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 1}\\)`) }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const exported = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-example-preferences-v1')).selection_confirmation.catalogue)
  const signal = exported.categories.flatMap((category) => category.signals)[0]
  expect(signal.signal).toBe('Asks which goal matters most.')
  expect(signal.manual_edit.original_signal).toBe(original)
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled()
  const excelPending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Excel' }).click()
  const workbook = XLSX.read(await readFile(await (await excelPending).path()), { type: 'buffer' })
  expect(workbook.Sheets['Signal checklist'].D11.v).toBe('Asks which goal matters most.')
  const wordPending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Word' }).click()
  const archive = XLSX.CFB.read(await readFile(await (await wordPending).path()), { type: 'buffer' })
  expect(archive.FileIndex.find((file) => file.name === 'document.xml').content.toString()).toContain('Asks which goal matters most.')
  await page.evaluate(() => {
    const open = window.open.bind(window)
    window.open = (...args) => { const popup = open(...args); if (popup) popup.print = () => {}; return popup }
  })
  const popupPending = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Print / Save as PDF' }).click()
  const popup = await popupPending
  await expect(popup.getByText('Asks which goal matters most.', { exact: true })).toBeVisible()
  await popup.close()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await revised.locator('summary').click()
  await page.getByRole('dialog', { name: 'Edit signal' }).getByRole('button', { name: 'Restore original' }).click()
  await page.getByRole('dialog', { name: 'Edit signal' }).getByRole('button', { name: 'Save signal' }).click()
  await expect(revised.locator('.sd-signal-text')).toContainText(original)
  await expect(page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 1}\\)`) })).toBeEnabled()
  await expect(page.getByText(/selection has changed since it was sent/)).toBeVisible()
})

test('an old draft cannot overwrite a signal edited in another tab', async ({ context, page }) => {
  await context.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto('/tests/fixtures/researcher.html')
    await tab.getByRole('button', { name: 'Signal Discovery' }).click()
    await tab.getByRole('button', { name: 'Edit', exact: true }).click()
    await tab.locator('.sd-signal-row').first().locator('summary').click()
  }
  await page.getByRole('textbox', { name: 'Signal wording' }).fill('First draft.')
  await other.getByRole('textbox', { name: 'Signal wording' }).fill('Other tab wording.')
  await other.getByRole('button', { name: 'Save signal' }).click()
  await expect(page.locator('.sd-signal-row').first()).toContainText('Other tab wording.')
  await page.getByRole('button', { name: 'Save signal' }).click()
  await expect(page.getByRole('alert')).toContainText('edited in another tab')
})

test('background sync keeps edits and flags a changed source signal', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const serverRun = { ...example, id: 'signal-edit-sync', source: 'app', bundled: false, label: 'Sync edit test' }
  await page.addInitScript((run) => {
    localStorage.setItem('signal-discovery-runs', JSON.stringify([{ id: run.id, label: run.label, status: run.status, created_at: run.created_at }]))
    localStorage.setItem(`signal-discovery-run-${run.id}`, JSON.stringify(run))
  }, serverRun)
  let polls = 0
  await page.route('**/api/signal-discovery/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake' } })
    if (path.endsWith('/jobs')) { polls += 1; return route.fulfill({ json: { jobs: [{ run: serverRun, progress: { runId: serverRun.id, stage: 'done' } }] } }) }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  const first = page.locator('.sd-signal-row').first()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await first.locator('summary').click()
  await page.getByRole('dialog', { name: 'Edit signal' }).getByRole('textbox', { name: 'Signal wording' }).fill('Researcher revised this signal.')
  await page.getByRole('dialog', { name: 'Edit signal' }).getByRole('button', { name: 'Save signal' }).click()
  const nextPoll = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(nextPoll)
  await expect(first).toContainText('Researcher revised this signal.')
  serverRun.output = structuredClone(serverRun.output)
  serverRun.output.categories[0].signals[0].signal = 'A different source signal.'
  const changedPoll = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(changedPoll)
  await expect(page.getByRole('alert')).toContainText('original result changed')
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2/ })).toBeDisabled()
  await page.getByRole('button', { name: 'Discard outdated edits' }).click()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2/ })).toBeEnabled()
})
