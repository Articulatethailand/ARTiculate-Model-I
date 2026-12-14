#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadCatalogue } from './src/nodeFiles.js'
import { readCatalogueFile, writeCatalogueFiles } from './src/catalogueFiles.js'
import { loadAnnotations } from './src/annotations.js'
import { createOllamaClient } from './src/ollama.js'
import { readTagFile, runPipeline } from './src/pipeline.js'
import { evaluateRun, formatEvaluation, goldByNote } from './src/evaluate.js'
import { DEFAULT_DATA_STATUS, MODELS } from './src/defaults.js'

const DEFAULT_CATALOGUE_DIR = 'model1/catalogue'
const DEFAULT_CATALOGUE = `${DEFAULT_CATALOGUE_DIR}/feature_catalogue.json`
// the models come from src/defaults.js so the command line and the app always match
const DEFAULT_MODEL = process.env.MODEL1_MODEL || MODELS.tagging
const DEFAULT_SYNTHESIS_MODEL = process.env.MODEL1_SYNTHESIS_MODEL || MODELS.catalogue
const DEFAULT_CHECK_MODEL = process.env.MODEL1_CHECK_MODEL || MODELS.check

const HELP = `Model 1: find communication features in facilitator annotations (local Ollama)

Commands:
  extract   --workbook <file.xlsx> [--industries insurance] [--out-dir ${DEFAULT_CATALOGUE_DIR}]
            Reads the research workbook and writes feature_catalogue.json and feature_catalogue.md.

  run       --annotations <export.xlsx|notes.json> [--model ${DEFAULT_MODEL}] [--catalogue ${DEFAULT_CATALOGUE}]
            [--synthesis-model ${DEFAULT_SYNTHESIS_MODEL}] [--check-model ${DEFAULT_CHECK_MODEL}] [--no-double-check] [--include-drafts] [--event-window 20] [--num-ctx <tokens>]
            [--think] [--limit <n>] [--data-status "<text>"] [--out-dir model1/output] [--run-dir <dir>]
            [--gold <fake_annotations.json>]
            Tags every note, double-checks it with a second model, counts the features and writes
            signal_catalogue.json for Model 2 plus review.json listing the notes a person should check.
            Use --run-dir with an earlier run folder to resume it.

  evaluate  --run <run folder> --gold model1/sample-data/fake_annotations.json
            Compares a run's tags with the expected answers for the fake annotations.

Environment: OLLAMA_HOST (default 127.0.0.1:11434), MODEL1_MODEL (tagging model), MODEL1_SYNTHESIS_MODEL (catalogue model).
`

function list(value) {
  return String(value).split(',').map((part) => part.trim()).filter(Boolean)
}

async function extract(args) {
  const { values } = parseArgs({
    args,
    options: {
      workbook: { type: 'string' },
      industries: { type: 'string', default: 'insurance' },
      'out-dir': { type: 'string', default: DEFAULT_CATALOGUE_DIR },
    },
  })
  if (!values.workbook) throw new Error('extract needs --workbook <file.xlsx>')
  const catalogue = loadCatalogue(values.workbook, { industries: list(values.industries) })
  const { jsonPath, mdPath } = writeCatalogueFiles(catalogue, values['out-dir'])
  const general = catalogue.features.filter((feature) => feature.industry === 'General').length
  console.log(`Extracted ${catalogue.features.length} features (${general} general, ${catalogue.features.length - general} industry), ${catalogue.competencies.length} competencies, ${catalogue.labelling_guide.length} LG-1.0 links`)
  console.log(`Wrote ${jsonPath}\nWrote ${mdPath}`)
}

function printEvaluation(runPath, results, goldPath) {
  const report = evaluateRun(results, goldByNote(JSON.parse(readFileSync(goldPath, 'utf8'))))
  writeFileSync(join(runPath, 'evaluation.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log(`\nEvaluation against ${goldPath} (synthetic answers, a sanity check only):\n${formatEvaluation(report)}`)
  console.log(`Details in ${join(runPath, 'evaluation.json')}`)
}

function readTags(runPath) {
  const results = readTagFile(join(runPath, 'tags.jsonl'))
  if (!results.length) throw new Error(`No tags.jsonl found in ${runPath}`)
  return results
}

async function run(args) {
  const { values } = parseArgs({
    args,
    options: {
      annotations: { type: 'string' },
      catalogue: { type: 'string', default: DEFAULT_CATALOGUE },
      model: { type: 'string', default: DEFAULT_MODEL },
      'synthesis-model': { type: 'string', default: DEFAULT_SYNTHESIS_MODEL },
      'check-model': { type: 'string', default: DEFAULT_CHECK_MODEL },
      'no-double-check': { type: 'boolean', default: false },
      'include-drafts': { type: 'boolean', default: false },
      'event-window': { type: 'string', default: '20' },
      'num-ctx': { type: 'string' },
      think: { type: 'boolean', default: false },
      limit: { type: 'string' },
      'data-status': { type: 'string', default: DEFAULT_DATA_STATUS },
      'out-dir': { type: 'string', default: 'model1/output' },
      'run-dir': { type: 'string' },
      gold: { type: 'string' },
    },
  })
  if (!values.annotations) throw new Error('run needs --annotations <export.xlsx|notes.json>')

  const catalogue = readCatalogueFile(values.catalogue)
  const annotations = loadAnnotations(values.annotations, { includeDrafts: values['include-drafts'] })
  console.log(`Loaded ${catalogue.features.length} features and ${annotations.notes.length} note(s) (skipped ${annotations.skipped.drafts} draft, ${annotations.skipped.empty} empty)`)

  const result = await runPipeline(createOllamaClient(), {
    catalogue,
    annotations,
    model: values.model,
    synthesisModel: values['synthesis-model'],
    checkModel: values['no-double-check'] ? undefined : values['check-model'],
    outDir: values['out-dir'],
    runDir: values['run-dir'],
    dataStatus: values['data-status'],
    eventWindowSeconds: Number(values['event-window']),
    think: values.think,
    numCtx: values['num-ctx'] ? Number(values['num-ctx']) : undefined,
    limit: values.limit ? Number(values.limit) : undefined,
  })

  const signals = result.catalogue.categories.reduce((sum, category) => sum + category.signals.length, 0)
  const perNote = result.timing.per_note === null ? 'all notes were already tagged' : `${result.timing.per_note.toFixed(1)}s per note`
  console.log(`\nDone in ${(result.timing.tagging + result.timing.synthesis).toFixed(0)}s (${perNote}).`)
  console.log(`${result.counted.totals.features_noticed} features noticed, ${result.catalogue.categories.length} categories, ${signals} signals.`)
  if (result.counted.totals.unverified_tags) console.log(`${result.counted.totals.unverified_tags} tag(s) left out because their evidence was not found in the note (see feature_counts.json).`)
  const review = result.catalogue.review_summary
  console.log(`${review.notes_flagged} of ${review.notes_total} note(s) flagged for review (see review.json).`)
  result.warnings.forEach((warning) => console.log(`Warning: ${warning}`))
  console.log(`Model 2 handoff: ${result.outputPath}`)
  if (values.gold) printEvaluation(result.runPath, readTags(result.runPath), values.gold)
}

async function evaluate(args) {
  const { values } = parseArgs({ args, options: { run: { type: 'string' }, gold: { type: 'string' } } })
  if (!values.run || !values.gold) throw new Error('evaluate needs --run <run folder> and --gold <fake_annotations.json>')
  printEvaluation(values.run, readTags(values.run), values.gold)
}

const COMMANDS = { extract, run, evaluate }

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === 'help' || command === '--help' || !COMMANDS[command]) {
    console.log(HELP)
    process.exitCode = command && !['help', '--help'].includes(command) ? 1 : 0
    return
  }
  await COMMANDS[command](args)
}

main().catch((error) => {
  console.error(`Error: ${error.message}`)
  process.exitCode = 1
})
