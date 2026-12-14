// the feature list (model 1 input 1). the app ships with model1/catalogue/feature_catalogue.json,
// and a researcher can load a newer workbook or json to use instead, kept in their browser
import * as XLSX from 'xlsx'
import { buildCatalogue } from '../../model1/src/catalogue.js'

const STORAGE_KEY = 'signal-discovery-feature-list'

export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function fromJsonText(text) {
  const catalogue = JSON.parse(text)
  if (!Array.isArray(catalogue.features) || !catalogue.features.length) throw new Error('This JSON file has no features. Use feature_catalogue.json from model1/catalogue.')
  return catalogue
}

function summary(catalogue, label, hash, source) {
  return {
    features: catalogue.features,
    competencies: catalogue.competencies || [],
    label,
    sha256: hash,
    loaded_at: new Date().toISOString(),
    source,
  }
}

// the list built into the app, from the text of model1/catalogue/feature_catalogue.json
export async function builtInCatalogue(text) {
  return summary(fromJsonText(text), 'feature_catalogue.json (built into the app)', await sha256Hex(new TextEncoder().encode(text)), 'built-in')
}

// a newer list a researcher loads: the research workbook (.xlsx) or a feature_catalogue.json
export async function catalogueFromFile(file) {
  const buffer = await file.arrayBuffer()
  const hash = await sha256Hex(buffer)
  const catalogue = file.name.toLowerCase().endsWith('.json')
    ? fromJsonText(new TextDecoder().decode(buffer))
    : buildCatalogue(XLSX.read(buffer, { type: 'array' }))
  return summary(catalogue, file.name, hash, 'file')
}

export function saveCatalogue(catalogue, storage = window.localStorage) {
  storage.setItem(STORAGE_KEY, JSON.stringify(catalogue))
}

export function readSavedCatalogue(storage = window.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) || 'null')
    return saved?.features?.length ? saved : null
  } catch {
    return null
  }
}

export function forgetCatalogue(storage = window.localStorage) {
  storage.removeItem(STORAGE_KEY)
}
