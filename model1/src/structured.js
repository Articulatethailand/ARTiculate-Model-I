// Validate schemas locally because SOCLAAS is prompted for JSON rather than enforcing a schema.
function schemaProblems(value, schema, path = '$') {
  if (schema.enum && !schema.enum.includes(value)) return [`${path} must be one of the allowed values`]
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${path} must be an object`]
    return [
      ...(schema.required || []).filter((key) => !(key in value)).map((key) => `${path}.${key} is required`),
      ...Object.entries(schema.properties || {}).flatMap(([key, child]) => key in value ? schemaProblems(value[key], child, `${path}.${key}`) : []),
    ]
  }
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((item, i) => schemaProblems(item, schema.items || {}, `${path}[${i}]`)) : [`${path} must be an array`]
  if (schema.type === 'string') return typeof value === 'string' ? (schema.maxLength && value.length > schema.maxLength ? [`${path} is too long`] : []) : [`${path} must be a string`]
  if (schema.type === 'boolean' && typeof value !== 'boolean') return [`${path} must be a boolean`]
  if ((schema.type === 'number' || schema.type === 'integer') && (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value)))) return [`${path} must be a ${schema.type}`]
  if (typeof value === 'number' && ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum))) return [`${path} is outside the allowed range`]
  return []
}

// asks the model for json that matches a schema, checks it, and retries with the problems if it is wrong.
// every attempt (prompt, raw reply, timing) is passed to onAttempt so the run log can keep it
export async function chatJson(client, { model, system, user, schema, check, options, think, retries = 2, onAttempt, signal }) {
  let messages = [{ role: 'system', content: system }, { role: 'user', content: user }]
  let problems = []
  let lastValue = null

  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    const started = Date.now()
    const response = await client.chat({ model, messages, format: schema, options, think, signal })
    const raw = response?.message?.content ?? ''
    let value = null
    try {
      value = JSON.parse(raw)
      problems = client.provider === 'SOCLAAS' ? schemaProblems(value, schema) : []
      if (!problems.length) {
        lastValue = value
        if (check) problems = check(value)
      }
    } catch {
      problems = ['the reply was not valid JSON']
    }

    onAttempt?.({
      attempt,
      raw,
      problems,
      duration_ms: Date.now() - started,
      prompt_tokens: response?.prompt_eval_count ?? null,
      output_tokens: response?.eval_count ?? null,
      // ollama reports durations in nanoseconds
      load_ms: response?.load_duration ? Math.round(response.load_duration / 1e6) : null,
      prompt_ms: response?.prompt_eval_duration ? Math.round(response.prompt_eval_duration / 1e6) : null,
      output_ms: response?.eval_duration ? Math.round(response.eval_duration / 1e6) : null,
    })
    if (!problems.length) return { value, raw, attempts: attempt }

    // show the model its own answer and what was wrong with it
    messages = [
      ...messages,
      { role: 'assistant', content: raw },
      { role: 'user', content: `Your answer has these problems:\n- ${problems.join('\n- ')}\nReturn the corrected JSON only.` },
    ]
  }

  const error = new Error(`Model reply still invalid after ${retries + 1} attempts: ${problems.join('; ')}`)
  error.problems = problems
  // the last parsable reply, so the caller can repair small mistakes instead of losing everything
  error.lastValue = lastValue
  throw error
}
