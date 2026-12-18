import { blockExternalRequests } from './preview.js'

export const scoringRubric = { id: 'rubric-1', name: 'Synthetic rubric', version: '1', components: [{ id: 'C1', label: 'Synthetic criterion', max: 5 }] }

// A bounded, failure-injectable API stand-in. No requests reach Supabase.
export async function mockScoringBackend(page, { rows = [], rubrics = [scoringRubric], usage = [], reviews = [], people = [], serverLimit = 1000 } = {}) {
  await blockExternalRequests(page)
  await page.addInitScript(state => {
    window.scoringBackend = { ...state, calls: [], writes: [], failWrites: false, failReads: false, failAfterWrite: false, failAt: null }
  }, { rows, rubrics, usage, reviews, people, serverLimit })
  await page.route('**/src/lib/supabaseClient.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      import { planUsage } from '/src/lib/rubricScoring.js';
      export const supabaseConfigured = false, supabaseUrl = '', supabaseAnonKey = '', VIDEO_BUCKET = 'synthetic';
      const recording = { id: 'synthetic-recording', recording_code: 'SYN-001', video_status: 'ready' };
      const session = { id: 'synthetic-completed-session', recording_id: recording.id, facilitator_id: 'synthetic-facilitator', status: 'completed', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
      export const supabase = {
        from(table) {
          const db = window.scoringBackend, filters = [], orders = [];
          let ids = null;
          const source = () => table === 'recordings' ? [recording] : table === 'scoring_rubrics' ? db.rubrics : table === 'rubric_assessments' ? db.rows : table === 'model2_usage' ? db.usage : table === 'model2_review_decisions' ? db.reviews : table === 'profiles' ? db.people : [];
          const query = {
            select() { return query },
            eq(key, value) { filters.push([key, value]); return query },
            in(key, values) { ids = values; filters.push([key, values]); return query },
            order(key) { orders.push(key); return query },
            range(from, to) {
              db.calls.push({table, from, to, orders: [...orders], ids});
              if ((db.failReads && ['rubric_assessments','model2_usage'].includes(table)) || (db.failAt?.table === table && from >= db.failAt.from)) return Promise.resolve({data:null,error:{message:'Synthetic read failure'}});
              const filtered = source().filter(r => filters.every(([key, value]) => Array.isArray(value) ? value.includes(r[key]) : r[key] === value));
              filtered.sort((a,b) => { for (const key of orders) { const n = String(a[key]).localeCompare(String(b[key])); if (n) return n } return 0 });
              return Promise.resolve({ data:filtered.slice(from, Math.min(to + 1, from + db.serverLimit)), error:null });
            },
            maybeSingle() { return Promise.resolve({data:table === 'recordings' ? recording : table === 'annotation_sessions' ? session : null,error:null}) },
            then(resolve) { return Promise.resolve({data:source(),error:null}).then(resolve) },
          };
          return query;
        },
        async rpc(name, params) {
          const db = window.scoringBackend;
          db.writes.push({name, params});
          if (db.failWrites) return {data:null,error:{message:'Synthetic write failure'}};
          if (name === 'submit_rubric_assessment') {
            if (db.rows.some(r => r.recording_id === params.p_recording && r.rubric_id === params.p_rubric && r.facilitator_id === 'synthetic-facilitator')) return {data:null,error:{message:'Duplicate submission'}};
            const id = 'saved-assessment';
            db.rows.push({id,recording_id:params.p_recording,rubric_id:params.p_rubric,facilitator_id:'synthetic-facilitator',scores:params.p_scores,assessment_type:'expert',type_source:'at_submission',created_at:'2026-01-01'});
            if (db.failAfterWrite) db.failReads = true;
            return {data:id,error:null};
          }
          if (name === 'record_model2_usage') {
            try {
              if (params.p_ids.length > 200) throw Error('Invalid selection');
              db.usage.push(...planUsage(db.rows,db.usage,params.p_ids,params.p_kind));
              if (db.failAfterWrite) db.failReads = true;
              return {data:params.p_ids.length,error:null};
            } catch(error) { return {data:null,error:{message:error.message}} }
          }
          throw Error('Unexpected RPC: ' + name);
        },
      };
    `,
  }))
}
