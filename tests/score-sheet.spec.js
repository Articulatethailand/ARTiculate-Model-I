import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import XLSX from 'xlsx'

test('confirmed signals export as checkbox checklists in PDF, Word and Excel', async ({ page }) => {
  await page.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(0\)/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Print / Save as PDF' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Download Word' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Download Excel' })).toHaveCount(0)
  const choices = page.locator('input[aria-label^="Send to Model 2:"]')
  const chosen = (await choices.nth(0).getAttribute('aria-label')).replace('Send to Model 2: ', '')
  const other = (await choices.nth(1).getAttribute('aria-label')).replace('Send to Model 2: ', '')
  const excluded = (await choices.nth(2).getAttribute('aria-label')).replace('Send to Model 2: ', '')
  await choices.nth(0).check()
  await choices.nth(1).check()
  const handoffPending = page.waitForEvent('download')
  await page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(2\)/ }).click()
  const firstDownload = await handoffPending
  const handoff = JSON.parse(await readFile(await firstDownload.path(), 'utf8'))
  expect(handoff.selection.selected_signals).toBe(2)
  await expect(page.getByText('Selection locked', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('Selection locked', { exact: true })).toBeVisible()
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
  await expect(sheet.getByText('Comments / evidence')).toBeVisible()
  await expect(sheet.getByRole('columnheader', { name: 'Observed' })).toBeVisible()
  await expect(sheet.getByRole('checkbox', { name: /^Observed:/ })).toHaveCount(2)
  await expect(sheet.getByText('Scoring scale:')).toHaveCount(0)
  await expect(sheet.getByText('2 selected signals', { exact: false })).toBeVisible()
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
  await expect(choices).toHaveCount(2)
  await expect(choices.nth(0)).toBeDisabled()
  await expect(choices.nth(1)).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  await page.getByRole('button', { name: 'Unlock selection (testing)' }).click()
  await expect(choices).toHaveCount(44)
  await expect(choices.nth(0)).toBeChecked()
  await expect(choices.nth(1)).toBeChecked()
  await expect(choices.nth(2)).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Download Word' })).toHaveCount(0)
  await choices.nth(2).check()
  const updatedPending = page.waitForEvent('download')
  await page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(3\)/ }).click()
  const updated = JSON.parse(await readFile(await (await updatedPending).path(), 'utf8'))
  expect(updated.selection.selected_signals).toBe(3)
  expect(JSON.parse(await readFile(await firstDownload.path(), 'utf8')).selection.selected_signals).toBe(2)
  await expect(page.getByText('Selection locked', { exact: true })).toBeVisible()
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
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(44\)/ }).click()
  await pending
  await expect(page.getByText('Selection locked', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Select all', exact: true })).toBeDisabled()
  const target = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(target)
  await expect(page.getByText('Selection locked', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('Selection locked', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled()
  const originalText = serverRun.output.categories[0].signals[0].signal
  serverRun.output = structuredClone(serverRun.output)
  serverRun.output.categories[0].signals[0].signal = 'Changed in a later source result.'
  const nextPoll = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(nextPoll)
  await expect(page.getByText('The original run changed after locking.', { exact: false })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: `Send to Model 2: ${originalText}`, exact: true })).toBeDisabled()
  await expect(page.getByText('Changed in a later source result.', { exact: true })).toHaveCount(0)
  const redownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Model 2 file again' }).click()
  const frozen = JSON.parse(await readFile(await (await redownload).path(), 'utf8'))
  expect(frozen.categories[0].signals[0].signal).toBe(originalText)
  const wordPending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Word' }).click()
  const archive = XLSX.CFB.read(await readFile(await (await wordPending).path()), { type: 'buffer' })
  const xml = archive.FileIndex.find((file) => file.name === 'document.xml').content.toString()
  expect(xml).toContain(originalText)
  expect(xml).not.toContain('Changed in a later source result.')
  await page.getByRole('button', { name: 'Unlock selection (testing)' }).click()
  await expect(page.getByRole('checkbox', { name: 'Send to Model 2: Changed in a later source result.', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled()
  const unlockedPoll = polls + 1
  await expect.poll(() => polls).toBeGreaterThanOrEqual(unlockedPoll)
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('checkbox', { name: 'Send to Model 2: Changed in a later source result.', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Unlock selection (testing)' })).toHaveCount(0)
})

test('locking in one tab disables selection changes in another tab', async ({ context, page }) => {
  await context.route('**/api/signal-discovery/**', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto('/tests/fixtures/researcher.html')
    await tab.getByRole('button', { name: 'Signal Discovery' }).click()
    await expect(tab.getByRole('button', { name: /Confirm, lock & export for Model 2 \(44\)/ })).toBeEnabled()
  }
  await page.locator('input[aria-label^="Send to Model 2:"]').first().uncheck()
  await expect(page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(43\)/ })).toBeEnabled()
  await expect(other.getByRole('button', { name: /Confirm, lock & export for Model 2 \(43\)/ })).toBeEnabled()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(43\)/ }).click()
  await pending
  await expect(other.getByText('Selection locked', { exact: true })).toBeVisible()
  await expect(other.getByRole('button', { name: 'Clear all' })).toBeDisabled()
  await expect(other.locator('input[aria-label^="Send to Model 2:"]').first()).toBeDisabled()
  await expect(other.getByRole('button', { name: 'Download Word' })).toBeEnabled()
  await other.getByRole('button', { name: 'Unlock selection (testing)' }).click()
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeEnabled()
  await expect(page.locator('input[aria-label^="Send to Model 2:"]').first()).toBeEnabled()
  await expect(page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(43\)/ })).toBeEnabled()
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
  await expect(page.getByRole('button', { name: /Confirm, lock & export for Model 2 \(43\)/ })).toBeEnabled()
  await expect(page.locator('input[aria-label^="Send to Model 2:"]').first()).not.toBeChecked()
})
