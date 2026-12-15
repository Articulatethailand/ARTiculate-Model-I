import { BorderStyle, Document, HeadingLevel, HeightRule, Packer, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType } from 'docx'

// The Word file is editable; all assessment fields are intentionally blank.
export async function createScoreSheetWord(sheet) {
  const border = { style: BorderStyle.SINGLE, size: 5, color: 'BAC9CC' }
  const borders = { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border }
  const widths = [5300, 1400, 3506]
  const cell = (children, index, shaded = false) => new TableCell({
    width: { size: widths[index], type: WidthType.DXA },
    ...(shaded ? { shading: { fill: 'EEF3F3' } } : {}),
    children,
  })
  const headingCell = (text, index) => cell([new Paragraph({ children: [new TextRun({ text, bold: true, size: 20, color: '172E38' })] })], index, true)
  const children = [
    new Paragraph({ children: [new TextRun({ text: 'ARTICULATE  /  SIGNAL DISCOVERY', bold: true, size: 19, color: '426779' })], spacing: { after: 100 } }),
    new Paragraph({ text: 'Communication score sheet', heading: HeadingLevel.TITLE, spacing: { after: 80 } }),
    new Paragraph({ children: [new TextRun({ text: `${sheet.signalCount} selected signal${sheet.signalCount === 1 ? '' : 's'} · ${sheet.reviewStatus}${sheet.runId ? ` · Run ${sheet.runId}` : ''}`, size: 19, color: '536970' })], spacing: { after: 260 } }),
    new Paragraph({ text: 'Assessor: ___________________________________       Date: ____________________', spacing: { after: 180 } }),
    new Paragraph({ text: 'Recording / person assessed: _______________________________________________', spacing: { after: 180 } }),
    new Paragraph({ text: 'Scoring scale: ______________________________________________________________', spacing: { after: 240 } }),
    new Paragraph({ text: 'Enter a score and supporting comments for each signal. Agree on a scoring scale before use; mark N/A when there is no opportunity to observe a signal.', spacing: { after: 200 } }),
  ]
  for (const category of sheet.categories) {
    children.push(new Paragraph({ text: category.name, heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 200, after: 100 } }))
    const rows = [new TableRow({ tableHeader: true, cantSplit: true, children: [headingCell('Signal', 0), headingCell('Score', 1), headingCell('Comments / evidence', 2)] })]
    for (const signal of category.signals) {
      rows.push(new TableRow({ cantSplit: true, height: { value: 650, rule: HeightRule.ATLEAST }, children: [
        cell([new Paragraph({ children: [new TextRun({ text: signal.id, size: 17, color: '526D76' })], spacing: { after: 60 } }), new Paragraph({ text: signal.text })], 0),
        cell([new Paragraph('')], 1),
        cell([new Paragraph('')], 2),
      ] }))
    }
    children.push(new Table({ rows, width: { size: 10206, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED, borders, margins: { top: 100, bottom: 100, left: 110, right: 110 } }))
  }
  const document = new Document({
    title: 'ARTiculate communication score sheet',
    styles: { default: { document: { run: { font: 'Arial', size: 21, color: '172E38' } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 850, bottom: 850, left: 850, right: 850 } } }, children }],
  })
  return Packer.toBlob(document)
}
