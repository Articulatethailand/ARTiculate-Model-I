// file access for the command line tool. everything else in model1/src also runs in the browser
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'
import { buildCatalogue } from './catalogue.js'

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

// read an xlsx file and keep its hash so a run can record exactly which file it used
export function readWorkbookFile(path) {
  const buffer = readFileSync(path)
  return { book: XLSX.read(buffer, { type: 'buffer' }), sha256: sha256(buffer) }
}

export function loadCatalogue(path, options) {
  const { book, sha256: hash } = readWorkbookFile(path)
  return { ...buildCatalogue(book, options), source: { file: path, sha256: hash } }
}
