// the feature list (model 1 input 1). it is loaded by a researcher from the workbook or the
// extracted json and kept only in that researcher's browser. it is never bundled into the app,
// so facilitators cannot find the signal list in the site's code
import * as XLSX from 'xlsx'
import { buildCatalogue } from '../../model1/src/catalogue.js'

const STORAGE_KEY = 'signal-discovery-feature-list'

export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

// accepts the research workbook (.xlsx) or model1/catalogue/feature_catalogue.json
export async function catalogueFromFile(file) {
  const buffer = await file.arrayBuffer()
  const hash = await sha256Hex(buffer)
  let catalogue
  if (file.name.toLowerCase().endsWith('.json')) {
    catalogue = JSON.parse(new TextDecoder().decode(buffer))
    if (!Array.isArray(catalogue.features) || !catalogue.features.length) throw new Error('This JSON file has no features. Use feature_catalogue.json from model1/catalogue.')
  } else {
    catalogue = buildCatalogue(XLSX.read(buffer, { type: 'array' }))
  }
  return {
    features: catalogue.features,
    competencies: catalogue.competencies || [],
    label: file.name,
    sha256: hash,
    loaded_at: new Date().toISOString(),
  }
}

// when the app runs on a researcher's own laptop (npm run dev), the feature list is read
// from the repo automatically. the built website never contains this file, so it stays
// hidden from facilitators on the deployed site
export const REPO_CATALOGUE_URL = '/model1/catalogue/feature_catalogue.json'

export async function loadRepoCatalogue(fetchImpl = fetch) {
  const response = await fetchImpl(REPO_CATALOGUE_URL)
  if (!response.ok) throw new Error(`Could not read ${REPO_CATALOGUE_URL} (${response.status})`)
  const catalogue = await catalogueFromFile(new File([await response.arrayBuffer()], 'feature_catalogue.json'))
  return { ...catalogue, label: 'feature_catalogue.json from the repo', source: 'repo' }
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
