import { readTable, readWorkbookFile } from './workbook.js'

// turns text like "Maps to G1; G010–G013, G020." into a list of ids,
// expanding ranges such as G010–G013 into G010, G011, G012, G013
export function parseIdList(text) {
  const ids = []
  const rangePattern = /([A-Z])(\d{3})\s*[–-]\s*\1?(\d{3})/g
  let rest = String(text || '')
  rest = rest.replace(rangePattern, (_, letter, from, to) => {
    for (let n = Number(from); n <= Number(to); n += 1) ids.push(`${letter}${String(n).padStart(3, '0')}`)
    return ' '
  })
  for (const match of rest.matchAll(/\b([A-Z]\d{3}|[GIK]\d)\b/g)) ids.push(match[1])
  return [...new Set(ids)]
}

function industryMatches(industry, wanted) {
  if (wanted.includes('all')) return true
  return wanted.includes(String(industry).toLowerCase())
}

// builds the feature catalogue (input 1) from the research workbook.
// features are the fine-grained signals (G001-G063) plus industry rows (I001..., H001...).
// competencies, rubric links and labelling guide links are kept as hints for grouping and traceability.
export function buildCatalogue(book, { industries = ['insurance'] } = {}) {
  const wanted = industries.map((value) => String(value).toLowerCase())
  const features = []

  for (const row of readTable(book, 'Signals', ['Signal ID', 'Category', 'Signal'])) {
    if (!row['Signal ID']) continue
    features.push({
      id: row['Signal ID'],
      source_sheet: 'Signals',
      industry: 'General',
      category: row.Category,
      name: row.Signal,
      behaviour: row['Observable behaviour'],
      example: row['Invented example'],
      caution: row['Opportunity / caution'],
      modality: row['Evidence modality'],
      research_basis: row['Research basis'],
      linked_general_id: null,
    })
  }

  for (const row of readTable(book, 'Industry', ['Application ID', 'Industry', 'Category', 'Application'])) {
    if (!row['Application ID'] || !industryMatches(row.Industry, wanted)) continue
    features.push({
      id: row['Application ID'],
      source_sheet: 'Industry',
      industry: row.Industry,
      category: `${row.Industry}: ${row.Category}`,
      name: row.Application,
      behaviour: row['Observable behaviour'],
      example: row['Invented example'],
      caution: row['Opportunity / caution'],
      modality: row.Evidence,
      research_basis: row['Research basis'],
      linked_general_id: row['General signal ID'] || null,
    })
  }

  const seen = new Set()
  for (const feature of features) {
    if (seen.has(feature.id)) throw new Error(`Duplicate feature id in workbook: ${feature.id}`)
    seen.add(feature.id)
    feature.competency_ids = []
    feature.rubric_ids = []
    feature.lg_ids = []
  }
  if (!features.length) throw new Error('No features found in the workbook')
  const byId = new Map(features.map((feature) => [feature.id, feature]))

  const competencies = readTable(book, 'Competencies', ['Competency ID', 'Module', 'Competency'])
    .filter((row) => row['Competency ID'])
    .map((row) => ({ id: row['Competency ID'], module: row.Module, name: row.Competency, indicator: row.Indicator }))

  const rubric = book.Sheets.Rubric
    ? readTable(book, 'Rubric', ['Rubric ID', 'Current section or criterion'])
      .filter((row) => row['Rubric ID'])
      .map((row) => ({ id: row['Rubric ID'], criterion: row['Current section or criterion'] }))
    : []

  // mappings link competencies and rubric criteria to signals
  if (book.Sheets.Mappings) {
    for (const row of readTable(book, 'Mappings', ['Link type', 'From ID'])) {
      const feature = byId.get(row['To ID'])
      if (!feature) continue
      if (row['Link type'] === 'Competency to signal') feature.competency_ids.push(row['From ID'])
      if (row['Link type'] === 'Rubric to signal') feature.rubric_ids.push(row['From ID'])
    }
  }

  // the labelling guide (LG-1.0) says which signals each LG feature covers
  const labellingGuide = []
  if (book.Sheets['Labelling Guide']) {
    for (const row of readTable(book, 'Labelling Guide', ['Signal ID', 'Main signal', 'Candidate measurement'])) {
      if (!row['Signal ID']) continue
      const mapped = parseIdList(row['Key / mapping / code range'])
      labellingGuide.push({ id: row['Signal ID'], name: row['Main signal'], mapped_ids: mapped })
      for (const id of mapped) byId.get(id)?.lg_ids.push(row['Signal ID'])
    }
  }

  for (const feature of features) {
    feature.competency_ids = [...new Set(feature.competency_ids)]
    feature.rubric_ids = [...new Set(feature.rubric_ids)]
    feature.lg_ids = [...new Set(feature.lg_ids)]
  }

  return { features, competencies, rubric, labelling_guide: labellingGuide, industries: wanted }
}

export function loadCatalogue(path, options) {
  const { book, sha256 } = readWorkbookFile(path)
  return { ...buildCatalogue(book, options), source: { file: path, sha256 } }
}
