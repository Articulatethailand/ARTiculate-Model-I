import { test, expect } from '@playwright/test'
import { firstRecording, blockExternalRequests } from './helpers/preview.js'

const youtubeRecording = 'synthetic-youtube-a'
const otherYoutubeRecording = 'synthetic-youtube-b'
const sessionKey = 'articulate-preview-session-' + youtubeRecording

async function openYouTubePreview(page) {
  await blockExternalRequests(page)
  await page.addInitScript(() => {
    localStorage.setItem('articulate-preview-recordings', JSON.stringify([
      { id: 'synthetic-youtube-a', recording_code: 'SYNTHETIC-YT-A', external_video_url: 'https://youtu.be/SYNTHETIC01', video_status: 'ready' },
      { id: 'synthetic-youtube-b', recording_code: 'SYNTHETIC-YT-B', external_video_url: 'https://youtu.be/SYNTHETIC02', video_status: 'ready' },
    ]))
    window.YT = {
      Player: class {
        constructor(target, options) {
          this.time = options.videoId === 'SYNTHETIC01' ? 17.25 : 42.75
          this.iframe = document.createElement('iframe')
          this.iframe.title = 'Synthetic YouTube ' + options.videoId
          // YouTube replaces its target node and removes the iframe on destroy.
          target.replaceWith(this.iframe)
          setTimeout(() => {
            if (this.iframe.isConnected) options.events.onReady({ target: this })
          }, 0)
        }
        getCurrentTime() { return this.time }
        getDuration() { return 120 }
        seekTo(seconds) { this.time = seconds }
        destroy() { this.iframe.remove() }
      },
    }
  })
  await page.goto('/')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(youtubeRecording)
  await expect(page.getByRole('button', { name: /Add note at current time/ })).toBeEnabled()
}

test('YouTube notes save as drafts, reopen, and complete through the existing save controls', async ({ page }) => {
  await openYouTubePreview(page)
  await page.getByRole('button', { name: /Add note at current time/ }).click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await composer.getByRole('textbox').fill('Synthetic YouTube observation.')
  await composer.getByRole('button', { name: /Add note/ }).click()
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), sessionKey)
  expect(saved.recordingId).toBe(youtubeRecording)
  expect(saved.status).toBe('draft')
  expect(saved.notes[0].timestampSeconds).toBe(17.25)
  expect(saved.notes[0].text).toBe('Synthetic YouTube observation.')

  await page.reload()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption(youtubeRecording)
  const observation = page.getByRole('textbox', { name: 'Observation at 00:17', exact: true })
  await expect(observation).toHaveValue('Synthetic YouTube observation.')
  await observation.fill('Edited synthetic YouTube observation.')
  await page.getByRole('button', { name: /Save notes/ }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await page.getByRole('button', { name: 'Complete session', exact: true }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  const completed = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), sessionKey)
  expect(completed.status).toBe('completed')
  expect(completed.notes[0].text).toBe('Edited synthetic YouTube observation.')
})

test('switching YouTube recordings and leaving their workspace preserves the player container', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await openYouTubePreview(page)
  const recording = page.getByRole('combobox', { name: 'Recording', exact: true })
  await recording.selectOption(otherYoutubeRecording)
  await expect(page.getByRole('button', { name: /Add note at current time/ })).toBeEnabled()
  await expect(page.locator('iframe[title="Synthetic YouTube SYNTHETIC02"]')).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(1)
  await page.getByRole('button', { name: /Add note at current time/ }).click()
  const composer = page.getByRole('region', { name: 'New observation' })
  await expect(composer.locator('.captured-time')).toHaveText('00:42')
  await composer.getByRole('button', { name: 'Cancel', exact: true }).click()

  await recording.selectOption(firstRecording)
  await expect(page.getByRole('button', { name: /Select local video/ })).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(0)
  await recording.selectOption(youtubeRecording)
  await expect(page.getByRole('button', { name: /Add note at current time/ })).toBeEnabled()
  await page.getByLabel('Preview as', { exact: true }).selectOption('researcher')
  await expect(page.getByRole('button', { name: /^Add recording/ })).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(0)
  expect(errors).toEqual([])
})
