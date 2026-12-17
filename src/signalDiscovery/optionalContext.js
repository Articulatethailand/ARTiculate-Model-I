import * as XLSX from 'xlsx'

const COLUMNS = ['Category', 'Feature name', 'Observable behaviour', 'Example (optional)']

export function contextTemplate() {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([COLUMNS])
  sheet['!cols'] = [{ wch: 25 }, { wch: 30 }, { wch: 65 }, { wch: 55 }]
  XLSX.utils.book_append_sheet(workbook, sheet, 'Features')
  const instructions = XLSX.utils.aoa_to_sheet([
    ['How to use this template'],
    ['See the Example sheet for completed sample rows. The app imports only the Features sheet.'],
    ['Add one observable behaviour per row on the Features sheet. Leave the Example column blank if not needed.'],
    ['The app assigns feature IDs automatically. You can use these features with or without the master catalogue.'],
  ])
  instructions['!cols'] = [{ wch: 100 }]
  XLSX.utils.book_append_sheet(workbook, instructions, 'Instructions')
  const example = XLSX.utils.aoa_to_sheet([
    COLUMNS,
    ['Customer awareness', 'Recognises confusion', 'Acknowledges when the customer says they are confused', 'Shall I explain that again?'],
    ['Customer awareness', 'Responds to hesitation', 'Asks about the customer’s concern after they express hesitation', 'What are you unsure about?'],
  ])
  example['!cols'] = [{ wch: 25 }, { wch: 30 }, { wch: 65 }, { wch: 55 }]
  XLSX.utils.book_append_sheet(workbook, example, 'Example')
  return XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })
}

export function parseContextWorkbook(buffer) {
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheet = workbook.Sheets.Features
  if (!sheet) throw new Error('The workbook must contain a Features sheet. Use the downloadable template.')
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false })
  const header = (rows[0] || []).map((value) => String(value).trim())
  for (const name of COLUMNS.slice(0, 3)) if (!header.includes(name)) throw new Error(`Missing column: ${name}. Use the downloadable template.`)
  if (new Set(header.filter(Boolean)).size !== header.filter(Boolean).length) throw new Error('The template has duplicate column names.')
  const index = COLUMNS.map((name) => header.indexOf(name))
  const features = rows.slice(1).map((row, i) => {
    const values = index.map((column) => column < 0 ? '' : String(row[column] ?? '').trim())
    if (!values.some(Boolean)) return null
    if (values.slice(0, 3).some((value) => !value)) throw new Error(`Row ${i + 2} needs a category, feature name and observable behaviour.`)
    return { category: values[0], name: values[1], behaviour: values[2], example: values[3] }
  }).filter(Boolean)
  return validateContextFeatures(features)
}

export function validateContextFeatures(features) {
  if (!Array.isArray(features) || !features.length) throw new Error('Add at least one feature.')
  if (features.length > 999) throw new Error('A context can have at most 999 features.')
  return features.map((feature, index) => {
    const clean = Object.fromEntries(['category', 'name', 'behaviour', 'example'].map((key) => [key, String(feature[key] ?? '').trim()]))
    if (!clean.category || !clean.name || !clean.behaviour) throw new Error(`Feature ${index + 1} needs a category, feature name and observable behaviour.`)
    if (Object.values(clean).some((value) => value.length > 1000)) throw new Error(`Feature ${index + 1} has a field longer than 1,000 characters.`)
    return { id: `F${String(index + 1).padStart(3, '0')}`, ...clean, industry: 'General', linked_general_id: null }
  })
}

export function combineContext(master, context, { includeMaster = true } = {}) {
  if (!includeMaster) {
    if (!context) throw new Error('Select an imported context or include the master context.')
    return { label: context.name, features: validateContextFeatures(context.features), competencies: [], includes_master: false, optional_context: { id: context.id, name: context.name } }
  }
  if (!master) throw new Error('The master context has not loaded yet.')
  if (!context) return master
  const additions = validateContextFeatures(context.features)
  const used = new Set(master.features.map((feature) => feature.id))
  if (additions.some((feature) => used.has(feature.id))) throw new Error('The master feature list already uses an F-series ID. Choose a compatible master list.')
  return { ...master, label: `${master.label} + ${context.name}`, features: [...master.features, ...additions], optional_context: { id: context.id, name: context.name } }
}
