import * as XLSX from 'xlsx/xlsx.mjs'
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const FEATURE_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2022/featurepropertybag'

// Excel's in-cell checkbox is a boolean cell with a feature-property-bag style.
// Older Excel versions still show the underlying FALSE/TRUE values.
function addExcelCheckboxes(bytes, firstDataRow, lastDataRow) {
  const archive = XLSX.CFB.read(new Uint8Array(bytes), { type: 'buffer' })
  const get = (path) => {
    const entry = XLSX.CFB.find(archive, `/${path}`)
    if (!entry) throw new Error(`The Excel file is missing ${path}.`)
    return decoder.decode(entry.content)
  }
  const set = (path, content) => {
    const data = encoder.encode(content)
    const entry = XLSX.CFB.find(archive, `/${path}`)
    if (entry) { entry.content = data; entry.size = data.length }
    else XLSX.CFB.utils.cfb_add(archive, path, data)
  }
  const replaceOnce = (text, pattern, replacement) => {
    if (!pattern.test(text)) throw new Error('Could not prepare the Excel checkbox formatting.')
    return text.replace(pattern, replacement)
  }
  let styles = get('xl/styles.xml')
  styles = replaceOnce(styles, /<fonts count="1">[\s\S]*?<\/fonts>/, '<fonts count="3"><font><sz val="10"/><name val="Helvetica Neue"/></font><font><b/><sz val="14"/><name val="Helvetica Neue"/></font><font><b/><sz val="10"/><name val="Helvetica Neue"/></font></fonts>')
  styles = replaceOnce(styles, /<fills count="2">[\s\S]*?<\/fills>/, '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9F0F2"/><bgColor indexed="64"/></patternFill></fill></fills>')
  const base = 'numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"'
  const checkboxStyle = `<xf ${base} applyAlignment="1"><alignment horizontal="center" vertical="center"/><extLst><ext xmlns:xfpb="${FEATURE_NS}" uri="{C7286773-470A-42A8-94C5-96B5CB345126}"><xfpb:xfComplement i="0"/></ext></extLst></xf>`
  const cellStyles = `<cellXfs count="5"><xf ${base} applyAlignment="1"><alignment vertical="center"/></xf>${checkboxStyle}<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf ${base} applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs>`
  styles = replaceOnce(styles, /<cellXfs count="1">[\s\S]*?<\/cellXfs>/, cellStyles)
  set('xl/styles.xml', styles)

  let sheet = get('xl/worksheets/sheet1.xml')
  sheet = replaceOnce(sheet, /<sheetView workbookViewId="0"\/>/, '<sheetView workbookViewId="0" showGridLines="0"><pane ySplit="10" topLeftCell="A11" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView>')
  let checkboxes = 0
  sheet = sheet.replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g, (whole, column, rawRow, attrs) => {
    const row = Number(rawRow)
    let style = null
    if (column === 'B' && row === 2) style = 2
    else if (row === 10 && ['B', 'C', 'D', 'E', 'F'].includes(column)) style = 3
    else if (row >= firstDataRow && row <= lastDataRow && column === 'E') { style = 1; checkboxes += 1 }
    else if (row >= firstDataRow && row <= lastDataRow && ['B', 'C', 'D', 'F'].includes(column)) style = 4
    if (style === null) return whole
    if (/\ss=/.test(attrs)) throw new Error('Unexpected Excel cell formatting.')
    return `<c r="${column}${row}" s="${style}"${attrs}>`
  })
  if (checkboxes !== lastDataRow - firstDataRow + 1) throw new Error('Could not add every Excel checkbox.')
  set('xl/worksheets/sheet1.xml', sheet)

  const bag = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><FeaturePropertyBags xmlns="${FEATURE_NS}"><bag type="Checkbox"/><bag type="XFControls"><bagId k="CellControl">0</bagId></bag><bag type="XFComplement"><bagId k="XFControls">1</bagId></bag><bag type="XFComplements" extRef="XFComplementsMapperExtRef"><a k="MappedFeaturePropertyBags"><bagId>2</bagId></a></bag></FeaturePropertyBags>`
  set('xl/featurePropertyBag/featurePropertyBag.xml', bag)
  const rels = get('xl/_rels/workbook.xml.rels')
  set('xl/_rels/workbook.xml.rels', replaceOnce(rels, /<\/Relationships>/, '<Relationship Id="rIdCheckboxFeature" Type="http://schemas.microsoft.com/office/2022/11/relationships/FeaturePropertyBag" Target="featurePropertyBag/featurePropertyBag.xml"/></Relationships>'))
  const types = get('[Content_Types].xml')
  set('[Content_Types].xml', replaceOnce(types, /<\/Types>/, '<Override PartName="/xl/featurePropertyBag/featurePropertyBag.xml" ContentType="application/vnd.ms-excel.featurepropertybag+xml"/></Types>'))
  return XLSX.CFB.write(archive, { type: 'array', fileType: 'zip' })
}

export function createScoreSheetExcel(sheet) {
  const rows = [
    [],
    [null, 'Communication checklist'],
    [null, `${sheet.signalCount} selected signal${sheet.signalCount === 1 ? '' : 's'} | ${sheet.reviewStatus}${sheet.runId ? ` | Run ${sheet.runId}` : ''}`],
    [],
    [null, 'Assessor:', null, 'Recording / person assessed:', null, 'Date:'],
    [],
    [null, 'Tick when observed. An empty box alone does not mean absent; use comments for absence, uncertainty or no opportunity.'],
    [null, 'Excel 365 / 2024: click a checkbox. Older Excel: change FALSE to TRUE when observed.'],
    [],
    [null, 'Category', 'Signal ID', 'Signal', 'Observed', 'Comments / evidence'],
  ]
  for (const category of sheet.categories) {
    for (const signal of category.signals) rows.push([null, category.name, signal.id, signal.text, false, ''])
  }
  if (rows.length === 10) throw new Error('Select at least one signal to export a checklist.')
  const worksheet = XLSX.utils.aoa_to_sheet(rows)
  worksheet['!cols'] = [{ wch: 2 }, { wch: 24 }, { wch: 12 }, { wch: 60 }, { wch: 14 }, { wch: 48 }]
  const lines = (value, width) => String(value || '').split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].reduce((n, char) => n + (char.codePointAt(0) > 0x2e7f ? 2 : 1), 0) / width)), 0)
  worksheet['!rows'] = rows.map((row, index) => index === 1 ? { hpt: 24 } : index === 9 ? { hpt: 25 } : index >= 10 ? { hpt: Math.max(28, Math.max(lines(row[1], 22), lines(row[2], 10), lines(row[3], 55)) * 15) } : { hpt: 18 })
  worksheet['!autofilter'] = { ref: `B10:F${rows.length}` }
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Signal checklist')
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true, cellStyles: true })
  return addExcelCheckboxes(bytes, 11, rows.length)
}
