// Stand-ins used only while taking screenshots:
// - a fake Supabase client (replaces src/lib/supabaseClient.js in the browser)
// - a fake YouTube player (draws a placeholder frame instead of loading YouTube)
// - a fake Signal Discovery AI relay
// All data stays in browser memory. No request reaches Supabase, YouTube or the AI service.

export const FAKE_SUPABASE_MODULE = `
import { planUsage } from '/src/lib/rubricScoring.js';
export const supabaseConfigured = true;
export const supabaseUrl = 'https://fake.supabase.invalid';
export const supabaseAnonKey = 'fake-anon-key';
export const VIDEO_BUCKET = 'fake-bucket';
const state = () => window.__FAKE__;
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const me = () => state().profileId ? state().db.profiles.find((p) => p.id === state().profileId) : null;
const listeners = new Set();
function session() {
  const s = state();
  return s.userId ? { access_token: 'fake-token', user: { id: s.userId, email: s.userEmail || 'user@example.test' } } : null;
}
function query(table) {
  const filters = [], orders = [];
  let mode = 'select', payload = null;
  const rows = () => {
    let out = [...(state().db[table] || [])].filter((row) => filters.every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value));
    out.sort((a, b) => { for (const [key, asc] of orders) { const n = String(a[key] ?? '').localeCompare(String(b[key] ?? '')); if (n) return asc ? n : -n } return 0 });
    return out;
  };
  const q = {
    select() { return q },
    eq(key, value) { filters.push([key, value]); return q },
    in(key, values) { filters.push([key, values]); return q },
    order(key, options = {}) { orders.push([key, options.ascending !== false]); return q },
    range(from, to) { return Promise.resolve({ data: rows().slice(from, to + 1), error: null }) },
    maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }) },
    single() { const r = rows()[0]; return Promise.resolve(r ? { data: r, error: null } : { data: null, error: { message: 'No rows' } }) },
    insert(value) {
      const list = state().db[table];
      const row = Array.isArray(value) ? value[0] : value;
      if (table === 'recordings' && list.some((r) => r.recording_code.toLowerCase() === String(row.recording_code).toLowerCase())) return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate' } });
      list.push({ id: uuid(), ...row });
      return Promise.resolve({ data: null, error: null });
    },
    then(resolve, reject) { return Promise.resolve({ data: rows(), error: null }).then(resolve, reject) },
  };
  return q;
}
async function rpc(name, p) {
  const db = state().db, user = me();
  try {
    if (name === 'save_annotation_session') {
      let row = db.annotation_sessions.find((s) => s.id === p.p_session_id);
      const t = now();
      if (!row) { row = { id: p.p_session_id, recording_id: p.p_recording_id, facilitator_id: user.id, created_at: t }; db.annotation_sessions.push(row) }
      Object.assign(row, { status: p.p_status, video_filename: p.p_video_filename, updated_at: t });
      db.notes = db.notes.filter((n) => n.session_id !== row.id).concat(p.p_notes.map((n) => ({ id: n.id, session_id: row.id, timestamp_seconds: n.timestamp_seconds, note_text: n.note_text, created_at: t, updated_at: t })));
      return { data: { id: row.id, created_at: row.created_at, updated_at: t }, error: null };
    }
    if (name === 'submit_rubric_assessment') {
      const type = { expert_facilitator: 'expert', new_facilitator: 'new', researcher: 'researcher' }[user.role] || 'unknown';
      const id = uuid();
      db.rubric_assessments.push({ id, recording_id: p.p_recording, rubric_id: p.p_rubric, facilitator_id: user.id, scores: p.p_scores, assessment_type: type, type_source: 'at_submission', created_at: now() });
      return { data: id, error: null };
    }
    if (name === 'record_model2_usage') {
      const entries = planUsage(db.rubric_assessments, db.model2_usage, p.p_ids, p.p_kind);
      db.model2_usage.push(...entries);
      return { data: entries.length, error: null };
    }
    if (name === 'record_model2_review') {
      db.model2_review_decisions.unshift({ id: uuid(), assessment_id: p.p_assessment, evaluation_created_at: p.p_version, decision: p.p_decision, reviewed_by: user.id, reviewed_at: now() });
      return { data: 1, error: null };
    }
    if (name === 'publish_signal_rubric') {
      const existing = db.scoring_rubrics.find((r) => r.name === p.p_rubric.name && r.version === p.p_rubric.version);
      if (existing) return { data: existing.id, error: null };
      const id = uuid();
      db.scoring_rubrics.push({ ...p.p_rubric, id, created_at: now() });
      return { data: id, error: null };
    }
    if (name === 'set_user_role') {
      db.profiles.find((r) => r.id === p.p_user_id).role = p.p_role;
      return { data: null, error: null };
    }
    if (name === 'save_signal_discovery_context') {
      const row = { id: uuid(), name: p.p_name, features: p.p_features, created_at: now() };
      db.signal_discovery_contexts.unshift(row);
      return { data: row, error: null };
    }
    return { data: null, error: { message: 'Unknown action ' + name } };
  } catch (error) { return { data: null, error: { message: error.message } } }
}
export const supabase = {
  from: query,
  rpc,
  auth: {
    async getSession() { return { data: { session: session() }, error: null } },
    onAuthStateChange(callback) { listeners.add(callback); return { data: { subscription: { unsubscribe() { listeners.delete(callback) } } } } },
    async signInWithPassword() { return { data: null, error: { message: 'Invalid login credentials' } } },
    async signUp() { return { data: { session: null, user: null }, error: null } },
    async signOut() { state().userId = null; listeners.forEach((l) => l('SIGNED_OUT', null)); return { error: null } },
  },
  storage: { from() { return { async createSignedUrl() { return { data: null, error: { message: 'Not used in screenshots' } } } } } },
};
`

// Draws a neutral "sample video" frame and reports a fixed playback position.
export const FAKE_YOUTUBE_API = `
window.YT = { Player: function (target, options) {
  const frame = document.createElement('div');
  frame.setAttribute('role', 'img');
  frame.setAttribute('aria-label', 'Sample role-play video');
  frame.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:linear-gradient(135deg,#1d3557,#274c77 55%,#3b6e8f);color:#fff;font:600 18px system-ui;position:relative';
  frame.innerHTML = '<svg width="120" height="80" viewBox="0 0 120 80" aria-hidden="true"><circle cx="35" cy="26" r="14" fill="#a8dadc"/><rect x="17" y="44" width="36" height="30" rx="12" fill="#a8dadc"/><circle cx="85" cy="26" r="14" fill="#f1faee"/><rect x="67" y="44" width="36" height="30" rx="12" fill="#f1faee"/></svg><span>Sample role-play video</span><span style="font:400 13px system-ui;opacity:.8">Adviser and customer (actors)</span><div style="position:absolute;left:16px;right:16px;bottom:14px;height:5px;border-radius:3px;background:rgba(255,255,255,.25)"><div style="width:20%;height:100%;border-radius:3px;background:#e63946"></div></div>';
  target.replaceWith(frame);
  let time = 83.4;
  window.__fakeYouTube = { setTime: (seconds) => { time = seconds } };
  this.getCurrentTime = () => time;
  this.getDuration = () => 412;
  this.seekTo = (seconds) => { time = seconds };
  this.loadVideoById = () => {};
  this.destroy = () => frame.remove();
  setTimeout(() => options.events.onReady({ target: this }), 30);
} };
setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);
`

// Answers the three kinds of AI request Signal Discovery makes.
export function fakeRelayReply(body) {
  const { messages } = body
  const system = messages[0].content
  if (system.includes('Decide which communication features')) {
    const text = messages[1].content.split('"""\n')[1]?.split('\n"""')[0] || ''
    return { message: { content: JSON.stringify({ features: [{ evidence: text.slice(0, 12), feature_id: 'G010', occurrence: 'present', facilitator_view: 'positive', confidence: 'high', doubt: '' }], possible_features: [], new_behaviour: '', new_behaviour_occurrence: 'not_applicable', new_behaviour_view: 'not_applicable', relevant: true }) } }
  }
  if (system.includes('Group them into broader competency categories')) {
    return { message: { content: JSON.stringify({ categories: [{ category: 'Active Listening', description: 'Sample category', item_keys: ['G010'] }] }) } }
  }
  const evidence = JSON.parse(messages[1].content.match(/evidence records: (\[.*\])/)[1])
  return { message: { content: JSON.stringify({ signals: [{ signal: 'Restates the customer’s concern in their own words.', item_keys: ['G010'], evidence_note_ids: evidence.map((record) => record.note_id), importance_score: 4, rationale: 'Sample rationale.' }] }) } }
}
