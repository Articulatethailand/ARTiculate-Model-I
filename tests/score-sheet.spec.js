import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// signals scoring 4.5 or above are always sent to model 2 and have no tick box, so counts include them
const exampleSignals = JSON.parse(readFileSync('model1/sample-data/signal_discovery_example.json', 'utf8')).output.categories.flatMap((category) => category.signals)
const ALWAYS = exampleSignals.filter((signal) => signal.importance_score >= 4.5).length
const OPTIONAL = exampleSignals.length - ALWAYS
import { readFile } from 'node:fs/promises'
import XLSX from 'xlsx'
import { confirmSelection } from '../model1/src/selection.js'

test('previously locked selections open editable without changing the saved rubric', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const ids = example.output.categories.flatMap(category => category.signals.map(signal => signal.signal_id))
  const confirmation = confirmSelection(example.output, [ids[0]], { confirmedAt: '2026-12-16T00:00:00Z' })
  await page.addInitScript(({ ids, confirmation }) => {
    localStorage.setItem('signal-discovery-example-preferences-v1', JSON.stringify({ excluded_signal_ids: ids.slice(1), selection_confirmation: confirmation, rubric_publication: { rubric_id: 'existing-rubric', confirmed_at: confirmation.confirmed_at, storage: 'preview' } }))
  }, { ids, confirmation })
  await page.route('**/api/signal-discovery/**', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  const choices = page.locator('input[aria-label^="Send to Model 2:"]')
  await expect(choices).toHaveCount(OPTIONAL)
  await expect(choices.nth(1)).toBeEnabled()
  await choices.nth(1).check()
  await expect(page.getByText(/selection has changed since it was sent/)).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-example-preferences-v1')))
  expect(saved.selection_confirmation).toEqual(confirmation)
  expect(saved.rubric_publication.rubric_id).toBe('existing-rubric')
  await expect(page.getByRole('button', { name: 'Unlock selection (testing)' })).toHaveCount(0)
})

test('confirmed signals export as checkbox checklists in PDF, Word and Excel', async ({ page }) => {
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: 'Clear all' }).click()
  // clear all keeps the always included signals
  await expect(page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS}\\)`) })).toBeEnabled()
  const choices = page.locator('input[aria-label^="Send to Model 2:"]')
  const chosen = (await choices.nth(0).getAttribute('aria-label')).replace('Send to Model 2: ', '')
  const other = (await choices.nth(1).getAttribute('aria-label')).replace('Send to Model 2: ', '')
  const excluded = (await choices.nth(2).getAttribute('aria-label')).replace('Send to Model 2: ', '')
  await choices.nth(0).check()
  await choices.nth(1).check()
  const downloads = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  await page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 2}\\)`) }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await expect(page.getByRole('button', { name: '✓ Sent to Model 2' })).toBeDisabled()
  expect(downloads).toEqual([])
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await expect(page.getByRole('button', { name: '✓ Sent to Model 2' })).toBeDisabled()
  // Avoid opening the system print dialog while Playwright generates a PDF for inspection.
  await page.evaluate(() => {
    const open = window.open.bind(window)
    window.open = (...args) => { const popup = open(...args); if (popup) popup.print = () => {}; return popup }
  })
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Print / Save as PDF' }).click()
  const sheet = await opened
  await expect(sheet.getByRole('heading', { name: 'Communication checklist' })).toBeVisible()
  await expect(sheet.getByText(chosen, { exact: true })).toBeVisible()
  await expect(sheet.getByText(other, { exact: true })).toBeVisible()
  await expect(sheet.getByText(excluded, { exact: true })).toHaveCount(0)
  await expect(sheet.getByText('Comments / evidence').first()).toBeVisible()
  await expect(sheet.getByRole('columnheader', { name: 'Observed' }).first()).toBeVisible()
  await expect(sheet.getByRole('checkbox', { name: /^Observed:/ })).toHaveCount(ALWAYS + 2)
  await expect(sheet.getByText('Scoring scale:')).toHaveCount(0)
  await expect(sheet.getByText(`${ALWAYS + 2} selected signals`, { exact: false })).toBeVisible()
  const pdf = await sheet.pdf({ format: 'A4', printBackground: true })
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  await sheet.close()
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Word' }).click()
  const download = await waiting
  expect(download.suggestedFilename()).toMatch(/^score_sheet_.*\.docx$/)
  const archive = XLSX.CFB.read(await readFile(await download.path()), { type: 'buffer' })
  const xml = archive.FileIndex.find((file) => file.name === 'document.xml').content.toString()
  expect(xml).toContain(chosen)
  expect(xml).toContain(other)
  expect(xml).not.toContain(excluded)
  expect(xml).toContain('Comments / evidence')
  expect(xml).toContain('<w14:checkbox>')
  expect(xml).not.toContain('Scoring scale:')
  expect(xml).not.toContain('Spoke very fast throughout, hard to follow even for me.')
  const excelPending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Excel' }).click()
  const excelFile = await excelPending
  expect(excelFile.suggestedFilename()).toMatch(/^signal_checklist_.*\.xlsx$/)
  const excelBytes = await readFile(await excelFile.path())
  const excel = XLSX.read(excelBytes, { type: 'buffer' })
  const rows = XLSX.utils.sheet_to_json(excel.Sheets['Signal checklist'], { header: 1, range: 'A1:F12', blankrows: true, defval: null })
  const signalRows = rows.slice(10)
  expect(signalRows).toHaveLength(2)
  expect(signalRows.map((row) => row[3])).toEqual([chosen, other])
  expect(signalRows.every((row) => row[4] === false)).toBe(true)
  const excelZip = XLSX.CFB.read(excelBytes, { type: 'buffer' })
  expect(XLSX.CFB.find(excelZip, 'featurePropertyBag.xml')).toBeTruthy()
  await expect(choices).toHaveCount(OPTIONAL)
  await expect(choices.nth(0)).toBeEnabled()
  await expect(choices.nth(1)).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  await expect(choices.nth(0)).toBeChecked()
  await expect(choices.nth(1)).toBeChecked()
  await expect(choices.nth(2)).not.toBeChecked()
  await choices.nth(2).check()
  await expect(page.getByText(/selection has changed since it was sent/)).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 3}\\)`) })).toBeEnabled()
  await choices.nth(2).uncheck()
  await expect(page.getByRole('button', { name: '✓ Sent to Model 2' })).toBeDisabled()
  await choices.nth(2).check()
  await page.getByRole('button', { name: new RegExp(`Confirm & send to Model 2 \\(${ALWAYS + 3}\\)`) }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const rubrics = await page.evaluate(() => JSON.parse(localStorage.getItem('articulate-rubric-scoring-v17')).rubrics)
  expect(rubrics.map(r => r.components.length)).toEqual([ALWAYS + 2, ALWAYS + 3])
  await expect(page.getByRole('button', { name: 'Unlock selection (testing)' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Download Model 2 file again' })).toHaveCount(0)
})

test('a confirmed background result survives syncing and a reload', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const serverRun = { ...example, id: 'background-confirmation-test', source: 'app', bundled: false, label: 'Background confirmation test' }
  await page.addInitScript((run) => {
    if (sessionStorage.getItem('background-confirmation-seeded')) return
    sessionStorage.setItem('background-confirmation-seeded', 'yes')
    localStorage.setItem('signal-discovery-runs', JSON.stringify([{ id: run.id, label: run.label, status: run.status, created_at: run.created_at }]))
    localStorage.setItem(`signal-discovery-run-${run.id}`, JSON.stringify(run))
  }, serverRun)
  let polls = 0
  await page.route('**/api/signal-discovery/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake' } })
    if (path.endsWith('/jobs')) {
      polls += 1
      return route.fulfill({ json: { jobs: [{ run: serverRun, progress: { runId: serverRun.id, stage: 'done' } }] } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-run-background-confirmation-test')).selection_confirmation)
  await expect(page.getByRole('button', { name: 'Select all', exact: true })).toBeEnabled()
  const target = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(target)
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled()
  const originalText = serverRun.output.categories[0].signals[0].signal
  serverRun.output = structuredClone(serverRun.output)
  serverRun.output.categories[0].signals[0].signal = 'Changed in a later source result.'
  const nextPoll = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(nextPoll)
  await expect(page.getByText(/selection has changed since it was sent/)).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Send to Model 2: Changed in a later source result.', exact: true })).toBeEnabled()
  const frozen = await page.evaluate(() => JSON.parse(localStorage.getItem('signal-discovery-run-background-confirmation-test')).selection_confirmation)
  expect(frozen).toEqual(saved)
  expect(frozen.catalogue.categories[0].signals[0].signal).toBe(originalText)
  const wordPending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Word' }).click()
  const archive = XLSX.CFB.read(await readFile(await (await wordPending).path()), { type: 'buffer' })
  const xml = archive.FileIndex.find((file) => file.name === 'document.xml').content.toString()
  expect(xml).toContain('Changed in a later source result.')
  const unlockedPoll = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(unlockedPoll)
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('checkbox', { name: 'Send to Model 2: Changed in a later source result.', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Unlock selection (testing)' })).toHaveCount(0)
})

test('confirming in one tab leaves the shared selection editable in another tab', async ({ context, page }) => {
  await context.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto('/tests/fixtures/researcher.html')
    await tab.getByRole('button', { name: 'Signal Discovery' }).click()
    await expect(tab.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ })).toBeEnabled()
  }
  await page.locator('input[aria-label^="Send to Model 2:"]').first().uncheck()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ })).toBeEnabled()
  await expect(other.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ })).toBeEnabled()
  await page.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ }).click()
  await expect(other.getByText('These signals have already been sent to Model 2 in this browser’s preview.')).toBeVisible()
  await expect(other.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await expect(other.locator('input[aria-label^="Send to Model 2:"]').first()).toBeEnabled()
  await expect(other.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  await other.locator('input[aria-label^="Send to Model 2:"]').first().check()
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await expect(page.locator('input[aria-label^="Send to Model 2:"]').first()).toBeChecked()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(44\)/ })).toBeEnabled()
  await expect(page.getByText(/selection has changed since it was sent/)).toBeVisible()
})

test('a selection changed before the storage listener attaches is reconciled on opening', async ({ page }) => {
  const example = JSON.parse(await readFile('model1/sample-data/signal_discovery_example.json', 'utf8'))
  await page.addInitScript(id => {
    const add = window.addEventListener.bind(window)
    let changed = false
    window.addEventListener = (type, ...args) => {
      if (type === 'storage' && !changed) {
        changed = true
        localStorage.setItem('signal-discovery-example-preferences-v1', JSON.stringify({ excluded_signal_ids: [id] }))
      }
      return add(type, ...args)
    }
  }, example.output.categories[0].signals[0].signal_id)
  await page.route('**/api/signal-discovery/**', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('button', { name: /Confirm & send to Model 2 \(43\)/ })).toBeEnabled()
  await expect(page.locator('input[aria-label^="Send to Model 2:"]').first()).not.toBeChecked()
})
