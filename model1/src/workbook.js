import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'

// read an xlsx file and keep its hash so a run can record exactly which file it used
export function readWorkbookFile(path) {
  const buffer = readFileSync(path)
  return { book: XLSX.read(buffer, { type: 'buffer' }), sha256: sha256(buffer) }
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function clean(value) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/\s+/g, ' ').trim()
}

function isBlankRow(row) {
  return !row || row.every((cell) => clean(cell) === '')
}

// research sheets have a title above each table and can hold several tables,
// so we find the table by its first few header labels instead of a fixed row
export function readTable(book, sheetName, headerStart) {
  const sheet = book.Sheets[sheetName]
  if (!sheet) throw new Error(`Workbook has no "${sheetName}" sheet`)
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: true, defval: null, raw: false })

  let headerRow = -1
  let offset = -1
  for (let r = 0; r < rows.length && headerRow < 0; r += 1) {
    const row = rows[r] || []
    for (let c = 0; c < row.length; c += 1) {
      if (headerStart.every((label, i) => clean(row[c + i]) === label)) {
        headerRow = r
        offset = c
        break
      }
    }
  }
  if (headerRow < 0) throw new Error(`Sheet "${sheetName}" has no table starting with: ${headerStart.join(' | ')}`)

  const headers = rows[headerRow].slice(offset).map(clean)
  while (headers.length && headers[headers.length - 1] === '') headers.pop()

  // the table ends at the first blank row
  const records = []
  for (let r = headerRow + 1; r < rows.length; r += 1) {
    const row = rows[r]
    if (isBlankRow(row)) break
    const record = {}
    headers.forEach((header, i) => { if (header) record[header] = clean(row[offset + i]) })
    records.push(record)
  }
  return records
}
