import { selectSignals } from '../../model1/src/selection.js'

// Keep the score sheet and Model 2 handoff based on the exact same selection.
export function scoreSheetData(catalogue, selectedIds) {
  const selected = selectSignals(catalogue, selectedIds)
  if (!selected.selection.selected_signals) throw new Error('Select at least one signal to export a score sheet.')
  return {
    categories: selected.categories.map((category) => ({
      id: category.category_id,
      name: category.category,
      signals: category.signals.map((signal) => ({ id: signal.signal_id, text: signal.signal })),
    })),
    signalCount: selected.selection.selected_signals,
    runId: catalogue.provenance?.run_id || '',
    reviewStatus: catalogue.review_status === 'approved' ? 'Approved' : catalogue.review_status === 'pending_facilitator_review' ? 'Pending review' : 'Review status not recorded',
  }
}

// Render user data only with textContent: signal wording can come from uploaded files.
export function openScoreSheetPrint(sheet, browser = window) {
  const view = browser.open('', '_blank')
  if (!view) throw new Error('The print window was blocked. Allow pop-ups for this site and try again.')
  const doc = view.document
  doc.open()
  doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ARTiculate signal checklist</title><style>
    @page { size: A4; margin: 16mm 14mm; }
    * { box-sizing: border-box; } body { margin: 0; font: 11pt/1.4 Arial, sans-serif; color: #172e38; }
    header { border-bottom: 2px solid #214e59; margin-bottom: 14px; padding-bottom: 10px; }
    h1 { font-size: 21pt; margin: 2px 0 4px; } .kicker { color: #426779; font-size: 9pt; font-weight: bold; letter-spacing: .1em; }
    .sub { font-size: 9pt; color: #536970; } .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 20px; margin: 18px 0; }
    .field { border-bottom: 1px solid #849ca2; min-height: 26px; font-size: 10pt; } .instructions { margin: 10px 0 16px; font-size: 9.5pt; color: #40575e; }
    section { margin: 16px 0; } h2 { font-size: 12pt; margin: 0 0 6px; break-after: avoid; } table { width: 100%; table-layout: fixed; border-collapse: collapse; }
    th, td { border: 1px solid #bac9cc; text-align: left; vertical-align: top; padding: 7px; overflow-wrap: anywhere; } th { background: #eef3f3; font-size: 9pt; }
    tr { break-inside: avoid; page-break-inside: avoid; } thead { display: table-header-group; } td { height: 46px; } .signal { width: 53%; } .observed { width: 14%; } .comments { width: 33%; }
    .check-cell { text-align: center; vertical-align: middle; } .check-cell input { width: 16px; height: 16px; margin: 0; accent-color: #172e38; }
    .id { display: block; font-size: 8pt; color: #526d76; margin-bottom: 3px; } .print-help { padding: 12px; background: #edf4f4; font-size: 10pt; }
    @media print { .print-help { display: none; } }
  </style></head><body><p class="print-help">Choose “Save as PDF” in the print dialog, or print this score sheet. Use your browser’s print command to open the dialog again.</p><main id="sheet"></main></body></html>`)
  doc.close()
  const root = doc.getElementById('sheet')
  const add = (parent, tag, text, className) => {
    const element = doc.createElement(tag)
    if (text !== undefined) element.textContent = text
    if (className) element.className = className
    parent.appendChild(element)
    return element
  }
  const header = add(root, 'header')
  add(header, 'div', 'ARTICULATE  /  SIGNAL DISCOVERY', 'kicker')
  add(header, 'h1', 'Communication checklist')
  add(header, 'div', `${sheet.signalCount} selected signal${sheet.signalCount === 1 ? '' : 's'} · ${sheet.reviewStatus}${sheet.runId ? ` · Run ${sheet.runId}` : ''}`, 'sub')
  const fields = add(root, 'div', undefined, 'fields')
  for (const label of ['Assessor:', 'Recording / person assessed:', 'Date:']) add(fields, 'div', label, 'field')
  add(root, 'p', 'Tick a signal when it is observed. An empty box alone does not show whether it was absent or not assessed; use comments to explain.', 'instructions')
  for (const category of sheet.categories) {
    const section = add(root, 'section')
    add(section, 'h2', category.name)
    const table = add(section, 'table')
    const row = add(add(table, 'thead'), 'tr')
    for (const [label, name] of [['Signal', 'signal'], ['Observed', 'observed'], ['Comments / evidence', 'comments']]) add(row, 'th', label, name)
    const body = add(table, 'tbody')
    for (const signal of category.signals) {
      const tr = add(body, 'tr')
      const cell = add(tr, 'td')
      add(cell, 'span', signal.id, 'id')
      add(cell, 'span', signal.text)
      const check = add(add(tr, 'td', undefined, 'check-cell'), 'input')
      check.type = 'checkbox'
      check.setAttribute('aria-label', `Observed: ${signal.id}`)
      add(tr, 'td', '')
    }
  }
  view.focus()
  browser.setTimeout(() => { if (!view.closed) view.print() }, 250)
  return view
}
