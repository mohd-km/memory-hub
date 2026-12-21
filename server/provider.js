import { runCli } from './cli-runner.js'

const defaults = {
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  ollama: 'http://127.0.0.1:11434',
}

export function selectLane(prompt) {
  return prompt.length > 240 || /\b(analyse|analyze|architecture|compare|debug|design|evaluate|investigate|strategy|trade[- ]?offs)\b/i.test(prompt)
    ? 'think'
    : 'fast'
}

export function createSingleProvider(env = process.env, request = globalThis.fetch) {
  const cli = env.LLM_PROVIDER?.trim().toLowerCase() === 'cli' || Boolean(env.CLI_AGENT?.trim())
  const name = env.LLM_PROVIDER?.trim().toLowerCase() === 'cli' ? (env.LLM_FALLBACK_PROVIDER || 'openai-compatible') : (env.LLM_PROVIDER?.trim().toLowerCase() || 'openai-compatible')
  const origin = env.LLM_BASE_URL?.trim() || defaults[name]
  const key = env.LLM_API_KEY?.trim()
  const defaultModel = env.LLM_MODEL?.trim()

  return async ({ lane, messages }) => {
    if (cli) {
      try { return await runCli(messages.map(m => `${m.role}: ${m.content}`).join('\n\n'), { env }) }
      catch (error) { if (!key) throw error }
    }
    if (!Object.hasOwn(defaults, name)) throw new Error('Set LLM_PROVIDER to a supported provider.')
    if (!defaultModel) throw new Error('Set LLM_MODEL in .env to run AI jobs.')
    const model = lane === 'think' ? env.LLM_THINK_MODEL?.trim() || defaultModel : defaultModel
    let base
    try {
      base = new URL(origin)
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error()
    } catch {
      throw new Error('Set LLM_BASE_URL to an HTTP or HTTPS API base URL.')
    }
    const root = base.href.replace(/\/+$/, '')
    const system = lane === 'think'
      ? 'Give a considered answer. State important assumptions and finish with concrete steps. Use Markdown when it helps.'
      : 'Answer directly and concisely. Use Markdown when it helps.'
    const headers = { 'content-type': 'application/json' }
    let endpoint
    let body
    let extract
    if (name === 'anthropic') {
      endpoint = '/messages'
      if (key) headers['x-api-key'] = key
      headers['anthropic-version'] = '2023-06-01'
      body = { model, system, messages, max_tokens: lane === 'think' ? 4096 : 1024 }
      extract = (json) => json.content?.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
    } else if (name === 'gemini') {
      endpoint = '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':generateContent'
      if (key) headers['x-goog-api-key'] = key
      body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }],
        })),
      }
      extract = (json) => json.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text || '').join('\n')
    } else {
      const chat = [{ role: 'system', content: system }, ...messages]
      if (key) headers.authorization = 'Bearer ' + key
      if (name === 'ollama') {
        endpoint = '/api/chat'
        body = { model, messages: chat, stream: false }
        extract = (json) => json.message?.content
      } else {
        endpoint = '/chat/completions'
        body = { model, messages: chat }
        extract = (json) => json.choices?.[0]?.message?.content
      }
    }
    let response
    try {
      response = await request(root + endpoint, {
        method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(90_000),
      })
    } catch {
      throw new Error('Could not reach the model provider. Check the endpoint and try again.')
    }
    if (!response.ok) { const error = new Error(`The model provider returned HTTP ${response.status}.`); error.status = response.status; const retry = response.headers.get('retry-after'); if (retry) error.retryAfterMs = Number.isFinite(Number(retry)) ? Math.max(0, Number(retry) * 1000) : Math.max(0, Date.parse(retry) - Date.now()); throw error }
    let answer
    try {
      answer = extract(await response.json())
    } catch {
      throw new Error('The model provider returned an unreadable response.')
    }
    if (typeof answer !== 'string' || !answer.trim()) throw new Error('The model provider returned an empty answer.')
    return answer.trim().slice(0, 60_000)
  }
}

// An explicit order enables independent provider configurations and cooldowns.
// When a 3-state providerPolicy is supplied, Active providers run first, Reserve providers
// serve as fallback, Off providers are skipped, and soonest-reset metadata is tracked.
export function createProvider(env = process.env, request = globalThis.fetch, { run = runCli, now = Date.now, policy } = {}) {
  if (!policy && !env.PROVIDER_ORDER?.trim()) return createSingleProvider(env, request)
  const order = env.PROVIDER_ORDER
    ? env.PROVIDER_ORDER.split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
    : policy.list().map(item => item.id)
  const cooldowns = new Map()

  async function invokeProvider(id, job) {
    if (['claude', 'codex'].includes(id) || (id === 'gemini' && !env.GEMINI_API_KEY)) {
      return await run(job.messages.map(m => `${m.role}: ${m.content}`).join('\n\n'), { env: { ...env, CLI_AGENT: id } })
    }
    const name = ({ openai: 'openai-compatible', anthropic: 'anthropic', gemini: 'gemini', ollama: 'ollama' })[id]
    if (!name) throw new Error('Unsupported provider')
    const prefix = id.toUpperCase()
    const config = { ...env, CLI_AGENT: '', LLM_PROVIDER: name, LLM_API_KEY: env[prefix + '_API_KEY'] || '', LLM_MODEL: env[prefix + '_MODEL'] || '', LLM_THINK_MODEL: env[prefix + '_THINK_MODEL'] || '', LLM_BASE_URL: env[prefix + '_BASE_URL'] || '' }
    return await createSingleProvider(config, request)(job)
  }

  return async job => {
    const failures = []
    if (policy) {
      const tried = []
      while (true) {
        const pick = policy.select({ exclude: tried })
        if (!pick.selected) {
          const reset = pick.soonestReset
          const resetNote = reset ? ` Soonest reset: ${reset.label} in ${Math.max(1, Math.round(reset.waitMs / 1000))}s.` : ''
          throw new Error((failures.length ? 'All providers failed: ' + failures.join('; ') : 'No active or reserve providers available.') + resetNote)
        }
        const id = pick.selected.id
        tried.push(id)
        try {
          const answer = await invokeProvider(id, job)
          policy.recordSuccess(id)
          return answer
        } catch (error) {
          const waitMs = Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : error.status === 429 ? 60000 : 10000
          const until = now() + waitMs
          policy.recordCooldown(id, { until, resetAt: error.status === 429 ? until : undefined, error: error.message })
          failures.push(id + ': ' + error.message)
        }
      }
    }

    for (const id of order) {
      if ((cooldowns.get(id) || 0) > now()) { failures.push(id + ': cooling down'); continue }
      try {
        return await invokeProvider(id, job)
      } catch (error) {
        cooldowns.set(id, now() + (Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : error.status === 429 ? 60000 : 10000))
        failures.push(id + ': ' + error.message)
      }
    }
    throw new Error('All providers failed: ' + failures.join('; '))
  }
}
