import { test, expect } from '@playwright/test'
import { blockExternalRequests, firstRecording } from './helpers/preview.js'

test('local demo traverses annotation, scoring, benchmark and evaluation without Supabase', async ({ page }) => {
  await blockExternalRequests(page)
  await page.goto('/')
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await page.getByRole('button', { name: 'Facilitator Assessment', exact: true }).click()
  await page.getByRole('button', { name: 'Load demo data', exact: true }).click()
  await expect(page.getByText('7 submitted assessments')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Recording', exact: true })).toHaveValue('TA-DEMO-001')

  await page.getByRole('button', { name: 'Expert', exact: true }).click()
  await page.getByLabel('Select all unused assessments').check()
  await page.getByRole('button', { name: 'Add to benchmark', exact: true }).click()
  await expect(page.getByText('5 in benchmark')).toBeVisible()

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByLabel('Select all unused assessments').check()
  await page.getByRole('button', { name: 'Evaluate selected', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Results', exact: true })).toBeVisible()
  const results = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Results', exact: true }) })
  await expect(results.getByRole('row').filter({ hasText: 'DEMO-N1' })).toContainText('60.0%')
  await expect(results.getByRole('row').filter({ hasText: 'DEMO-N2' })).toContainText('20.0%')
  await expect(results.getByText('Pending validation')).toHaveCount(2)

  await page.getByRole('button', { name: 'Load demo data', exact: true }).click()
  await expect(page.getByText('7 submitted assessments')).toBeVisible()
  await expect(page.getByLabel('Select all unused assessments')).toBeDisabled()

  await page.getByLabel('Preview as', { exact: true }).selectOption('expert_facilitator')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(firstRecording)
  await expect(page.getByLabel('5 notes', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Scoring', exact: true }).click()
  await page.getByLabel('Preview facilitator ID', { exact: true }).fill('DEMO-E1')
  await page.getByRole('combobox', { name: 'Rubric', exact: true }).selectOption({ label: 'Trusted Advisor example · 1' })
  await expect(page.getByText('Submitted', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Understanding customer needs', { exact: true })).toHaveValue('4')
})
