import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import * as XLSX from 'xlsx'
import { sha256 } from './nodeFiles.js'
import { notesFromExportBook, notesFromJson, prepareNotes } from './notes.js'

// loads facilitator annotations (input 2) from a file for the command line tool
export function loadAnnotations(path, { includeDrafts = false } = {}) {
  const buffer = readFileSync(path)
  const all = extname(path).toLowerCase() === '.json'
    ? notesFromJson(buffer.toString('utf8'))
    : notesFromExportBook(XLSX.read(buffer, { type: 'buffer' }))
  return { ...prepareNotes(all, { includeDrafts }), source: { file: path, sha256: sha256(buffer) } }
}
