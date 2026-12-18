// Takes the screenshots for docs/user-guide/index.html.
//
// Usage (from the repository root, with the app running):
//   npm run dev                                   # in one terminal
//   APP_URL=http://localhost:5173 node docs/user-guide/capture/capture.mjs
//
// The app's database, the AI service and YouTube are replaced by fake stand-ins
// inside the browser (see fake-backend.mjs). Every name and note is invented
// (see fake-data.mjs). Nothing is read from or written to a real database.
//
// Signal Discovery is shown as it behaves on the hosted website (the run happens
// in the browser tab). That needs the hosted relay code from PR #25 in the app.

import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { FAKE_SUPABASE_MODULE, FAKE_YOUTUBE_API, fakeRelayReply } from './fake-backend.mjs'
import { IDS, PEOPLE, RECORDINGS, RUBRIC, database } from './fake-data.mjs'

const APP = process.env.APP_URL || 'http://localhost:5173'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'images')
const VIEWPORT = { width: 1440, height: 900 }
const REVIEW_HEIGHT = 470 // the Review page is short, so its screenshot is cropped
const boxes = {}
const done = []

const browser = await chromium.launch()

async function open({ as = null, db = database(), profile = true, relay = {} } = {}) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'Asia/Singapore' })
  const person = as ? PEOPLE.find((p) => p.id === IDS[as]) : null
  // An account with no profile row shows the 'Account not set up' screen.
  if (person && !profile) db = { ...db, profiles: db.profiles.filter((p) => p.id !== person.id) }
  await context.addInitScript((state) => {
    window.__FAKE__ = state
    window.__ARTICULATE_SIGNAL_MODE__ = 'hosted'
  }, { db, userId: person?.id || null, profileId: profile ? person?.id || null : null, userEmail: person?.email })
  const allowed = new Set([new URL(APP).hostname, 'fonts.googleapis.com', 'fonts.gstatic.com'])
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.href === 'https://www.youtube.com/iframe_api') return route.fulfill({ contentType: 'application/javascript', body: FAKE_YOUTUBE_API })
    return allowed.has(url.hostname) ? route.fallback() : route.abort()
  })
  await context.route('**/src/lib/supabaseClient.js*', (route) => route.fulfill({ contentType: 'application/javascript', body: FAKE_SUPABASE_MODULE }))
  const calls = { tags: 0 }
  let release
  const held = new Promise((resolve) => { release = resolve })
  await context.route('**/api/signal-discovery/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/status')) return route.fulfill({ json: { model: 'default' } })
    if (!path.endsWith('/chat')) return route.fulfill({ status: 404, json: { error: 'Not found' } })
    const body = route.request().postDataJSON()
    if (body.messages[0].content.includes('Decide which communication features')) {
      calls.tags += 1
      if (calls.tags > (relay.holdAfterTags ?? Infinity)) await held
      if (relay.delayMs) await new Promise((resolve) => setTimeout(resolve, relay.delayMs))
    }
    return route.fulfill({ json: fakeRelayReply(body) })
  })
  const page = await context.newPage()
  page.on('dialog', (dialog) => dialog.accept())
  return { context, page, calls, release }
}

async function shot(target, name, options = {}) {
  const file = join(OUT, `${name}.png`)
  if ('screenshot' in target && 'goto' in target) await target.screenshot({ path: file, ...options })
  else { await target.scrollIntoViewIfNeeded(); await target.screenshot({ path: file, ...options }) }
  done.push(name)
  console.log('  saved', name)
}

// Records where an element sits on a full-viewport screenshot, as percentages, for numbered markers.
// height: the height of the saved image when it is cropped from the top of the viewport.
async function mark(page, image, key, locator, height = VIEWPORT.height) {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`No box for ${image}/${key}`)
  const pct = (value, total) => Math.round((value / total) * 1000) / 10
  boxes[image] = boxes[image] || {}
  boxes[image][key] = { left: pct(box.x, VIEWPORT.width), top: pct(box.y, height), width: pct(box.width, VIEWPORT.width), height: pct(box.height, height) }
}

const recordingLabel = (code) => {
  const r = RECORDINGS.find((x) => x.recording_code === code)
  return `${r.recording_code} — ${r.display_name}`
}

await mkdir(OUT, { recursive: true })

// ---------- Signing in ----------
console.log('Sign-in screens')
{
  const { context, page } = await open()
  await page.goto(APP)
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor()
  await shot(page, 'sign-in')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Name').fill('Sam Lee')
  await page.getByLabel('Email').fill('sam.sample@example.test')
  await page.getByLabel('Password', { exact: true }).fill('sample-password')
  await shot(page, 'create-account')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: 'Check your email' }).waitFor()
  await shot(page, 'check-email')
  await context.close()
}
{
  const { context, page } = await open({ as: 'sam', profile: false })
  await page.goto(APP)
  await page.getByRole('heading', { name: 'Account not set up.' }).waitFor()
  await shot(page, 'account-not-set-up')
  await context.close()
}

// ---------- New facilitator ----------
console.log('New facilitator')
{
  const { context, page } = await open({ as: 'sam', db: database({ recordings: [] }) })
  await page.goto(APP)
  await page.getByRole('heading', { name: 'No recordings yet' }).waitFor()
  await shot(page, 'nf-no-recordings')
  await context.close()
}
{
  const { context, page } = await open({ as: 'sam' })
  await page.goto(APP)
  await page.getByRole('heading', { name: 'Choose a recording' }).waitFor()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption({ label: recordingLabel('TA-SAMPLE-002') })
  await page.getByRole('heading', { name: 'Rubric scoring' }).waitFor()
  await page.getByRole('combobox', { name: 'Rubric' }).selectOption({ label: RUBRIC.name })
  await page.getByText('Tick each signal you observed.').waitFor()
  await page.waitForTimeout(300)
  await shot(page, 'nf-workspace')
  for (const id of ['S01', 'S02', 'S04', 'S06', 'S08']) {
    const label = RUBRIC.components.find((c) => c.id === id).label
    await page.getByRole('checkbox', { name: `Observed: ${label}` }).check()
  }
  await page.getByRole('checkbox', { name: /I assessed every signal/ }).check()
  const panel = page.locator('.rubric-scoring')
  await shot(panel, 'nf-checklist-ready')
  await page.getByRole('button', { name: 'Submit checklist' }).click()
  await page.getByText('Scores submitted').waitFor()
  await shot(panel, 'nf-submitted')
  await context.close()
}

// ---------- Expert facilitator ----------
console.log('Expert facilitator')
{
  const { context, page } = await open({ as: 'grace' })
  await page.goto(APP)
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption({ label: recordingLabel('TA-SAMPLE-003') })
  const capture = page.getByRole('button', { name: 'Add note at current time' })
  await capture.waitFor()
  await page.waitForFunction(() => !document.querySelector('.ws-capture')?.disabled)
  await page.waitForTimeout(400)
  await mark(page, 'ex-workspace', 'picker', page.locator('.ws-picker'))
  await mark(page, 'ex-workspace', 'tabs', page.locator('.rw-workspace-tabs'))
  await mark(page, 'ex-workspace', 'video', page.locator('.ws-player .video-frame'))
  await mark(page, 'ex-workspace', 'capture', capture)
  await mark(page, 'ex-workspace', 'notes', page.locator('.ws-notes-head'))
  await mark(page, 'ex-workspace', 'save', page.locator('.ws-foot-actions'))
  await shot(page, 'ex-workspace')
  await capture.click()
  await page.getByPlaceholder('What did you notice at this moment?').fill('Asked what the customer wants from the new mortgage before showing any rates.')
  await shot(page.locator('.ws-notes'), 'ex-note-composer')
  await page.getByRole('button', { name: 'Add note', exact: true }).click()
  await page.evaluate(() => window.__fakeYouTube.setTime(205.2))
  await page.waitForTimeout(400)
  await capture.click()
  await page.getByPlaceholder('What did you notice at this moment?').fill('Explained the early repayment fee clearly, then checked the customer understood.')
  await page.getByRole('button', { name: 'Add note', exact: true }).click()
  await page.locator('.save-state', { hasText: /^Saved$/ }).waitFor()
  await page.waitForTimeout(300)
  await shot(page, 'ex-notes-saved')
  await page.getByRole('button', { name: 'Complete session' }).click()
  await page.locator('.session-status-badge', { hasText: 'Completed' }).waitFor()
  await page.waitForTimeout(300)
  await shot(page.locator('.ws-notes'), 'ex-completed')
  await page.getByRole('button', { name: 'Scoring', exact: true }).click()
  await page.getByRole('combobox', { name: 'Rubric' }).selectOption({ label: RUBRIC.name })
  for (const id of ['S01', 'S04', 'S05', 'S06', 'S07']) {
    const label = RUBRIC.components.find((c) => c.id === id).label
    await page.getByRole('checkbox', { name: `Observed: ${label}` }).check()
  }
  await page.waitForTimeout(200)
  await shot(page, 'ex-scoring')
  await context.close()
}

// ---------- Researcher: Review and recordings ----------
console.log('Researcher')
{
  const { context, page } = await open({ as: 'researcher' })
  await page.goto(APP)
  await page.getByRole('heading', { name: 'Review', exact: true }).waitFor()
  await page.getByText('4 sessions').waitFor()
  await mark(page, 'rs-review', 'logo', page.locator('.topbar .brand-lockup'), REVIEW_HEIGHT)
  await mark(page, 'rs-review', 'nav', page.locator('.topnav'), REVIEW_HEIGHT)
  await mark(page, 'rs-review', 'account', page.locator('.topbar-account'), REVIEW_HEIGHT)
  await mark(page, 'rs-review', 'actions', page.locator('.page-head-actions'), REVIEW_HEIGHT)
  await mark(page, 'rs-review', 'filters', page.locator('.rv-sessions .rv-toolbar'), REVIEW_HEIGHT)
  await mark(page, 'rs-review', 'sessions', page.locator('.rv-table'), REVIEW_HEIGHT)
  await mark(page, 'rs-review', 'recordings', page.locator('.rv-recordings'), REVIEW_HEIGHT)
  await shot(page, 'rs-review', { clip: { x: 0, y: 0, width: VIEWPORT.width, height: REVIEW_HEIGHT } })
  await page.locator('.rv-item summary', { hasText: 'Aisha Rahman' }).first().click()
  await page.waitForTimeout(200)
  await shot(page.locator('.rv-sessions'), 'rs-review-expanded')
  await page.getByRole('button', { name: 'Add recording' }).click()
  await page.getByLabel('Recording ID').fill('TA-SAMPLE-004')
  await page.getByLabel('Display name').fill('Car insurance claim (sample)')
  await page.getByLabel('YouTube link').fill('https://youtu.be/sampleVid04')
  await shot(page.locator('.rv-recordings'), 'rs-add-recording')
  await page.locator('.rv-rec-form').getByRole('button', { name: 'Add recording' }).click()
  await page.getByText('TA-SAMPLE-004 is ready for all facilitators.').waitFor()

  // ---------- Signal Discovery ----------
  console.log('Signal Discovery')
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  await page.getByText(/notes from \d+ facilitator/).waitFor()
  await page.waitForTimeout(300)
  await shot(page.locator('.sd-steps'), 'sd-steps')
  await context.close()
}
{
  const { context, page } = await open({ as: 'researcher', relay: { delayMs: 1500 } })
  await page.goto(APP)
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  await page.getByText(/notes from \d+ facilitator/).waitFor()
  await page.getByRole('button', { name: 'Find signals' }).click()
  await page.getByText('Keep this tab open until the run finishes.').waitFor()
  await page.waitForTimeout(1800)
  await shot(page.locator('.sd-card', { hasText: 'STEP 4' }), 'sd-running')
  await page.locator('.sd-results .sd-status', { hasText: 'Finished' }).waitFor({ timeout: 60000 })

  await page.locator('.sd-run', { hasText: 'Example result' }).click()
  await page.locator('.sd-results h2', { hasText: 'Example result' }).waitFor()
  // The top of a finished run: name, status, actions and the summary tiles.
  await page.evaluate(() => window.scrollTo(0, 0))
  const head = await page.locator('.sd-results').evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY
    const info = element.querySelector('.sd-tiles + .sd-info') || element.querySelector('.sd-tiles')
    const bottom = info.getBoundingClientRect().bottom + window.scrollY
    const { left, width } = element.getBoundingClientRect()
    return { x: left - 12, y: top - 12, width: width + 24, height: bottom - top + 24 }
  })
  await shot(page, 'sd-results', { fullPage: true, clip: head })
  const review = page.locator('details.sd-review', { hasText: 'Needs review' })
  if (await review.count()) {
    await review.evaluate((element) => { element.open = true })
    await page.waitForTimeout(200)
    await shot(review.locator('.sd-review-item').first(), 'sd-needs-review')
  } else console.log('  (no notes flagged in the example run)')
  const firstSignal = page.locator('.sd-signal').first()
  await firstSignal.locator('summary').click()
  await page.waitForTimeout(200)
  await shot(page.locator('.sd-category').first(), 'sd-signal-detail')
  await firstSignal.locator('summary').click()
  const confirm = page.locator('.sd-confirm-export')
  await shot(confirm, 'sd-confirm')
  await confirm.getByRole('button', { name: /Confirm & send to Model 2/ }).click()
  await confirm.getByRole('button', { name: '✓ Sent to Model 2' }).waitFor()
  await shot(confirm, 'sd-sent')
  await context.close()
}
{
  const { context, page, calls, release } = await open({ as: 'researcher', relay: { holdAfterTags: 3 } })
  await page.goto(APP)
  await page.getByRole('button', { name: 'Signal Discovery' }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  await page.getByText(/notes from \d+ facilitator/).waitFor()
  await page.getByRole('button', { name: 'Find signals' }).click()
  for (let i = 0; i < 100 && calls.tags <= 3; i += 1) await page.waitForTimeout(100)
  await page.close({ runBeforeUnload: true })
  release()
  const reopened = await context.newPage()
  reopened.on('dialog', (dialog) => dialog.accept())
  await reopened.goto(APP)
  await reopened.getByRole('button', { name: 'Signal Discovery' }).click()
  await reopened.getByText('Configured', { exact: true }).waitFor()
  await reopened.locator('.sd-results .sd-status', { hasText: 'Interrupted' }).waitFor()
  await shot(reopened.locator('.sd-results'), 'sd-interrupted')
  await context.close()
}

// ---------- Researcher: Facilitator Assessment (Model 2) ----------
console.log('Facilitator Assessment')
{
  const { context, page } = await open({ as: 'researcher' })
  await page.goto(APP)
  await page.getByRole('button', { name: 'Facilitator Assessment' }).click()
  await page.getByRole('heading', { name: 'Facilitator Assessment' }).waitFor()
  await page.locator('.rw-search select').selectOption({ label: recordingLabel('TA-SAMPLE-001') })
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByText('5 submitted assessments').waitFor()
  await page.waitForTimeout(200)
  await shot(page, 'm2-list')
  await page.getByRole('button', { name: 'Expert', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Select all unused assessments' }).check()
  await shot(page.locator('.rw-section').first(), 'm2-select-experts')
  await page.getByRole('button', { name: 'Add to benchmark' }).click()
  await page.getByText('Added to benchmark').waitFor()
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Select Sam Lee', exact: true }).check()
  await page.getByRole('button', { name: 'Evaluate selected' }).click()
  await page.getByText('Evaluation saved').waitFor()
  await page.getByRole('combobox', { name: 'Researcher decision' }).waitFor()
  await shot(page.locator('.rw-section', { has: page.getByRole('heading', { name: 'Signal scores' }) }), 'm2-evaluation-detail')
  await page.getByRole('combobox', { name: 'Researcher decision' }).selectOption({ label: 'Credible' })
  await page.getByText('Credibility decision saved').waitFor()
  await shot(page.locator('.rw-section', { hasText: 'Researcher decision' }), 'm2-decision')
  await page.getByRole('checkbox', { name: 'Select Lina Park', exact: true }).check()
  await page.getByRole('button', { name: 'Evaluate selected' }).click()
  await page.getByText('Evaluation saved').waitFor()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.waitForTimeout(200)
  await shot(page.locator('.rw-section', { has: page.getByRole('heading', { name: 'Results' }) }), 'm2-results')
  await context.close()
}

// ---------- Admin ----------
console.log('Admin')
{
  const { context, page } = await open({ as: 'admin' })
  await page.goto(APP)
  await page.getByRole('heading', { name: 'People' }).waitFor()
  await page.getByText('7 people').waitFor()
  await mark(page, 'admin-people', 'search', page.locator('.rv-search'))
  await mark(page, 'admin-people', 'filter', page.locator('.rv-filter'))
  await mark(page, 'admin-people', 'role', page.getByRole('combobox', { name: 'Role for Lina Park' }))
  await mark(page, 'admin-people', 'self', page.locator('.pp-row', { hasText: 'Daniel Ortiz' }))
  await shot(page, 'admin-people')
  await page.getByRole('combobox', { name: 'Role for Lina Park' }).selectOption({ label: 'Expert facilitator' })
  await page.getByText('Lina Park is now expert facilitator.').waitFor()
  await shot(page, 'admin-role-changed')
  await context.close()
}

await writeFile(join(OUT, 'markers.json'), `${JSON.stringify(boxes, null, 2)}\n`)
await browser.close()
console.log(`\nDone: ${done.length} screenshots in ${OUT}`)
