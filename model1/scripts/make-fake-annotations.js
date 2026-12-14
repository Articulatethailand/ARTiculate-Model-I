#!/usr/bin/env node
// turns model1/sample-data/fake_annotations.json into the same xlsx the app's researcher export makes,
// using the app's own export code so the format matches exactly. the gold answers are left out
import { readFileSync, writeFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { buildWorkbook } from '../../src/lib/annotationData.js'

const input = process.argv[2] || 'model1/sample-data/fake_annotations.json'
const output = process.argv[3] || 'model1/sample-data/fake_annotations_export.xlsx'

const fake = JSON.parse(readFileSync(input, 'utf8'))
const created = '2026-12-14T02:00:00Z'

const sessions = fake.sessions.map((session) => ({
  recordingCode: session.recording,
  facilitatorId: session.facilitator,
  status: session.status,
  videoFilename: `${session.recording}.mp4`,
  createdAt: created,
  serverUpdatedAt: created,
  notes: session.notes.map((note) => ({
    id: note.id,
    timestampSeconds: note.t,
    text: note.text,
    createdAt: created,
    updatedAt: created,
  })),
}))

writeFileSync(output, XLSX.write(buildWorkbook(sessions), { type: 'buffer', bookType: 'xlsx' }))
const noteCount = sessions.reduce((sum, session) => sum + session.notes.length, 0)
console.log(`Wrote ${output}: ${sessions.length} sessions, ${noteCount} notes (synthetic)`)
