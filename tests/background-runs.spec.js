import { test, expect } from '@playwright/test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

test('a background run reconnects after its tab closes', async ({ context, page }) => {
  let job = null
  await context.route('**/api/signal-discovery/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'fake-model' } })
    if (path.endsWith('/jobs') && request.method() === 'GET') return route.fulfill({ json: { jobs: job ? [job] : [] } })
    if (path.endsWith('/jobs') && request.method() === 'POST') {
      const { run, notes } = request.postDataJSON()
      run.file_notes = notes
      run.tags = {}; run.checks = {}; run.status = 'running'
      job = { run, progress: { runId: run.id, stage: 'tagging', message: 'Working', done: 1, total: notes.length } }
      return route.fulfill({ status: 202, json: job })
    }
    if (path.endsWith('/stop') && request.method() === 'POST' && job) {
      job.run.status = 'stopped'
      job.progress = { ...job.progress, stage: 'stopped', message: '' }
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } })
  })
  await page.goto('/tests/fixtures/researcher.html')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(page.getByText('Double-check every note')).toHaveCount(0)
  await page.getByLabel('Sample notes (fake)').check()
  await page.getByRole('button', { name: /Find signals/ }).click()
  await expect(page.getByText('You can close this tab or use another app.')).toBeVisible()
  expect(job).not.toBeNull()
  expect(job.run.config.checkModel).toBeUndefined()
  const runLabel = job.run.label
  await page.close()
  const reopened = await context.newPage()
  await reopened.goto('/tests/fixtures/researcher.html')
  await reopened.getByRole('button', { name: 'Signal Discovery' }).click()
  await expect(reopened.getByText(runLabel).first()).toBeVisible()
  await expect(reopened.getByText('You can close this tab or use another app.')).toBeVisible()
  await reopened.getByRole('button', { name: 'Stop' }).click()
  await expect(reopened.getByRole('button', { name: 'Resume' })).toBeVisible({ timeout: 7000 })
})

test('checkpoint files are not served as public assets', async ({ request }) => {
  const directory = join(process.cwd(), 'model1/output/signal-discovery-jobs')
  const name = `synthetic-test-${randomUUID()}.json`
  const file = join(directory, name)
  mkdirSync(directory, { recursive: true })
  writeFileSync(file, '{"private":"synthetic"}')
  try {
    const response = await request.get(`/model1/output/signal-discovery-jobs/${name}`)
    expect(response.status()).toBe(403)
  } finally { rmSync(file, { force: true }) }
})
