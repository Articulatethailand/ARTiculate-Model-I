import { test, expect } from '@playwright/test'
import * as XLSX from 'xlsx'

function testWorkbook(featureName = 'Recognises confusion') {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['Category', 'Feature name', 'Observable behaviour', 'Example (optional)'],
    ['Awareness', featureName, 'Acknowledges the customer is confused', 'Shall I explain again?'],
  ]), 'Features')
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })
}

test('import and save optional context; a run includes both master and optional features', async ({ page }) => {
  let submitted = null
  await page.route('**/api/signal-discovery/**', (route) => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake-model' } })
    if (path.endsWith('/jobs') && req.method() === 'GET') return route.fulfill({ json: { jobs: [] } })
    if (path.endsWith('/jobs') && req.method() === 'POST') {
      submitted = req.postDataJSON()
      return route.fulfill({ status: 202, json: { run: submitted.run, progress: { runId: submitted.run.id, stage: 'tagging', done: 0, total: submitted.notes.length } } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  const step = page.getByRole('region', { name: 'Research context' })
  await expect(step.getByRole('combobox', { name: 'Optional context' })).toHaveValue('')
  await expect(step.getByRole('button', { name: 'Create context' })).toHaveCount(0)
  await expect(step.getByRole('heading', { name: 'Master feature list' })).toBeVisible()
  const notesStep = page.locator('.sd-steps > .sd-card').nth(2)
  await expect(notesStep.getByRole('heading', { name: 'Choose the notes' })).toBeVisible()
  await expect(notesStep.getByRole('heading', { name: 'Master feature list' })).toHaveCount(0)
  const boxes = await page.locator('.sd-steps > .sd-card').evaluateAll((cards) => cards.map((card) => { const { x, y, width, height } = card.getBoundingClientRect(); return { x, y, width, height } }))
  expect(boxes).toHaveLength(4)
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height)
    expect(boxes[i].x).toBeCloseTo(boxes[0].x, 0)
    expect(boxes[i].width).toBeCloseTo(boxes[0].width, 0)
  }
  const download = page.waitForEvent('download')
  await step.getByRole('button', { name: 'Download context template' }).click()
  expect((await download).suggestedFilename()).toBe('signal_discovery_context_template.xlsx')
  await step.locator('input[accept=".xlsx"]').setInputFiles({ name: 'awareness.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: testWorkbook() })
  await step.getByLabel('Context name').fill('Awareness study')
  await expect(step.getByText('Recognises confusion')).toHaveCount(0)
  await expect(page.getByText('Save or cancel the imported context (step 2).')).toBeVisible()
  await step.getByRole('button', { name: 'Save and use context' }).click()
  await expect(step.getByText('Context saved in this browser and selected.')).toBeVisible()
  await expect(step.getByText('1 imported feature included')).toBeVisible()
  await step.locator('input[accept=".xlsx"]').setInputFiles({ name: 'awareness-revised.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: testWorkbook('Revised feature') })
  await step.getByLabel('Context name').fill('Awareness revised')
  await step.getByRole('button', { name: 'Save and use context' }).click()
  const originalId = await step.getByRole('option', { name: /Awareness study/ }).getAttribute('value')
  await step.getByRole('combobox', { name: 'Optional context' }).selectOption(originalId)
  await page.getByLabel('Sample notes (fake)').check()
  await page.getByRole('button', { name: 'Find signals' }).click()
  await expect.poll(() => submitted).not.toBeNull()
  expect(submitted.catalogue.features.some((feature) => feature.id === 'G001')).toBeTruthy()
  expect(submitted.catalogue.features.find((feature) => feature.id === 'F001').name).toBe('Recognises confusion')
  expect(submitted.catalogue.features.find((feature) => feature.id === 'F001').behaviour).toBe('Acknowledges the customer is confused')
  expect(submitted.run.catalogue_snapshot.optional_context.name).toBe('Awareness study')
  await page.reload()
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByRole('option', { name: /Awareness study/ })).toHaveCount(1)
})


test('master context can be excluded while the imported context remains usable', async ({ page }) => {
  let submitted = null
  await page.addInitScript(() => localStorage.setItem('signal-discovery-optional-contexts-v1', JSON.stringify([{ id: 'awareness', name: 'Awareness study', created_at: '2026-12-17T00:00:00Z', features: [{ category: 'Awareness', name: 'Recognises confusion', behaviour: 'Acknowledges confusion', example: '' }] }])))
  await page.route('**/api/signal-discovery/**', (route) => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake-model' } })
    if (path.endsWith('/jobs') && req.method() === 'GET') return route.fulfill({ json: { jobs: [] } })
    if (path.endsWith('/jobs') && req.method() === 'POST') {
      submitted = req.postDataJSON()
      return route.fulfill({ status: 202, json: { run: submitted.run, progress: { runId: submitted.run.id, stage: 'tagging', done: 0, total: submitted.notes.length } } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByLabel('Sample notes (fake)').check()
  await page.getByRole('checkbox', { name: 'Include master context' }).uncheck()
  await expect(page.getByText('Include the master context or select an imported context (step 2).')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Find signals' })).toBeDisabled()
  await page.getByRole('combobox', { name: 'Optional context' }).selectOption('awareness')
  await expect(page.getByRole('heading', { name: 'Master feature list' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Find signals' }).click()
  await expect.poll(() => submitted).not.toBeNull()
  expect(submitted.catalogue.features.map((item) => item.id)).toEqual(['F001'])
  expect(submitted.catalogue.competencies).toEqual([])
  expect(submitted.catalogue.includes_master).toBe(false)
  expect(submitted.run.catalogue_snapshot.optional_context.name).toBe('Awareness study')
  await expect(page.getByText('Context used: Awareness study.')).toBeVisible()
})


test('new runs use the built-in master even if an old uploaded list remains in the browser', async ({ page }) => {
  let submitted = null
  await page.addInitScript(() => localStorage.setItem('signal-discovery-feature-list', JSON.stringify({ label: 'old upload', source: 'file', sha256: 'old-hash', features: [{ id: 'X001', category: 'Old', name: 'Old feature', behaviour: 'Old behaviour' }], competencies: [] })))
  await page.route('**/api/signal-discovery/**', (route) => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake-model' } })
    if (path.endsWith('/jobs') && req.method() === 'GET') return route.fulfill({ json: { jobs: [] } })
    if (path.endsWith('/jobs') && req.method() === 'POST') {
      submitted = req.postDataJSON()
      return route.fulfill({ status: 202, json: { run: submitted.run, progress: { runId: submitted.run.id, stage: 'tagging', done: 0, total: submitted.notes.length } } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  const step = page.getByRole('region', { name: 'Research context' })
  // the master list shows a green available pill once it has loaded
  const available = step.locator('.sd-light-ok', { hasText: 'Available' })
  await expect(available).toBeVisible()
  await expect(step.getByText(/^\d+ features$/)).toBeVisible()
  await expect(step.getByRole('button', { name: 'Load a newer version' })).toHaveCount(0)
  await expect(step.locator('input[accept=".xlsx,.json"]')).toHaveCount(0)
  await page.getByLabel('Sample notes (fake)').check()
  await page.getByRole('button', { name: 'Find signals' }).click()
  await expect.poll(() => submitted).not.toBeNull()
  expect(submitted.catalogue.features.some((feature) => feature.id === 'G001')).toBe(true)
  expect(submitted.catalogue.features.some((feature) => feature.id === 'X001')).toBe(false)
})
