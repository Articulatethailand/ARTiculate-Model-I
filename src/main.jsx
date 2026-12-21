import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as XLSX from 'xlsx'
import { buildWorkbook, formatTime, sortNotes, sortNotesNewestFirst, SESSION_STATUS_LABELS } from './lib/annotationData'
import { supabase, supabaseAnonKey, supabaseConfigured, supabaseUrl, VIDEO_BUCKET } from './lib/supabaseClient'
import { previewStorageKey, readPreviewSession } from './lib/previewSession'
import { fetchAllRows } from './lib/fetchAllRows'
import './styles.css'
import RubricScoringPanel from './facilitatorAssessment/RubricScoringPanel.jsx'

// researcher only, loaded when a researcher opens it
const SignalDiscoveryPage = React.lazy(() => import('./signalDiscovery/SignalDiscoveryPage'))
const FacilitatorAssessmentPage = React.lazy(() => import('./facilitatorAssessment/FacilitatorAssessmentPage'))

const DEMO_RECORDINGS = [
  { id: 'demo-recording-001', recording_code: 'TA-DEMO-001', expected_video_filename: '' },
  { id: 'demo-recording-002', recording_code: 'TA-DEMO-002', expected_video_filename: '' },
]
const PREVIEW_RECORDINGS_KEY = 'articulate-preview-recordings'
const previewVideoFiles = new Map()

function makeUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.random() * 16 | 0
    const value = character === 'x' ? random : (random & 0x3 | 0x8)
    return value.toString(16)
  })
}

function readPreviewRecordings() {
  let saved = []
  try {
    saved = JSON.parse(window.localStorage.getItem(PREVIEW_RECORDINGS_KEY) || '[]')
  } catch {
    saved = []
  }
  return [...DEMO_RECORDINGS, ...(Array.isArray(saved) ? saved : [])]
}

function savePreviewRecording(recording) {
  const existing = readPreviewRecordings().filter((item) => !DEMO_RECORDINGS.some((demo) => demo.id === item.id))
  window.localStorage.setItem(PREVIEW_RECORDINGS_KEY, JSON.stringify([...existing, recording]))
}

function safeFilename(value) {
  return String(value || 'export').trim().replace(/[^a-z0-9._-]+/gi, '_').replace(/^_+|_+$/g, '') || 'export'
}

function downloadFile(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function storageSafeName(value) {
  return String(value || 'video').trim().replace(/[^a-z0-9._-]+/gi, '_').replace(/^_+|_+$/g, '') || 'video'
}

let youtubeApiPromise

function getYouTubeVideoId(value) {
  if (!value) return ''
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase().replace(/^www\./, '')
    if (hostname === 'youtu.be') return url.pathname.slice(1).split('/')[0] || ''
    if (hostname !== 'youtube.com' && hostname !== 'm.youtube.com') return ''
    if (url.pathname === '/watch') return url.searchParams.get('v') || ''
    const match = url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/)
    return match?.[1] || ''
  } catch {
    return ''
  }
}

function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('YouTube playback is only available in a browser.'))
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (youtubeApiPromise) return youtubeApiPromise
  youtubeApiPromise = new Promise((resolve, reject) => {
    const previousReadyHandler = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previousReadyHandler?.()
      if (window.YT?.Player) resolve(window.YT)
      else reject(new Error('The YouTube player could not be initialized.'))
    }
    const script = document.querySelector('script[src="https://www.youtube.com/iframe_api"]') || document.createElement('script')
    if (!script.src) {
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      document.head.appendChild(script)
    }
    script.onerror = () => reject(new Error('The YouTube player could not be loaded.'))
  })
  return youtubeApiPromise
}

function getVideoDuration(file) {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : null
      URL.revokeObjectURL(objectUrl)
      resolve(duration)
    }
    video.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(null)
    }
    video.src = objectUrl
  })
}

function encodeUploadMetadata(value) {
  return btoa(unescape(encodeURIComponent(String(value))))
}

function tusRequest({ method, url, headers, body }) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open(method, url)
    Object.entries(headers).forEach(([key, value]) => request.setRequestHeader(key, value))
    request.onload = () => resolve(request)
    request.onerror = () => reject(new Error('The video upload could not reach Supabase Storage.'))
    request.onabort = () => reject(new Error('The video upload was cancelled.'))
    request.send(body)
  })
}

async function uploadToStorageWithProgress(file, storagePath, onProgress) {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  const accessToken = sessionData.session?.access_token
  if (!accessToken) throw new Error('Your sign-in session expired. Sign in again before uploading.')

  if (file.size <= 6 * 1024 * 1024) {
    const encodedPath = storagePath.split('/').map(encodeURIComponent).join('/')
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest()
      request.open('POST', `${supabaseUrl}/storage/v1/object/${VIDEO_BUCKET}/${encodedPath}?upsert=false`)
      request.setRequestHeader('Authorization', `Bearer ${accessToken}`)
      request.setRequestHeader('apikey', supabaseAnonKey)
      request.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
      }
      request.onload = () => {
        if (request.status >= 200 && request.status < 300) {
          onProgress(100)
          resolve()
        } else {
          let message = `Video upload failed (${request.status}).`
          try { message = JSON.parse(request.responseText)?.message || message } catch { /* keep fallback */ }
          reject(new Error(message))
        }
      }
      request.onerror = () => reject(new Error('The video upload could not reach Supabase Storage.'))
      request.onabort = () => reject(new Error('The video upload was cancelled.'))
      request.send(file)
    })
  }

  const createResponse = await tusRequest({
    method: 'POST',
    url: `${supabaseUrl}/storage/v1/upload/resumable`,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      apikey: supabaseAnonKey,
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(file.size),
      'Upload-Metadata': [`bucketName ${encodeUploadMetadata(VIDEO_BUCKET)}`, `objectName ${encodeUploadMetadata(storagePath)}`, `contentType ${encodeUploadMetadata(file.type || 'application/octet-stream')}`, `cacheControl ${encodeUploadMetadata('3600')}`].join(','),
      'X-Upsert': 'false',
    },
  })
  if (createResponse.status < 200 || createResponse.status >= 300) throw new Error(`Resumable upload could not start (${createResponse.status}).`)
  const uploadLocation = createResponse.getResponseHeader('Location')
  if (!uploadLocation) throw new Error('Supabase did not return a resumable upload URL.')
  const uploadUrl = uploadLocation.startsWith('http') ? uploadLocation : `${supabaseUrl}${uploadLocation}`
  const chunkSize = 8 * 1024 * 1024
  let offset = 0
  while (offset < file.size) {
    const chunk = file.slice(offset, Math.min(offset + chunkSize, file.size))
    const response = await tusRequest({
      method: 'PATCH',
      url: uploadUrl,
      headers: { Authorization: `Bearer ${accessToken}`, apikey: supabaseAnonKey, 'Tus-Resumable': '1.0.0', 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream' },
      body: chunk,
    })
    if (response.status < 200 || response.status >= 300) throw new Error(`Video chunk upload failed (${response.status}).`)
    offset = Number(response.getResponseHeader('Upload-Offset'))
    if (!Number.isFinite(offset)) throw new Error('Supabase returned an invalid upload offset.')
    onProgress(Math.round((offset / file.size) * 100))
  }
}

function notifyError(error) {
  return error?.message || 'Something went wrong. Please try again.'
}

function sessionKey(recordingId, facilitatorId) {
  return `${recordingId}::${facilitatorId}`
}

function emptySession(recording, facilitatorId) {
  const now = new Date().toISOString()
  return {
    id: makeUuid(),
    recordingId: recording.id,
    recordingCode: recording.recording_code,
    facilitatorId,
    status: 'draft',
    videoFilename: '',
    notes: [],
    createdAt: now,
    serverUpdatedAt: now,
  }
}

function normalisePreviewSessionDates(session, touchUpdatedAt = false) {
  const createdAt = session.createdAt || new Date().toISOString()
  const serverUpdatedAt = touchUpdatedAt ? new Date().toISOString() : (session.serverUpdatedAt || createdAt)
  return { ...session, createdAt, serverUpdatedAt }
}

function readAndRepairPreviewSession(recording, facilitatorId) {
  const session = readPreviewSession(window.localStorage, recording, facilitatorId)
  if (!session) return null
  const repaired = normalisePreviewSessionDates(session)
  if (repaired.createdAt !== session.createdAt || repaired.serverUpdatedAt !== session.serverUpdatedAt) {
    try {
      window.localStorage.setItem(previewStorageKey(recording.id), JSON.stringify(repaired))
    } catch {
      // Keep the repaired values in memory even if this browser blocks writes.
    }
  }
  return repaired
}

function mapRemoteSession(row, recording, noteRows, facilitatorId) {
  return {
    id: row.id,
    recordingId: row.recording_id,
    recordingCode: recording?.recording_code || row.recording_id,
    facilitatorId: row.facilitator_id || facilitatorId,
    status: row.status,
    videoFilename: row.video_filename || '',
    notes: sortNotes((noteRows || []).map((note) => ({ id: note.id, timestampSeconds: Number(note.timestamp_seconds), text: note.note_text || '', createdAt: note.created_at, updatedAt: note.updated_at }))),
    createdAt: row.created_at,
    serverUpdatedAt: row.updated_at,
  }
}

function BrandLockup({ auth = false }) {
  return <div className={`brand-lockup${auth ? ' auth-brand' : ' header-brand'}`}><img className="brand-logo" src="/ARTiculate-logo.png" alt="ARTiculate" /></div>
}

function SetupScreen({ onPreview }) {
  return <div className="auth-shell"><div className="auth-card setup-card"><BrandLockup auth /><h1>Try the workspace.</h1><p className="auth-copy">Watch a recording and add notes as you go.</p><div className="setup-status"><span className="status-dot" /> Notes stay in this browser</div><button className="button button-primary auth-submit" type="button" onClick={onPreview}>Open preview</button><p className="auth-footnote">Shared saving is available when the workspace is connected.</p></div></div>
}

// The order here is the order shown in role pickers.
const ROLES = [
  { value: 'new_facilitator', label: 'New facilitator' },
  { value: 'expert_facilitator', label: 'Expert facilitator' },
  { value: 'researcher', label: 'Researcher' },
  { value: 'admin', label: 'Admin' },
]
const ROLE_LABELS = Object.fromEntries(ROLES.map((role) => [role.value, role.label]))
const homePageFor = (role) => ({ researcher: 'research', admin: 'people' })[role] || 'annotate'
const MIN_PASSWORD_LENGTH = 8
const AUTOSAVE_DELAY_MS = 1000
// Tests can lengthen or shorten the delay.
const autosaveDelay = () => Number(window.__ARTICULATE_AUTOSAVE_MS__) || AUTOSAVE_DELAY_MS

function EyeIcon({ crossed }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />{crossed && <path d="M4 4l16 16" />}</svg>
}

function AuthScreen({ onSignIn, onSignUp, error, loading }) {
  const [mode, setMode] = useState('signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [signUpState, setSignUpState] = useState({ busy: false, error: '', sent: false })
  const signingUp = mode === 'signup'

  function switchMode(next) {
    setMode(next)
    setPassword('')
    setShowPassword(false)
    setSignUpState({ busy: false, error: '', sent: false })
  }

  async function submit(event) {
    event.preventDefault()
    if (!signingUp) { if (!(await onSignIn(email, password))) setPassword(''); return }
    setSignUpState({ busy: true, error: '', sent: false })
    const result = await onSignUp(name.trim(), email, password)
    setSignUpState({ busy: false, error: result.error || '', sent: Boolean(result.needsConfirmation) })
  }

  if (signUpState.sent) return <div className="auth-shell"><div className="auth-card"><BrandLockup auth /><h1>Check your email</h1><p className="auth-copy">We sent a confirmation link to <strong>{email}</strong>. Open it, then come back and sign in.</p><button className="button button-primary auth-submit" type="button" onClick={() => switchMode('signin')}>Back to sign in</button></div></div>

  const shownError = signingUp ? signUpState.error : error
  const busy = signingUp ? signUpState.busy : loading
  return <div className="auth-shell"><form className="auth-card" onSubmit={submit}><BrandLockup auth /><h1>{signingUp ? 'Create your account' : 'Welcome back'}</h1><p className="auth-copy">{signingUp ? 'New accounts start as new facilitators. An admin can change your role.' : 'Sign in to the shared workspace.'}</p>{shownError && <div className="auth-error" role="alert">{shownError}</div>}{signingUp && <label className="auth-field">Name<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={120} required /></label>}<label className="auth-field">Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete={signingUp ? 'email' : 'username'} required /></label><div className="auth-field"><label htmlFor="auth-password">Password</label><div className="auth-password"><input id="auth-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={signingUp ? 'new-password' : 'current-password'} minLength={signingUp ? MIN_PASSWORD_LENGTH : undefined} required /><button className="auth-reveal" type="button" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} title={showPassword ? 'Hide password' : 'Show password'}><EyeIcon crossed={showPassword} /></button></div>{signingUp && <span className="auth-hint">At least {MIN_PASSWORD_LENGTH} characters.</span>}</div><button className="button button-primary auth-submit" type="submit" disabled={busy}>{signingUp ? (busy ? 'Creating account…' : 'Create account') : (busy ? 'Signing in…' : 'Sign in')}</button><p className="auth-switch">{signingUp ? 'Already have an account?' : 'New here?'} <button className="text-button" type="button" onClick={() => switchMode(signingUp ? 'signin' : 'signup')}>{signingUp ? 'Sign in' : 'Create an account'}</button></p></form></div>
}

const PREVIEW_PEOPLE = [
  { id: 'preview-facilitator', email: 'preview.facilitator@example.test', display_name: 'Preview account', role: 'admin', created_at: '2026-12-01T09:00:00Z' },
  { id: 'preview-person-1', email: 'new.one@example.test', display_name: 'Synthetic new facilitator', role: 'new_facilitator', created_at: '2026-12-15T09:00:00Z' },
  { id: 'preview-person-2', email: 'expert.one@example.test', display_name: 'Synthetic expert', role: 'expert_facilitator', created_at: '2026-12-10T09:00:00Z' },
  { id: 'preview-person-3', email: 'researcher.one@example.test', display_name: 'Synthetic researcher', role: 'researcher', created_at: '2026-12-05T09:00:00Z' },
]

function PeoplePage({ user, previewMode }) {
  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [savingId, setSavingId] = useState('')
  const [toast, setToast] = useState(null)

  function notify(message, tone = 'success') {
    setToast({ message, tone })
    window.setTimeout(() => setToast(null), 3200)
  }

  async function loadPeople() {
    setLoading(true)
    setError('')
    if (previewMode) {
      setPeople((current) => current.length ? current : PREVIEW_PEOPLE)
      setLoading(false)
      return
    }
    try {
      setPeople(await fetchAllRows(() => supabase.from('profiles').select('id,email,display_name,role,created_at').order('created_at', { ascending: false }).order('id')))
    } catch (loadError) {
      setError(loadError.message)
    }
    setLoading(false)
  }

  useEffect(() => { loadPeople() }, [previewMode])

  async function changeRole(person, role) {
    if (role === person.role) return
    const name = person.display_name || person.email
    setSavingId(person.id)
    if (!previewMode) {
      const { error: saveError } = await supabase.rpc('set_user_role', { p_user_id: person.id, p_role: role })
      if (saveError) {
        setSavingId('')
        notify(`Couldn’t change ${name}’s role: ${saveError.message}`, 'error')
        return
      }
    }
    setPeople((current) => current.map((entry) => entry.id === person.id ? { ...entry, role } : entry))
    setSavingId('')
    notify(`${name} is now ${ROLE_LABELS[role].toLowerCase()}.`)
  }

  const counts = useMemo(() => Object.fromEntries(ROLES.map((role) => [role.value, people.filter((person) => person.role === role.value).length])), [people])
  const needle = query.trim().toLowerCase()
  const shown = people.filter((person) => (roleFilter === 'all' || person.role === roleFilter) && (!needle || `${person.display_name || ''} ${person.email || ''}`.toLowerCase().includes(needle)))
  const joined = (value) => value ? new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—'
  return <>
    <header className="page-head"><div><h1>People</h1><p className="page-sub">Everyone with an account. Change a role and it applies the next time that person opens the workspace.</p></div><div className="page-head-actions"><button className="button button-secondary" type="button" onClick={loadPeople} disabled={loading}>Refresh</button></div></header>
    <section className="panel pp-panel" aria-label="Accounts">
      <div className="rv-toolbar">
        <label className="rv-search"><span className="visually-hidden">Search people</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or email" aria-label="Search people" /></label>
        <label className="rv-filter"><span className="visually-hidden">Filter by role</span><select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} aria-label="Filter by role"><option value="all">All roles ({people.length})</option>{ROLES.map((role) => <option key={role.value} value={role.value}>{role.label} ({counts[role.value]})</option>)}</select></label>
        <span className="rv-total">{shown.length} {shown.length === 1 ? 'person' : 'people'}</span>
      </div>
      {error && <div className="save-error rv-error" role="alert">{error}</div>}
      {loading ? <p className="rv-state">Loading people…</p> : !shown.length ? <div className="rv-state">{people.length ? <><strong>No one matches.</strong><button className="text-button" type="button" onClick={() => { setQuery(''); setRoleFilter('all') }}>Clear filters</button></> : <strong>No accounts yet.</strong>}</div> : <ul className="pp-list">
        {shown.map((person) => {
          const self = person.id === user.id
          const name = person.display_name || person.email || 'Unnamed account'
          return <li className="pp-row" key={person.id}>
            <div className="pp-who"><strong>{name}{self && <span className="pp-you">You</span>}</strong>{person.display_name && person.email && <span>{person.email}</span>}</div>
            <span className="pp-joined">Joined {joined(person.created_at)}</span>
            <label className="pp-role"><span className="visually-hidden">Role for {name}</span><select value={person.role} onChange={(event) => changeRole(person, event.target.value)} disabled={self || savingId === person.id} aria-label={`Role for ${name}`} title={self ? 'Another admin has to change your role.' : undefined}>{ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}</select></label>
          </li>
        })}
      </ul>}
    </section>
    {toast && <div className={`toast toast-${toast.tone}`} role="status" aria-live="polite">{toast.message}</div>}
  </>
}

function App() {
  // The unconfigured local build opens directly into the preview workspace.
  // A configured shared build still resolves the authenticated Supabase session.
  const [previewMode, setPreviewMode] = useState(!supabaseConfigured)
  const [previewRole, setPreviewRole] = useState('expert_facilitator')
  const [auth, setAuth] = useState({ loading: supabaseConfigured, user: null, profile: null, error: '' })
  // Kept apart from auth.loading so the sign-in form (and the typed email) stays on screen.
  const [signingIn, setSigningIn] = useState(false)

  useEffect(() => {
    if (!supabaseConfigured) {
      setAuth({ loading: false, user: null, profile: null, error: '' })
      return undefined
    }
    let mounted = true
    async function resolveUser(user) {
      if (!user) {
        if (mounted) { setAuth((current) => ({ loading: false, user: null, profile: null, error: current.error })); setSigningIn(false) }
        return
      }
      const { data: profile, error } = await supabase.from('profiles').select('id,email,display_name,role').eq('id', user.id).single()
      if (mounted) { setAuth({ loading: false, user, profile: error ? null : profile, error: error ? 'Your account is authenticated but has no approved profile or role.' : '' }); setSigningIn(false) }
    }
    supabase.auth.getSession().then(({ data }) => resolveUser(data.session?.user || null))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => resolveUser(session?.user || null))
    return () => { mounted = false; listener.subscription.unsubscribe() }
  }, [])

  async function signIn(email, password) {
    setSigningIn(true)
    setAuth((current) => ({ ...current, error: '' }))
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) return true
    setAuth((current) => ({ ...current, error: error.message }))
    setSigningIn(false)
    return false
  }

  // The new account's profile and new-facilitator role are created by the database.
  async function signUp(name, email, password) {
    const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: name }, emailRedirectTo: window.location.origin } })
    if (error) return { error: error.message }
    return { needsConfirmation: !data.session }
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut()
    setPreviewMode(false)
  }

  if (!supabaseConfigured && !previewMode) return <SetupScreen onPreview={() => setPreviewMode(true)} />
  if (auth.loading && !previewMode) return <div className="auth-shell"><div className="auth-card auth-loading">Checking access…</div></div>
  if (!previewMode && !auth.user) return <AuthScreen onSignIn={signIn} onSignUp={signUp} error={auth.error} loading={signingIn} />
  if (!previewMode && !auth.profile) return <div className="auth-shell"><div className="auth-card"><h1>Account not set up.</h1><p className="auth-copy">{auth.error || 'Ask an admin to check your account.'}</p><button className="button button-secondary" type="button" onClick={signOut}>Sign out</button></div></div>

  const user = previewMode ? { id: 'preview-facilitator', email: 'preview.facilitator@example.test' } : auth.user
  const profile = previewMode ? { display_name: 'Preview', role: previewRole, email: user.email } : auth.profile
  return <AppShell key={user.id} user={user} profile={profile} previewMode={previewMode} onSignOut={signOut} onPreviewRoleChange={setPreviewRole} />
}

function AppShell({ user, profile, previewMode, onSignOut, onPreviewRoleChange }) {
  const [page, setPage] = useState(homePageFor(profile.role))
  const isResearcher = profile.role === 'researcher'
  const discovery = useMemo(() => ({ owner: previewMode ? null : user.id }), [previewMode, user.id, isResearcher])
  useEffect(() => {
    const warn = event => {
      const status = discovery.cloud?.status()
      if (status?.saving || (status?.ready && status.error)) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      discovery.runner?.dispose()
    }
  }, [discovery])
  const isAdmin = profile.role === 'admin'
  // Expert facilitators and researchers annotate; new facilitators only score. The database enforces the same rule.
  const canAnnotate = profile.role === 'expert_facilitator' || isResearcher
  const model2Local = isResearcher
  const [model2RubricId, setModel2RubricId] = useState(null)
  const leaveGuardRef = useRef(() => true)
  const registerLeaveGuard = useCallback((guard) => { leaveGuardRef.current = guard }, [])

  function navigate(nextPage) {
    if (nextPage !== page && leaveGuardRef.current()) {
      setPage(nextPage)
    }
  }

  function requestSignOut() {
    const status = discovery.cloud?.status()
    if ((status?.saving || (status?.ready && status.error)) && !window.confirm('Some analysis changes have not reached Supabase. Sign out anyway?')) return
    if (leaveGuardRef.current()) onSignOut()
  }
  function changePreviewRole(role) {
    if (role === profile.role || !leaveGuardRef.current()) return
    onPreviewRoleChange(role)
    setPage(homePageFor(role))
  }
  return <div className="app-shell"><header className="topbar"><BrandLockup />{isResearcher && <nav className="topnav" aria-label="Researcher navigation"><button className={page === 'research' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('research')}>Review</button><button className={page === 'discovery' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('discovery')}>Signal Discovery</button>{model2Local && <button className={page === 'assessment' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('assessment')}>Facilitator Assessment</button>}</nav>}<div className="topbar-account">{previewMode ? <label className="preview-role-switch"><span>Preview as</span><select value={profile.role} onChange={(event) => changePreviewRole(event.target.value)} aria-label="Preview as">{ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}</select></label> : <><span className="account-name">{profile.display_name || profile.email || user.email}</span><span className="role-pill">{ROLE_LABELS[profile.role] || profile.role}</span><button className="logout-button" type="button" onClick={requestSignOut}>Sign out</button></>}</div></header><main className="page-shell">{isAdmin ? <PeoplePage user={user} previewMode={previewMode} /> : <>{isResearcher && model2Local && page === 'assessment' && <div><React.Suspense fallback={<div className="queue-empty">Loading assessments…</div>}><FacilitatorAssessmentPage previewMode={previewMode} previewRecordings={previewMode ? readPreviewRecordings() : []} preferredRubricId={model2RubricId} /></React.Suspense></div>}{page === 'assessment' && isResearcher && model2Local ? null : page === 'discovery' && isResearcher ? <React.Suspense fallback={<div className="queue-empty"><h3>Loading Signal Discovery…</h3></div>}><SignalDiscoveryPage key={user.id} workspace={discovery} previewMode={previewMode} onModel2={({ rubricId }) => { if (leaveGuardRef.current()) { setModel2RubricId(rubricId); setPage('assessment') } }} /></React.Suspense> : page === 'research' && isResearcher ? <ResearcherDashboard previewMode={previewMode} /> : <FacilitatorPage key={profile.role} user={user} profile={profile} previewMode={previewMode} canAnnotate={canAnnotate} registerLeaveGuard={registerLeaveGuard} />}</>}</main></div>
}

function FacilitatorPage({ user, profile, previewMode, registerLeaveGuard, canAnnotate = true }) {
  const [recordings, setRecordings] = useState([])
  const [selectedRecordingId, setSelectedRecordingId] = useState('')
  const [session, setSession] = useState(null)
  const [draft, setDraft] = useState(null)
  const [scoreDirty, setScoreDirty] = useState(false)
  const [videoUrl, setVideoUrl] = useState(null)
  const [videoFileName, setVideoFileName] = useState('')
  const [videoIsRemote, setVideoIsRemote] = useState(false)
  const [playbackError, setPlaybackError] = useState('')
  const [loadingRecordings, setLoadingRecordings] = useState(true)
  const [loadingSession, setLoadingSession] = useState(false)
  const [loadingVideo, setLoadingVideo] = useState(false)
  const [saveState, setSaveState] = useState('idle')
  // Counts note edits so a save that finishes after newer edits leaves them marked unsaved.
  const editRevisionRef = useRef(0)
  const [saveError, setSaveError] = useState('')
  const [toast, setToast] = useState(null)
  const [pendingRecordingId, setPendingRecordingId] = useState('')
  const [switchDialogOpen, setSwitchDialogOpen] = useState(false)
  const [previewLoadFailure, setPreviewLoadFailure] = useState(null)
  const [resetDialogOpen, setResetDialogOpen] = useState(false)
  const [resettingPreview, setResettingPreview] = useState(false)
  const [resetPreviewError, setResetPreviewError] = useState('')

  const notify = useCallback((message, tone = 'info') => {
    setToast({ message, tone })
    window.setTimeout(() => setToast(null), 4200)
  }, [])

  useEffect(() => () => { if (videoUrl && !videoIsRemote) URL.revokeObjectURL(videoUrl) }, [videoUrl, videoIsRemote])

  useEffect(() => {
    let mounted = true
    async function loadRecordings() {
      setLoadingRecordings(true)
      if (previewMode) {
        if (mounted) { setRecordings(readPreviewRecordings()); setLoadingRecordings(false) }
        return
      }
      const { data, error } = await supabase.from('recordings').select('id,recording_code,display_name,storage_path,external_video_url,original_filename,video_duration_seconds,video_status,upload_error').eq('video_status', 'ready').order('recording_code')
      if (mounted) {
        if (error) setSaveError(error.message)
        setRecordings(data || [])
        setLoadingRecordings(false)
      }
    }
    loadRecordings()
    return () => { mounted = false }
  }, [previewMode])

  const selectedRecording = recordings.find((recording) => recording.id === selectedRecordingId)
  const hasUnsavedChanges = scoreDirty || Boolean(draft) || ['unsaved', 'error', 'conflict'].includes(saveState)
  const saving = saveState === 'saving'

  useEffect(() => {
    registerLeaveGuard(() => {
      if (saving) {
        notify('Wait for the session save to finish before leaving.', 'error')
        return false
      }
      return !hasUnsavedChanges || window.confirm('You have unsaved observations or session changes. Leave and discard them?')
    })
    return () => registerLeaveGuard(() => true)
  }, [hasUnsavedChanges, saving, registerLeaveGuard, notify])

  useEffect(() => {
    if (!hasUnsavedChanges && !saving) return undefined
    function warnBeforeUnload(event) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [hasUnsavedChanges, saving])

  function clearVideo() {
    setVideoUrl((current) => { if (current && !videoIsRemote) URL.revokeObjectURL(current); return null })
    setVideoFileName('')
    setVideoIsRemote(false)
    setPlaybackError('')
  }

  async function loadSignedVideo(recording) {
    if (recording?.external_video_url) {
      setPlaybackError('')
      setVideoUrl(recording.external_video_url)
      setVideoIsRemote(true)
      setVideoFileName(recording.original_filename || '')
      return true
    }
    if (previewMode || !recording?.storage_path) return false
    setLoadingVideo(true)
    setPlaybackError('')
    const { data, error } = await supabase.storage.from(VIDEO_BUCKET).createSignedUrl(recording.storage_path, 3600)
    setLoadingVideo(false)
    if (error || !data?.signedUrl) {
      setPlaybackError(error?.message || 'The private video could not be opened.')
      return false
    }
    setVideoUrl(data.signedUrl)
    setVideoIsRemote(true)
    setVideoFileName(recording.original_filename || '')
    return true
  }

  async function openSession(recordingId = selectedRecordingId) {
    const recording = recordings.find((item) => item.id === recordingId)
    if (!recording) return false
    setSelectedRecordingId(recordingId)
    setLoadingSession(true)
    setSaveError('')
    setPreviewLoadFailure(null)
    setSession(null)
    setDraft(null)
    clearVideo()
    let loadedSession = null
    if (previewMode) {
      try {
        loadedSession = readAndRepairPreviewSession(recording, user.id)
        const next = loadedSession || emptySession(recording, user.id)
        if (!next.videoFilename) next.videoFilename = recording.original_filename || ''
        setSession(next)
        setVideoFileName(next.videoFilename || '')
        const previewFile = previewVideoFiles.get(recording.id)
        if (previewFile) {
          setVideoUrl(URL.createObjectURL(previewFile))
          setVideoFileName(previewFile.name)
        } else if (recording.external_video_url) {
          setVideoUrl(recording.external_video_url)
          setVideoIsRemote(true)
          setVideoFileName(recording.original_filename || '')
        }
        setSaveState(loadedSession ? 'saved' : 'idle')
        return true
      } catch (error) {
        setPreviewLoadFailure({ recordingId: recording.id, message: notifyError(error) })
        setSaveState('idle')
        return false
      } finally {
        setLoadingSession(false)
      }
    }
    const { data: sessionRow, error: sessionError } = await supabase.from('annotation_sessions').select('*').eq('recording_id', recording.id).eq('facilitator_id', user.id).maybeSingle()
    if (sessionError) {
      setSaveError(sessionError.message)
      setLoadingSession(false)
      return false
    }
    if (!sessionRow) {
      loadedSession = { ...emptySession(recording, user.id), serverUpdatedAt: null, videoFilename: recording.original_filename || '' }
    } else {
      const { data: noteRows, error: noteError } = await supabase.from('notes').select('id,timestamp_seconds,note_text,created_at,updated_at').eq('session_id', sessionRow.id).order('timestamp_seconds').order('created_at')
      if (noteError) {
        setSaveError(noteError.message)
        setLoadingSession(false)
        return false
      }
      loadedSession = mapRemoteSession(sessionRow, recording, noteRows, user.id)
      if (!loadedSession.videoFilename) loadedSession.videoFilename = recording.original_filename || ''
    }
    setSession(loadedSession)
    setVideoFileName(recording.original_filename || loadedSession.videoFilename || '')
    setSaveState(sessionRow ? 'saved' : 'idle')
    await loadSignedVideo(recording)
    setLoadingSession(false)
    return true
  }

  async function resetSavedPreview() {
    if (!previewMode || !previewLoadFailure || resettingPreview) return
    const recordingId = previewLoadFailure.recordingId
    setResettingPreview(true)
    setResetPreviewError('')
    try {
      window.localStorage.removeItem(previewStorageKey(recordingId))
      setResetDialogOpen(false)
      await openSession(recordingId)
    } catch {
      setResetPreviewError('The saved preview could not be reset. Browser storage may be unavailable. Your saved data has not been changed.')
    } finally {
      setResettingPreview(false)
    }
  }

  function requestRecordingChange(nextId, reload = false) {
    if (saving || loadingSession || !nextId || (!reload && nextId === selectedRecordingId)) return
    if (scoreDirty && !window.confirm('Discard unsubmitted rubric scores?')) return
    if (session && (Boolean(draft) || ['unsaved', 'error', 'conflict'].includes(saveState))) {
      setPendingRecordingId(nextId)
      setSwitchDialogOpen(true)
      return
    }
    openSession(nextId)
  }

  function updateSession(updater) {
    editRevisionRef.current += 1
    setSession((current) => current ? updater(current) : current)
    setSaveState((current) => current === 'saving' ? current : 'unsaved')
    setSaveError('')
  }

  function handleVideoFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !session) return
    const nextUrl = URL.createObjectURL(file)
    setVideoUrl((current) => { if (current && !videoIsRemote) URL.revokeObjectURL(current); return nextUrl })
    setVideoFileName(file.name)
    setVideoIsRemote(false)
    setPlaybackError('')
    updateSession((current) => ({ ...current, videoFilename: file.name }))
    notify(`Loaded ${file.name}. The video stays local to this browser.`)
  }

  function addNote(note) { updateSession((current) => ({ ...current, notes: [...current.notes, note] })) }
  function updateNote(noteId, text) { updateSession((current) => ({ ...current, notes: current.notes.map((note) => note.id === noteId ? { ...note, text } : note) })) }
  function deleteNote(noteId) { updateSession((current) => ({ ...current, notes: current.notes.filter((note) => note.id !== noteId) })); notify('Observation deleted.') }
  function cancelDraft() { setDraft(null); setSaveError('') }

  // Autosave: notes save on their own shortly after each change. An open
  // unfinished note is not part of the session, so it does not block this.
  useEffect(() => {
    if (!session || !canAnnotate || saveState !== 'unsaved') return undefined
    const timer = window.setTimeout(() => saveSession(session, { auto: true }), autosaveDelay())
    return () => window.clearTimeout(timer)
  }, [session, saveState, canAnnotate])

  async function saveSession(sessionToSave = session, { auto = false } = {}) {
    if (!sessionToSave || saveState === 'saving') return false
    if (draft && !auto) {
      const message = 'Add or cancel the unfinished observation before saving the session.'
      setSaveError(message)
      notify(message, 'error')
      return false
    }
    const revision = editRevisionRef.current
    const settle = () => setSaveState(editRevisionRef.current === revision ? 'saved' : 'unsaved')
    setSaveState('saving')
    setSaveError('')
    if (previewMode) {
      try {
        const savedSession = normalisePreviewSessionDates(sessionToSave, true)
        window.localStorage.setItem(previewStorageKey(sessionToSave.recordingId), JSON.stringify(savedSession))
        setSession(savedSession)
        settle()
        if (!auto) notify('Saved in local preview mode. This is not shared.')
        return true
      } catch (error) {
        setSaveState('error')
        setSaveError(`Local save failed. Your observations are still open. ${notifyError(error)}`)
        notify('Local save failed. Your observations are still open; try saving again.', 'error')
        return false
      }
    }
    try {
      const { data: saved, error } = await supabase.rpc('save_annotation_session', {
        p_session_id: sessionToSave.id,
        p_recording_id: sessionToSave.recordingId,
        p_status: sessionToSave.status,
        p_video_filename: sessionToSave.videoFilename || null,
        p_expected_updated_at: sessionToSave.serverUpdatedAt,
        p_notes: sessionToSave.notes.map((note) => ({ id: note.id, timestamp_seconds: Number(note.timestampSeconds), note_text: note.text || '' })),
      })
      if (error) throw error
      setSession((current) => ({ ...current, id: saved.id, createdAt: saved.created_at, serverUpdatedAt: saved.updated_at }))
      settle()
      if (!auto) notify('Saved to the shared database.')
      return true
    } catch (error) {
      if (error.code === '40001') {
        setSaveState('conflict')
        setSaveError('This session changed in another browser. Reload it before saving so no notes are silently overwritten.')
        return false
      }
      setSaveState('error')
      setSaveError(notifyError(error))
      notify(`Save failed: ${notifyError(error)}`, 'error')
      return false
    }
  }

  async function completeSession() {
    if (!session || draft) {
      const message = 'Add or cancel the unfinished observation before completing the session.'
      setSaveError(message)
      notify(message, 'error')
      return false
    }
    const completedSession = { ...session, status: 'completed' }
    setSession(completedSession)
    return saveSession(completedSession)
  }

  async function confirmSwitch(saveFirst) {
    if (saving) return
    if (saveFirst && !(await saveSession())) return
    const nextId = pendingRecordingId
    setSwitchDialogOpen(false)
    setPendingRecordingId('')
    await openSession(nextId)
  }

  async function retryPlayback(playbackFailed = false) {
    if (selectedRecording?.external_video_url) {
      if (playbackFailed === true) {
        setPlaybackError('This video link could not be played. Check that it links directly to a playable video and that you have access.')
        return false
      }
      return loadSignedVideo(selectedRecording)
    }
    if (previewMode) {
      setPlaybackError('This local video could not be played. Select a different file.')
      return false
    }
    return loadSignedVideo(selectedRecording)
  }

  const pickerLabel = loadingRecordings ? 'Loading recordings…' : recordings.length ? 'Select recording' : 'No recordings assigned'
  return <>
    <header className="page-head">
      <h1>{session ? 'Recording workspace' : 'Choose a recording'}</h1>
      <div className="ws-picker">
        <select className="ws-select" aria-label="Recording" value={selectedRecordingId} onChange={(event) => requestRecordingChange(event.target.value)} disabled={loadingRecordings || loadingSession || saving}><option value="" disabled>{pickerLabel}</option>{recordings.map((recording) => <option key={recording.id} value={recording.id}>{recording.recording_code}{recording.display_name && recording.display_name !== recording.recording_code ? ` — ${recording.display_name}` : ''}</option>)}</select>
        {selectedRecording && <button className="button button-secondary" type="button" onClick={() => requestRecordingChange(selectedRecordingId, true)} disabled={loadingSession || saving}>{loadingSession ? 'Opening…' : session ? 'Reload' : 'Open'}</button>}
      </div>
    </header>
    {!session && !previewLoadFailure && saveError && <div className="save-error" role="alert">{saveError}</div>}
    {previewLoadFailure && <section className="panel ws-recovery" aria-label="Local preview recovery"><div role="alert"><h2>Could not open saved local preview</h2><p>{previewLoadFailure.message}</p></div><p>Your saved data has not been changed. You can retry, choose another recording, or explicitly reset only this recording’s saved local preview.</p><div className="confirm-actions"><button className="button button-secondary" type="button" onClick={() => openSession(previewLoadFailure.recordingId)} disabled={loadingSession}>Retry opening preview</button><button className="button button-secondary" type="button" onClick={() => { setResetPreviewError(''); setResetDialogOpen(true) }}>Reset saved local preview…</button></div></section>}
    {!session && !previewLoadFailure ? (loadingSession || (!loadingRecordings && !recordings.length)) && <section className="panel ws-empty">{loadingSession ? <p>Opening recording…</p> : !loadingRecordings && !recordings.length ? <><h2>No recordings yet</h2><p>{previewMode ? 'A researcher adds recordings on the Review page.' : 'No recordings are assigned to this account yet. Ask the research team to add one.'}</p></> : null}</section> : session ? <AnnotationWorkspace canAnnotate={canAnnotate} key={session.recordingId} onScoreDirty={setScoreDirty} facilitatorId={user.id} facilitatorRole={profile.role} onCancelDraft={cancelDraft} draft={draft} setDraft={setDraft} session={session} videoUrl={videoUrl} videoFileName={videoFileName} videoIsRemote={videoIsRemote} playbackError={playbackError} loadingVideo={loadingVideo} onRetryPlayback={retryPlayback} handleVideoFile={previewMode ? handleVideoFile : null} addNote={addNote} updateNote={updateNote} deleteNote={deleteNote} onComplete={completeSession} onSave={saveSession} saveState={draft && ['idle', 'saved'].includes(saveState) ? 'unsaved' : saveState} saveError={saveError} previewMode={previewMode} notify={notify} /> : null}
    {resetDialogOpen && <PreviewResetDialog busy={resettingPreview} error={resetPreviewError} onCancel={() => setResetDialogOpen(false)} onReset={resetSavedPreview} />}{switchDialogOpen && <SwitchDialog saving={saving} onSave={() => confirmSwitch(true)} onDiscard={() => confirmSwitch(false)} onCancel={() => { setSwitchDialogOpen(false); setPendingRecordingId('') }} />}{toast && <div className={`toast toast-${toast.tone}`} role="status" aria-live="polite">{toast.message}</div>}
  </>
}

function AnnotationWorkspace({ canAnnotate = true, onScoreDirty, facilitatorId, facilitatorRole, onCancelDraft, draft, setDraft, session, videoUrl, videoFileName, videoIsRemote, playbackError, loadingVideo, onRetryPlayback, handleVideoFile, addNote, updateNote, deleteNote, onComplete, onSave, saveState, saveError, previewMode, notify }) {
  // New facilitators only score, so they get the Scoring tab alone.
  const tabs = canAnnotate ? [['annotation','Annotation'],['scoring','Scoring']] : [['scoring','Scoring']]
  const [workspaceTab,setWorkspaceTab] = useState(canAnnotate ? 'annotation' : 'scoring')
  const [scoringOpened,setScoringOpened] = useState(!canAnnotate)
  const canScore = !canAnnotate || (session.status === 'completed' && saveState === 'saved' && !draft)
  const videoRef = useRef(null)
  const youtubePlayerRef = useRef(null)
  const composerRef = useRef(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [readyVideoUrl, setReadyVideoUrl] = useState(null)
  const youtubeVideoId = getYouTubeVideoId(videoUrl)
  const notes = sortNotesNewestFirst(session.notes)

  useEffect(() => {
    youtubePlayerRef.current = null
    setCurrentTime(0)
    setDuration(0)
    setReadyVideoUrl(null)
  }, [videoUrl])
  useEffect(() => { if (draft) window.requestAnimationFrame(() => composerRef.current?.focus()) }, [draft?.id])

  const canCapture = Boolean(videoUrl && readyVideoUrl === videoUrl && !loadingVideo && !playbackError)

  function playbackReady() {
    const video = videoRef.current
    if (video && video.readyState >= 2 && !video.error && !video.seeking) setReadyVideoUrl(videoUrl)
  }

  function youtubePlaybackReady(player) {
    youtubePlayerRef.current = player
    setDuration(Number(player.getDuration()) || 0)
    setReadyVideoUrl(videoUrl)
  }

  function captureNote() {
    if (draft) { composerRef.current?.focus(); return }
    const seconds = youtubeVideoId ? youtubePlayerRef.current?.getCurrentTime() : videoRef.current?.currentTime
    const nativeVideoReady = videoRef.current && videoRef.current.readyState >= 2 && !videoRef.current.error && !videoRef.current.seeking
    const youtubeReady = youtubeVideoId && youtubePlayerRef.current
    if (!canCapture || (!nativeVideoReady && !youtubeReady) || !Number.isFinite(seconds)) { notify('Open a playable video before capturing a timestamp.', 'error'); return }
    setDraft({ id: makeUuid(), timestampSeconds: Math.round(seconds * 100) / 100, text: '' })
  }
  function saveDraft() {
    if (!draft?.text.trim()) { notify('Add an observation before saving the note.', 'error'); composerRef.current?.focus(); return }
    addNote({ ...draft, createdAt: new Date().toISOString() })
    setDraft(null)
    notify(`Observation added at ${formatTime(draft.timestampSeconds)}. It saves automatically.`)
  }
  function seekTo(seconds) {
    if (youtubeVideoId && youtubePlayerRef.current) {
      youtubePlayerRef.current.seekTo(seconds, true)
      setCurrentTime(seconds)
      return
    }
    if (videoRef.current) { videoRef.current.currentTime = seconds; videoRef.current.focus(); setCurrentTime(seconds) }
  }

  return <><nav className="rw-tabs rw-workspace-tabs" aria-label="Recording workspace">{tabs.map(([id,label])=><button type="button" key={id} className={workspaceTab===id?'active':''} aria-pressed={workspaceTab===id} disabled={id==='scoring'&&!canScore} onClick={()=>{if(id==='scoring'&&!canScore)return;setWorkspaceTab(id);if(id==='scoring')setScoringOpened(true)}}>{label}</button>)}</nav>
  {canAnnotate&&!canScore&&<p className="rw-muted">Complete and save your annotation session before opening Scoring.</p>}
  <fieldset className="annotation-fields"><div className="ws-layout">
    <VideoPanel session={session} videoUrl={videoUrl} videoFileName={videoFileName} videoIsRemote={videoIsRemote} playbackError={playbackError} loadingVideo={loadingVideo} onRetryPlayback={onRetryPlayback} handleVideoFile={handleVideoFile} videoRef={videoRef} youtubePlayerRef={youtubePlayerRef} youtubeVideoId={youtubeVideoId} currentTime={currentTime} duration={duration} onTimeUpdate={setCurrentTime} onDuration={setDuration} onPlaybackReady={playbackReady} onYouTubeReady={youtubePlaybackReady} onPlaybackUnavailable={() => setReadyVideoUrl(null)} previewMode={previewMode}>
      {workspaceTab==='annotation'&&<button className="button button-primary ws-capture" type="button" onClick={captureNote} disabled={!canCapture || Boolean(draft)}>Add note at current time</button>}
    </VideoPanel>
    {canAnnotate&&<section hidden={workspaceTab!=='annotation'} className="panel ws-notes" aria-label="Facilitator free-text observations">
      <header className="ws-notes-head"><div className="ws-title"><h2>Notes</h2><span className="ws-count" aria-label={`${notes.length} notes`}>{notes.length}</span></div><div className="ws-badges">{session.status === 'completed' && <span className="session-status-badge status-completed">Completed</span>}<SaveStateBadge state={saveState} /></div></header>
      <div className="ws-notes-body">
        {draft && <NoteComposer draft={draft} setDraft={setDraft} composerRef={composerRef} onCancel={onCancelDraft} onSave={saveDraft} />}
        {notes.length ? <ol className="ws-log">{notes.map((note) => <NoteCard key={note.id} note={note} updateNote={updateNote} deleteNote={deleteNote} seekTo={seekTo} />)}</ol> : !draft && <div className="ws-notes-empty notes-empty"><p><strong>No notes yet.</strong></p><p>Play the video and press <em>Add note at current time</em> whenever something stands out. Write it in your own words.</p></div>}
      </div>
      <SavePanel onSave={onSave} onComplete={onComplete} sessionStatus={session.status} saveState={saveState} saveError={saveError} previewMode={previewMode} noteCount={notes.length} />
    </section>}
    {scoringOpened&&<div hidden={workspaceTab!=='scoring'}><RubricScoringPanel recordingId={session.recordingId} facilitatorId={facilitatorId} facilitatorRole={facilitatorRole} previewMode={previewMode} onDirty={onScoreDirty}/></div>}
  </div></fieldset></>
}

function ConfirmationDialog({ labelId, descriptionId, busy, onCancel, children }) {
  const dialogRef = useRef(null)

  useEffect(() => {
    const dialog = dialogRef.current
    const previousFocus = document.activeElement
    dialog.showModal()
    dialog.querySelector('[autofocus]')?.focus()
    return () => {
      if (dialog.open) dialog.close()
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  function keepFocusInDialog(event) {
    if (event.key !== 'Tab') return
    const controls = [...dialogRef.current.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      .filter(element => element.getClientRects().length > 0)
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (!first) {
      event.preventDefault()
      dialogRef.current.focus()
    } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) {
      event.preventDefault()
      first.focus()
    }
  }

  return <dialog ref={dialogRef} className="confirm-dialog" tabIndex="-1" aria-labelledby={labelId} aria-describedby={descriptionId} onKeyDown={keepFocusInDialog} onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }}>{children}</dialog>
}

function SwitchDialog({ saving, onSave, onDiscard, onCancel }) {
  return <ConfirmationDialog labelId="switch-dialog-title" descriptionId="switch-dialog-description" busy={saving} onCancel={onCancel}><h2 id="switch-dialog-title">Save before continuing?</h2><p id="switch-dialog-description">Your current observations or session changes have not been saved. Save them or discard them before continuing. Add or cancel any unfinished observation first.</p><div className="confirm-actions"><button className="button button-secondary" type="button" autoFocus onClick={onCancel} disabled={saving}>Cancel</button><button className="button button-secondary" type="button" onClick={onDiscard} disabled={saving}>Discard changes</button><button className="button button-primary" type="button" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save and continue'}</button></div></ConfirmationDialog>
}

function PreviewResetDialog({ busy, error, onCancel, onReset }) {
  return <ConfirmationDialog labelId="preview-reset-title" descriptionId="preview-reset-description" busy={busy} onCancel={onCancel}><h2 id="preview-reset-title">Reset this recording’s saved preview?</h2><p id="preview-reset-description">This removes only the selected recording’s saved local session and observations from this browser. It cannot be undone. Other recordings and video files are unaffected. Cancel keeps the saved data.</p>{error && <p className="save-error" role="alert">{error}</p>}<div className="confirm-actions"><button className="button button-secondary" type="button" autoFocus onClick={onCancel} disabled={busy}>Cancel</button><button className="button button-primary" type="button" onClick={onReset} disabled={busy}>{busy ? 'Resetting…' : 'Reset local preview'}</button></div></ConfirmationDialog>
}

function SaveStateBadge({ state }) {
  const labels = { idle: 'Not saved yet', unsaved: 'Unsaved changes', saving: 'Saving…', saved: 'Saved', error: 'Save failed', conflict: 'Conflict detected' }
  return <span className={`save-state save-state-${state}`}><span className="save-state-dot" />{labels[state] || labels.idle}</span>
}

function YouTubePlayer({ videoId, playerRef, onReady, onTimeUpdate, onDuration, onError }) {
  const containerRef = useRef(null)
  const callbacksRef = useRef({ onReady, onTimeUpdate, onDuration, onError })
  callbacksRef.current = { onReady, onTimeUpdate, onDuration, onError }

  useEffect(() => {
    let active = true
    let player = null
    let intervalId = null
    loadYouTubeIframeApi().then((YT) => {
      if (!active || !containerRef.current) return
      const target = document.createElement('div')
      containerRef.current.replaceChildren(target)
      player = new YT.Player(target, {
        videoId,
        playerVars: { enablejsapi: 1, origin: window.location.origin, playsinline: 1, rel: 0 },
        events: {
          onReady: (event) => {
            if (!active) return
            playerRef.current = event.target
            callbacksRef.current.onReady(event.target)
            callbacksRef.current.onDuration(Number(event.target.getDuration()) || 0)
            intervalId = window.setInterval(() => {
              if (!active || !playerRef.current) return
              callbacksRef.current.onTimeUpdate(Number(playerRef.current.getCurrentTime()) || 0)
              callbacksRef.current.onDuration(Number(playerRef.current.getDuration()) || 0)
            }, 250)
          },
          onError: () => { if (active) callbacksRef.current.onError() },
        },
      })
    }).catch(() => { if (active) callbacksRef.current.onError() })

    return () => {
      active = false
      if (intervalId) window.clearInterval(intervalId)
      if (playerRef.current === player) playerRef.current = null
      player?.destroy()
    }
  }, [videoId, playerRef])

  return <div ref={containerRef} className="youtube-player" aria-label={`YouTube video ${videoId}`} />
}

function VideoPanel({ session, videoUrl, videoFileName, videoIsRemote, playbackError, loadingVideo, onRetryPlayback, handleVideoFile, videoRef, youtubePlayerRef, youtubeVideoId, currentTime, duration, onTimeUpdate, onDuration, onPlaybackReady, onYouTubeReady, onPlaybackUnavailable, previewMode, children }) {
  const fileInputRef = useRef(null)
  const source = youtubeVideoId ? 'YouTube' : videoIsRemote ? 'Private video' : videoUrl ? 'Local file' : ''
  const fileName = videoFileName || session.videoFilename
  const placeholder = loadingVideo ? 'Opening video…' : handleVideoFile ? 'Select a video file to start' : 'Video unavailable'
  return <section className="ws-player" aria-label={`Recording ${session.recordingCode}`}>
    <div className="video-frame">{videoUrl ? youtubeVideoId ? <YouTubePlayer videoId={youtubeVideoId} playerRef={youtubePlayerRef} onReady={onYouTubeReady} onTimeUpdate={onTimeUpdate} onDuration={onDuration} onError={() => { onPlaybackUnavailable(); if (!playbackError) onRetryPlayback(true) }} /> : <video key={videoUrl} ref={videoRef} crossOrigin={videoIsRemote ? 'anonymous' : undefined} src={videoUrl} controls onError={() => { onPlaybackUnavailable(); if (!playbackError) onRetryPlayback(true) }} onEmptied={onPlaybackUnavailable} onSeeking={onPlaybackUnavailable} onSeeked={onPlaybackReady} onLoadedData={onPlaybackReady} onCanPlay={onPlaybackReady} onTimeUpdate={(event) => onTimeUpdate(event.currentTarget.currentTime)} onLoadedMetadata={(event) => onDuration(event.currentTarget.duration)} aria-label={`Video for ${session.recordingCode}`} /> : <div className="video-placeholder"><strong>{placeholder}</strong>{!loadingVideo && !handleVideoFile && <span>The researcher may need to finish the upload or restore access.</span>}</div>}</div>
    <div className="ws-player-bar"><span className="ws-clock" aria-label="Playback position"><strong>{formatTime(currentTime)}</strong> / {formatTime(duration)}</span>{children}</div>
    {playbackError && <div className="playback-error" role="alert"><strong>Playback unavailable.</strong><span>{playbackError}</span><button className="text-button" type="button" onClick={() => { onRetryPlayback(); if (youtubeVideoId && youtubePlayerRef.current) youtubePlayerRef.current.loadVideoById(youtubeVideoId); else videoRef.current?.load() }}>Retry playback</button></div>}
    <div className="ws-player-meta"><div><strong>{session.recordingCode}</strong>{(source || fileName) && <span>{[source, fileName].filter(Boolean).join(' · ')}</span>}</div>{handleVideoFile && <><input ref={fileInputRef} className="visually-hidden" type="file" accept="video/*" onChange={handleVideoFile} /><button className="button button-secondary" type="button" onClick={() => fileInputRef.current?.click()}>{videoUrl ? 'Replace local video' : 'Select local video'}</button></>}</div>
    {!videoIsRemote && !videoUrl && session.videoFilename && <p className="ws-note-line">After a refresh, select <strong>{session.videoFilename}</strong> again. A matching name doesn’t guarantee it’s the same recording.</p>}
  </section>
}

function NoteComposer({ draft, setDraft, composerRef, onCancel, onSave }) {
  return <section className="ws-entry ws-composer" aria-label="New observation"><span className="ws-time-chip captured-time">{formatTime(draft.timestampSeconds)}</span><div className="ws-entry-main"><textarea ref={composerRef} value={draft.text} onChange={(event) => setDraft((current) => ({ ...current, text: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onSave() } }} placeholder="What did you notice at this moment?" rows="3" /><div className="ws-composer-actions"><span>Ctrl/⌘ + Enter to add</span><div><button className="button button-secondary" type="button" onClick={onCancel}>Cancel</button><button className="button button-primary" type="button" onClick={onSave}>Add note</button></div></div></div></section>
}

function NoteCard({ note, updateNote, deleteNote, seekTo }) {
  const time = formatTime(Number(note.timestampSeconds))
  return <li className="ws-entry"><button className="ws-time-chip" type="button" onClick={() => seekTo(Number(note.timestampSeconds))} title={`Jump to ${time}`}>{time}</button><label className="ws-entry-main"><span className="visually-hidden">Observation at {time}</span><textarea value={note.text} onChange={(event) => updateNote(note.id, event.target.value)} rows="2" /></label><button className="ws-delete" type="button" onClick={() => deleteNote(note.id)} aria-label={`Delete note at ${time}`}>Delete</button></li>
}

function SavePanel({ onSave, onComplete, sessionStatus, saveState, saveError, previewMode, noteCount }) {
  const disabled = saveState === 'saving'
  return <footer className="ws-notes-foot">{saveError && <div className="save-error" role="alert">{saveError}</div>}<div className="ws-foot-row"><span className="ws-foot-hint">{noteCount} note{noteCount === 1 ? '' : 's'} · {previewMode ? 'saved in this browser' : 'saved to the shared workspace'}</span><div className="ws-foot-actions">{sessionStatus !== 'completed' && <button className="button button-secondary" type="button" onClick={onComplete} disabled={disabled}>Complete session</button>}<button className="button button-primary" type="button" onClick={() => onSave()} disabled={disabled}>{disabled ? 'Saving…' : 'Save notes'}</button></div></div></footer>
}

function ResearcherDashboard({ previewMode = false }) {
  const [sessions, setSessions] = useState([])
  const [recordings, setRecordings] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [recordingFilter, setRecordingFilter] = useState('')
  const [facilitatorFilter, setFacilitatorFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [toast, setToast] = useState(null)

  const notify = useCallback((message, tone = 'info') => { setToast({ message, tone }); window.setTimeout(() => setToast(null), 4200) }, [])

  async function loadData() {
    setLoading(true)
    setError('')
    if (previewMode) {
      const previewRecordings = readPreviewRecordings().map((recording) => ({ ...recording, video_status: 'ready', display_name: recording.display_name || recording.recording_code }))
      const previewSessions = previewRecordings.flatMap((recording) => {
        try {
          const session = readAndRepairPreviewSession(recording, 'preview-facilitator')
          return session ? [{ ...session, facilitatorLabel: 'Preview facilitator', serverUpdatedAt: session.serverUpdatedAt || session.createdAt || new Date().toISOString(), videoFilename: session.videoFilename || '' }] : []
        } catch {
          return []
        }
      })
      setRecordings(previewRecordings)
      setSessions(previewSessions)
      setLoading(false)
      return
    }
    // read every page so the review list and Excel export include all annotations
    let sessionRows, noteRows, recordingRows, profileRows
    try {
      ;[sessionRows, noteRows, recordingRows, profileRows] = await Promise.all([
        fetchAllRows(() => supabase.from('annotation_sessions').select('id,recording_id,facilitator_id,status,video_filename,created_at,updated_at').order('updated_at', { ascending: false }).order('id')),
        fetchAllRows(() => supabase.from('notes').select('id,session_id,timestamp_seconds,note_text,created_at,updated_at').order('timestamp_seconds').order('created_at').order('id')),
        fetchAllRows(() => supabase.from('recordings').select('id,recording_code,display_name,storage_path,external_video_url,original_filename,uploaded_at,video_duration_seconds,video_status,upload_error').order('recording_code').order('id')),
        fetchAllRows(() => supabase.from('profiles').select('id,email,display_name').order('id')),
      ])
    } catch (error) { setError(error.message); setLoading(false); return }
    setRecordings(recordingRows)
    const recordingsById = Object.fromEntries(recordingRows.map((recording) => [recording.id, recording]))
    const profilesById = Object.fromEntries(profileRows.map((profile) => [profile.id, profile]))
    const notesBySession = {}
    noteRows.forEach((note) => { notesBySession[note.session_id] = [...(notesBySession[note.session_id] || []), { id: note.id, timestampSeconds: Number(note.timestamp_seconds), text: note.note_text || '', createdAt: note.created_at, updatedAt: note.updated_at }] })
    setSessions(sessionRows.map((row) => ({ id: row.id, recordingId: row.recording_id, recordingCode: recordingsById[row.recording_id]?.recording_code || row.recording_id, facilitatorId: row.facilitator_id, facilitatorLabel: profilesById[row.facilitator_id]?.display_name || profilesById[row.facilitator_id]?.email || row.facilitator_id, status: row.status, videoFilename: row.video_filename || recordingsById[row.recording_id]?.original_filename || '', notes: sortNotes(notesBySession[row.id] || []), createdAt: row.created_at, serverUpdatedAt: row.updated_at })))
    setLoading(false)
  }

  useEffect(() => { loadData() }, [previewMode])

  const facilitatorOptions = [...new Map(sessions.map((session) => [session.facilitatorId, session.facilitatorLabel])).entries()]
  const filteredSessions = sessions.filter((session) => {
    const recordingMatches = !recordingFilter.trim() || session.recordingCode.toLowerCase().includes(recordingFilter.trim().toLowerCase())
    const facilitatorMatches = !facilitatorFilter || session.facilitatorId === facilitatorFilter
    const statusMatches = statusFilter === 'all' || session.status === statusFilter
    return recordingMatches && facilitatorMatches && statusMatches
  })
  const sameRecordingCounts = filteredSessions.reduce((counts, session) => { counts[session.recordingCode] = (counts[session.recordingCode] || 0) + 1; return counts }, {})

  function exportFiltered() {
    if (!filteredSessions.length) { notify('There are no sessions matching the current filters.', 'error'); return }
    const workbook = buildWorkbook(filteredSessions)
    const output = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
    downloadFile(`trusted_advisor_research_export_${new Date().toISOString().slice(0, 10)}.xlsx`, output, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    notify(`Exported ${filteredSessions.length} session${filteredSessions.length === 1 ? '' : 's'}.`)
  }

  const noteCount = filteredSessions.reduce((total, session) => total + session.notes.length, 0)
  const filtersActive = Boolean(recordingFilter.trim() || facilitatorFilter || statusFilter !== 'all')
  const when = (value) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
  return <>
    <header className="page-head"><div><h1>Review</h1><p className="page-sub">Recordings, and the notes facilitators saved against them.</p></div><div className="page-head-actions"><button className="button button-secondary" type="button" onClick={loadData} disabled={loading}>Refresh</button><button className="button button-primary" type="button" onClick={exportFiltered} disabled={loading || !filteredSessions.length}>Export Excel workbook</button></div></header>
    <div className="rv-layout">
      <section className="panel rv-sessions" aria-label="Saved sessions">
        <div className="rv-toolbar">
          <label className="rv-search"><span className="visually-hidden">Filter recordings</span><input value={recordingFilter} onChange={(event) => setRecordingFilter(event.target.value)} placeholder="Search recording ID" aria-label="Filter recordings" /></label>
          <label className="rv-filter"><span className="visually-hidden">Facilitator</span><select value={facilitatorFilter} onChange={(event) => setFacilitatorFilter(event.target.value)} aria-label="Facilitator"><option value="">All facilitators</option>{facilitatorOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label className="rv-filter"><span className="visually-hidden">Status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Status"><option value="all">Any status</option><option value="draft">Draft</option><option value="completed">Completed</option></select></label>
          <span className="rv-total">{filteredSessions.length} session{filteredSessions.length === 1 ? '' : 's'} · {noteCount} note{noteCount === 1 ? '' : 's'}</span>
        </div>
        {error && <div className="save-error rv-error" role="alert">{error}</div>}
        {loading ? <p className="rv-state">Loading sessions…</p> : !filteredSessions.length ? <div className="rv-state">{sessions.length && filtersActive ? <><strong>No sessions match these filters.</strong><button className="text-button" type="button" onClick={() => { setRecordingFilter(''); setFacilitatorFilter(''); setStatusFilter('all') }}>Clear filters</button></> : <><strong>No saved sessions yet.</strong><span>Sessions show up here once a facilitator saves notes.</span></>}</div> : <div className="rv-table">
          <div className="rv-row rv-head" aria-hidden="true"><span>Recording</span><span>Facilitator</span><span>Notes</span><span>Status</span><span>Updated</span></div>
          {filteredSessions.map((session) => <details className="rv-item" key={session.id}><summary className="rv-row"><strong>{session.recordingCode}</strong><span>{session.facilitatorLabel}</span><span className="rv-num">{session.notes.length}<span className="rv-mobile-label"> notes</span></span><span><span className={`session-status-badge status-${session.status}`}>{SESSION_STATUS_LABELS[session.status]}</span></span><span className="rv-date">{when(session.serverUpdatedAt)}</span></summary><div className="rv-detail"><p className="rv-detail-meta">Started {when(session.createdAt)}{session.videoFilename ? ` · ${session.videoFilename}` : ''}</p>{session.notes.length ? <ol className="rv-notes">{sortNotes(session.notes).map((note) => <li key={note.id}><span className="rv-time">{formatTime(note.timestampSeconds)}</span><p>{note.text}</p><span className="rv-note-id" title="Note ID">{note.id}</span></li>)}</ol> : <p className="rv-detail-empty">No notes in this session.</p>}</div></details>)}
        </div>}
      </section>
      <ResearcherRecordingManager previewMode={previewMode} recordings={recordings} onChanged={loadData} notify={notify} />
    </div>
    {toast && <div className={`toast toast-${toast.tone}`} role="status" aria-live="polite">{toast.message}</div>}
  </>
}

function ResearcherRecordingManager({ previewMode = false, recordings, onChanged, notify }) {
  const [open, setOpen] = useState(false)
  const [recordingCode, setRecordingCode] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [retryTarget, setRetryTarget] = useState(null)
  const [progress, setProgress] = useState(0)
  const [state, setState] = useState('idle')
  const [error, setError] = useState('')
  const fileInputRef = useRef(null)

  function resetForm() {
    setRecordingCode('')
    setDisplayName('')
    setVideoUrl('')
    setRetryTarget(null)
    setProgress(0)
    setState('idle')
    setError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function submit(event) {
    event.preventDefault()
    const code = recordingCode.trim()
    const name = displayName.trim()
    const link = videoUrl.trim()
    if (!code || !name || !link) { setError('Enter a Recording ID, display name and video link.'); return }
    if (!getYouTubeVideoId(link)) { setState('error'); setError('Paste a valid public or unlisted YouTube video link.'); return }
    setState('uploading')
    setError('')
    try {
      if (previewMode) {
        if (readPreviewRecordings().some((recording) => recording.recording_code.toLowerCase() === code.toLowerCase())) {
          setState('error')
          setError('That Recording ID already exists. Choose a different ID.')
          return
        }
        const id = `preview-recording-${makeUuid()}`
        savePreviewRecording({ id, recording_code: code, display_name: name, external_video_url: link, original_filename: '', video_status: 'ready' })
        setState('success')
        notify(`${code} is ready in preview.`)
        resetForm()
        setOpen(false)
        await onChanged()
        return
      }
      const { error: insertError } = await supabase.from('recordings').insert({ recording_code: code, display_name: name, external_video_url: link, video_status: 'ready', uploaded_at: new Date().toISOString() })
      if (insertError) {
        if (insertError.code === '23505') throw new Error('That Recording ID already exists. Choose a different ID.')
        throw insertError
      }
      setState('success')
      notify(`${code} is ready for all facilitators.`)
      resetForm()
      setOpen(false)
      await onChanged()
    } catch (error) {
      const message = notifyError(error)
      setState('error')
      setError(message)
      await onChanged()
    }
  }

  return <aside className="panel rv-recordings" aria-label="Recordings"><header className="rv-rec-head"><div className="ws-title"><h2>Recordings</h2><span className="ws-count">{recordings.length}</span></div><button className={open ? 'button button-secondary' : 'button button-primary'} type="button" onClick={() => { setOpen((current) => !current); setError('') }}>{open ? 'Close' : 'Add recording'}</button></header>{open && <form className="rv-rec-form" onSubmit={submit}><label className="form-field">Recording ID<input value={recordingCode} onChange={(event) => setRecordingCode(event.target.value)} placeholder="TA-2026-014" disabled={state === 'uploading'} /></label><label className="form-field">Display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Short name for the team" disabled={state === 'uploading'} /></label><label className="form-field">YouTube link<input type="url" value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} placeholder="https://youtu.be/…" disabled={state === 'uploading'} /></label>{error && <div className="save-error" role="alert">{error}</div>}<p className="rv-rec-hint">{previewMode ? 'Preview only: the link is saved in this browser.' : 'YouTube hosts the video; only the link is stored here.'}</p><button className="button button-primary" type="submit" disabled={state === 'uploading'}>{state === 'uploading' ? 'Adding…' : state === 'error' ? 'Try again' : 'Add recording'}</button></form>}{recordings.length ? <ul className="rv-rec-list">{recordings.map((recording) => <li className="catalog-row" key={recording.id}><div><strong>{recording.recording_code}</strong>{recording.display_name && recording.display_name !== recording.recording_code && <span>{recording.display_name}</span>}</div><span className={`catalog-status catalog-${recording.video_status}`}>{recording.video_status === 'ready' ? 'Ready' : recording.video_status === 'failed' ? 'Link error' : 'Pending'}</span></li>)}</ul> : <p className="rv-state">No recordings yet. Add one to make it available to facilitators.</p>}</aside>
}

export default App
export { AppShell }

createRoot(document.getElementById('root')).render(<App />)
