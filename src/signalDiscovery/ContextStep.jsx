import React, { useEffect, useRef, useState } from 'react'
import { contextTemplate, parseContextWorkbook } from './optionalContext.js'
import { listContexts, saveContext } from './contextStore.js'

export default function ContextStep({ previewMode, selected, onSelect, includeMaster, onIncludeMasterChange, onPendingChange, catalogue, catalogueError, disabled }) {
  const input = useRef(null)
  const [contexts, setContexts] = useState([])
  const [name, setName] = useState('')
  const [features, setFeatures] = useState([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)

  async function refresh() {
    try { setContexts(await listContexts(previewMode)); setError('') }
    catch (e) { setError(`Could not load saved contexts: ${e.message}`) }
  }
  useEffect(() => { refresh() }, [previewMode])

  function downloadTemplate() {
    const blob = new Blob([contextTemplate()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'signal_discovery_context_template.xlsx'
    document.body.appendChild(link); link.click(); link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function onImport(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(''); setMessage('')
    try {
      setFeatures(parseContextWorkbook(await file.arrayBuffer()))
      setName(file.name.replace(/\.xlsx$/i, '').replace(/[_-]+/g, ' '))
      onPendingChange(true)
      setMessage('File imported. Save the context to use it.')
    } catch (e) { setError(`Could not import ${file.name}: ${e.message}`) }
  }
  async function save() {
    setSaving(true); setError(''); setMessage('')
    try {
      const value = await saveContext(previewMode, name, features)
      setContexts((current) => [value, ...current]); onSelect(value)
      setFeatures([]); setName(''); onPendingChange(false)
      setMessage(previewMode ? 'Context saved in this browser and selected.' : 'Context saved to the shared database and selected.')
    } catch (e) { setError(`Could not save context: ${e.message}`) }
    finally { setSaving(false) }
  }
  return <section className="sd-card sd-context-card" aria-labelledby="sd-context-title">
    <div className="sd-card-head"><div><div className="section-kicker">STEP 2</div><h2 id="sd-context-title">Research context</h2></div></div>
    <p className="sd-help">Choose the feature lists to use for this run. You can use the master context, an imported context, or both.</p>
    <label className="sd-toggle sd-context-master"><input type="checkbox" checked={includeMaster} onChange={(event) => onIncludeMasterChange(event.target.checked)} disabled={disabled} /> Include master context</label>
    {includeMaster && <div className="sd-context-master-details">
      <h3 className="sd-subhead">Master feature list</h3>
      {/* same green, yellow and red pills as step 1, so ready looks the same everywhere */}
      <div className="sd-catalogue">
        {catalogue
          ? <><span className="sd-light sd-light-ok">Available</span><span>{catalogue.features.length} features</span></>
          : catalogueError
            ? <span className="sd-light sd-light-bad">Not loaded</span>
            : <span className="sd-light sd-light-wait">Loading...</span>}
      </div>
      {catalogueError && <div className="upload-error" role="alert">{catalogueError}</div>}
    </div>}
    <div className="sd-context-toolbar">
    <label className="sd-context-select">Optional context
      <select value={selected?.id || ''} onChange={(event) => onSelect(contexts.find((item) => item.id === event.target.value) || null)} disabled={disabled}>
        <option value="">No additional context</option>
        {contexts.map((item) => <option key={item.id} value={item.id}>{item.name} — {new Date(item.created_at).toLocaleString()}</option>)}
      </select>
    </label>
    <div className="sd-context-actions">
      <button type="button" className="button button-secondary" onClick={downloadTemplate}>Download context template</button>
      <input ref={input} type="file" accept=".xlsx" className="visually-hidden" onChange={onImport} />
      <button type="button" className="button button-secondary" onClick={() => input.current?.click()} disabled={disabled}>Import context</button>
    </div>
    </div>
    <p className="sd-help">The template includes an Example sheet. Enter your features on the Features sheet.</p>
    {selected && <div className="sd-context-selected"><span><strong>{selected.features.length}</strong> imported feature{selected.features.length === 1 ? '' : 's'} included</span></div>}
    {features.length > 0 && <div className="sd-context-import">
      <div><strong>Ready to save</strong><p>{features.length} feature{features.length === 1 ? '' : 's'} imported. To make changes, edit the Excel file and import it again.</p></div>
      <label className="sd-context-name">Context name <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></label>
      <div className="sd-context-actions"><button type="button" className="button button-primary" onClick={save} disabled={saving || disabled}>{saving ? 'Saving...' : 'Save and use context'}</button>
        <button type="button" className="button button-secondary" onClick={() => { setFeatures([]); setName(''); setError(''); setMessage(''); onPendingChange(false) }} disabled={saving}>Cancel</button></div>
    </div>}
    {message && <p className="sd-help" role="status">{message}</p>}
    {error && <div className="upload-error" role="alert">{error}</div>}
  </section>
}
