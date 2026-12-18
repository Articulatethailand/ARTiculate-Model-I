import { test, expect } from '@playwright/test'
import { blockExternalRequests } from './helpers/preview.js'

// Replaces the Supabase client with synthetic data. `configured` shows the sign-in screen at '/'.
async function mockBackend(page, { configured = false } = {}) {
  await blockExternalRequests(page)
  await page.route('**/src/lib/supabaseClient.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export const supabaseConfigured = ${configured}, supabaseUrl = '', supabaseAnonKey = '', VIDEO_BUCKET = 'trusted-advisor-videos';
      window.syntheticPeople = [
        { id: 'synthetic-admin', email: 'admin@example.test', display_name: 'Synthetic admin', role: 'admin', created_at: '2026-12-01T00:00:00Z' },
        { id: 'person-new', email: 'new@example.test', display_name: 'Synthetic newcomer', role: 'new_facilitator', created_at: '2026-12-15T00:00:00Z' },
        { id: 'person-expert', email: 'expert@example.test', display_name: null, role: 'expert_facilitator', created_at: '2026-12-10T00:00:00Z' },
      ];
      window.syntheticRoleCalls = [];
      window.syntheticSignUps = [];
      export const supabase = {
        from() {
          const query = { select() { return query }, order() { return query }, eq() { return query },
            range(from, to) { return Promise.resolve({ data: window.syntheticPeople.slice(from, to + 1), error: null }) } };
          return query;
        },
        async rpc(name, params) {
          if (name !== 'set_user_role') throw new Error('Unexpected RPC');
          window.syntheticRoleCalls.push(params);
          if (window.syntheticRoleError) return { data: null, error: window.syntheticRoleError };
          return { data: { id: params.p_user_id, role: params.p_role }, error: null };
        },
        auth: {
          async getSession() { return { data: { session: null } } },
          onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } } },
          async signInWithPassword() { await new Promise(r => setTimeout(r, 200)); return { error: { message: 'Synthetic sign-in disabled' } } },
          async signUp(request) { window.syntheticSignUps.push(request); return { data: { user: { id: 'u' }, session: null }, error: null } },
          async signOut() {},
        },
      };
    `,
  }))
}

test('an admin changes another person’s role but not their own', async ({ page }) => {
  await mockBackend(page)
  await page.goto('/tests/fixtures/shared-admin.html')
  const app = page.locator('#shared-admin')
  await expect(app.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
  await expect(app.getByRole('combobox', { name: 'Recording' })).toBeHidden()
  await expect(app.getByRole('combobox', { name: 'Role for Synthetic admin' })).toBeDisabled()

  const newcomer = app.getByRole('combobox', { name: 'Role for Synthetic newcomer' })
  await expect(newcomer).toHaveValue('new_facilitator')
  await newcomer.selectOption('expert_facilitator')
  await expect(page.getByRole('status')).toContainText('Synthetic newcomer is now expert facilitator.')
  expect(await page.evaluate(() => window.syntheticRoleCalls)).toEqual([{ p_user_id: 'person-new', p_role: 'expert_facilitator' }])

  // A person without a name is listed by email.
  await expect(app.getByRole('combobox', { name: 'Role for expert@example.test' })).toHaveValue('expert_facilitator')
  await app.getByRole('combobox', { name: 'Filter by role' }).selectOption('expert_facilitator')
  await expect(app.locator('.pp-row')).toHaveCount(2)
  await app.getByRole('textbox', { name: 'Search people' }).fill('newcomer')
  await expect(app.locator('.pp-row')).toHaveCount(1)
})

test('a refused role change keeps the old role and explains why', async ({ page }) => {
  await mockBackend(page)
  await page.goto('/tests/fixtures/shared-admin.html')
  await page.evaluate(() => { window.syntheticRoleError = { code: '42501', message: 'Only an admin can change roles.' } })
  const newcomer = page.getByRole('combobox', { name: 'Role for Synthetic newcomer' })
  await newcomer.selectOption('researcher')
  await expect(page.getByRole('status')).toContainText('Only an admin can change roles.')
  await expect(newcomer).toHaveValue('new_facilitator')
  await expect(newcomer).toBeEnabled()
})

test('preview roles: a new facilitator only scores, an expert annotates and scores', async ({ page }) => {
  await blockExternalRequests(page)
  await page.goto('/')
  const previewAs = page.getByLabel('Preview as', { exact: true })
  await expect(previewAs).toHaveValue('expert_facilitator')
  const recording = page.getByRole('combobox', { name: 'Recording', exact: true })
  await recording.selectOption('demo-recording-001')
  const tabs = page.getByRole('navigation', { name: 'Recording workspace' })
  await expect(tabs.getByRole('button')).toHaveText(['Annotation', 'Scoring'])
  await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible()
  await expect(tabs.getByRole('button', { name: 'Scoring', exact: true })).toBeDisabled()

  await previewAs.selectOption('new_facilitator')
  await recording.selectOption('demo-recording-001')
  await expect(tabs.getByRole('button')).toHaveText(['Scoring'])
  await expect(tabs.getByRole('button', { name: 'Scoring', exact: true })).toBeEnabled()
  await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Add note at current time/ })).toHaveCount(0)

  await previewAs.selectOption('admin')
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Researcher navigation' })).toBeHidden()
})

test('scoring unlocks only after annotation completion saves successfully and remains available on reopening', async ({ page }) => {
  await blockExternalRequests(page)
  await page.goto('/')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('demo-recording-001')
  const scoring = page.getByRole('button', { name: 'Scoring', exact: true })
  await expect(scoring).toBeDisabled()
  await expect(page.getByText('Complete and save your annotation session before opening Scoring.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Rubric scoring', exact: true })).toHaveCount(0)

  await page.evaluate(() => {
    window.originalSessionWrite = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('articulate-preview-session-')) throw new Error('Synthetic completion save failure')
      return window.originalSessionWrite.call(this, key, value)
    }
  })
  await page.getByRole('button', { name: 'Complete session', exact: true }).click()
  await expect(page.locator('.save-state')).toHaveText('Save failed')
  await expect(scoring).toBeDisabled()
  await expect(page.getByRole('region', { name: 'Rubric scoring', exact: true })).toHaveCount(0)

  await page.evaluate(() => { Storage.prototype.setItem = window.originalSessionWrite })
  await page.getByRole('button', { name: 'Save notes', exact: true }).click()
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await expect(scoring).toBeEnabled()
  await scoring.click()
  await expect(page.getByRole('region', { name: 'Rubric scoring', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(scoring).toBeEnabled()
  await scoring.click()
  await expect(page.getByRole('region', { name: 'Rubric scoring', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('demo-recording-002')
  await expect(scoring).toBeDisabled()
})

test('sign-up sends the name and asks the person to confirm their email', async ({ page }) => {
  await mockBackend(page, { configured: true })
  await page.goto('/')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
  await page.getByLabel('Name').fill('Synthetic Person')
  await page.getByLabel('Email').fill('synthetic.person@example.test')
  await page.getByLabel('Password', { exact: true }).fill('short')
  await page.getByRole('button', { name: 'Create account' }).click()
  expect(await page.evaluate(() => window.syntheticSignUps.length)).toBe(0)
  await page.getByLabel('Password', { exact: true }).fill('long-enough-password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  const [request] = await page.evaluate(() => window.syntheticSignUps)
  expect(request).toMatchObject({ email: 'synthetic.person@example.test', options: { data: { display_name: 'Synthetic Person' } } })
  expect(JSON.stringify(request)).not.toContain('role')
  await page.getByRole('button', { name: 'Back to sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})

test('a failed sign-in keeps the email and clears only the password, and the eye button shows the password', async ({ page }) => {
  await mockBackend(page, { configured: true })
  await page.goto('/')
  const email = page.getByRole('textbox', { name: 'Email' })
  const password = page.getByLabel('Password', { exact: true })
  await email.fill('someone@example.test')
  await password.fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  // The form stays on screen while signing in.
  await expect(page.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
  await expect(email).toHaveValue('someone@example.test')
  await expect(page.getByRole('alert')).toHaveText('Synthetic sign-in disabled')
  await expect(email).toHaveValue('someone@example.test')
  await expect(password).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  // The eye button shows and hides what is typed.
  await password.fill('typed-secret')
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await expect(password).toHaveValue('typed-secret')
  await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Hide password' }).click()
  await expect(password).toHaveAttribute('type', 'password')
})
