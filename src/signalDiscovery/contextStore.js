import { supabase } from '../lib/supabaseClient.js'
import { validateContextFeatures } from './optionalContext.js'
import { fetchAllRows } from '../lib/fetchAllRows.js'

const KEY = 'signal-discovery-optional-contexts-v1'
export async function listContexts(preview) {
  if (preview) return JSON.parse(localStorage.getItem(KEY) || '[]')
  if (!supabase) throw new Error('Supabase is not configured.')
  return fetchAllRows(() => supabase.from('signal_discovery_contexts').select('*').order('created_at', { ascending: false }).order('id'))
}
export async function saveContext(preview, name, features) {
  const cleanName = String(name || '').trim()
  if (!cleanName || cleanName.length > 120) throw new Error('Enter a context name of at most 120 characters.')
  const clean = validateContextFeatures(features)
  if (preview) {
    const value = { id: crypto.randomUUID(), name: cleanName, features: clean, created_at: new Date().toISOString() }
    localStorage.setItem(KEY, JSON.stringify([value, ...await listContexts(true)]))
    return value
  }
  if (!supabase) throw new Error('Supabase is not configured.')
  const { data, error } = await supabase.rpc('save_signal_discovery_context', { p_name: cleanName, p_features: clean })
  if (error) throw new Error(error.message)
  const saved = Array.isArray(data) ? data[0] : data
  if (!saved?.id) throw new Error('The database did not return the saved context.')
  return saved
}
