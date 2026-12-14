import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256 } from './nodeFiles.js'

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function table(headers, rows) {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(escapeCell).join(' | ')} |`),
  ].join('\n')
}

// readable version of the catalogue so the team can check what the model is given
export function catalogueMarkdown(catalogue) {
  const generalFeatures = catalogue.features.filter((f) => f.industry === 'General')
  const industryFeatures = catalogue.features.filter((f) => f.industry !== 'General')
  const featureRows = (list) => list.map((f) => [
    f.id, f.category, f.name, f.behaviour, f.example, f.competency_ids.join(', '), f.lg_ids.join(', '),
  ])
  const headers = ['ID', 'Category', 'Feature', 'Observable behaviour', 'Example', 'Competency', 'LG-1.0']

  return `# Model 1 feature catalogue (input 1)

Extracted from \`${catalogue.source.file.split(/[\\/]/).pop()}\` (sha256 \`${catalogue.source.sha256.slice(0, 12)}\`).
Industries included: ${catalogue.industries.join(', ')}. ${catalogue.features.length} features.

This is what the model sees when it tags facilitator annotations. Edit the workbook, not this file, then re-run the extract.

## General signals (${generalFeatures.length})

${table(headers, featureRows(generalFeatures))}

## Industry signals (${industryFeatures.length})

${table(headers, featureRows(industryFeatures))}

## Competencies (grouping hints)

${table(['ID', 'Module', 'Competency', 'Indicator'], catalogue.competencies.map((c) => [c.id, c.module, c.name, c.indicator]))}

## Labelling guide LG-1.0 links

${table(['LG ID', 'Main signal', 'Covers'], catalogue.labelling_guide.map((lg) => [lg.id, lg.name, lg.mapped_ids.join(', ')]))}
`
}

export function writeCatalogueFiles(catalogue, outDir) {
  mkdirSync(outDir, { recursive: true })
  const jsonPath = join(outDir, 'feature_catalogue.json')
  const mdPath = join(outDir, 'feature_catalogue.md')
  // keep only the file name so the saved catalogue does not contain a local path
  const portable = { ...catalogue, source: { ...catalogue.source, file: catalogue.source.file.split(/[\\/]/).pop() } }
  writeFileSync(jsonPath, `${JSON.stringify(portable, null, 2)}\n`)
  writeFileSync(mdPath, catalogueMarkdown(portable))
  return { jsonPath, mdPath }
}

export function readCatalogueFile(path) {
  const buffer = readFileSync(path)
  const catalogue = JSON.parse(buffer.toString('utf8'))
  if (!Array.isArray(catalogue.features) || !catalogue.features.length) throw new Error(`${path} has no features`)
  return { ...catalogue, file: { path, sha256: sha256(buffer) } }
}
