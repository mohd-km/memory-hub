export const providerStates = ['active', 'reserve', 'off']

function normalizeState(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (!providerStates.includes(normalized)) {
    throw Object.assign(new Error('Provider state must be Active, Reserve, or Off.'), { status: 400 })
  }
  return normalized
}

export function createProviderPolicy({
  providers = [],
  now = Date.now,
  onChange,
} = {}) {
  const entries = new Map()
  let nextPriority = 1

  function upsert(item) {
    const id = String(item?.id ?? '').trim().toLowerCase()
    if (!id || id.length > 60) {
      throw Object.assign(new Error('Provider ID must be 1 to 60 characters.'), { status: 400 })
    }
    if (entries.get(id)?.ownerLocked) throw Object.assign(new Error('This account is read-only.'), { status: 403 })
    const state = item.state !== undefined ? normalizeState(item.state) : 'active'
    const quotaRemaining = item.quotaRemaining === undefined
      ? 100
      : Math.max(0, Math.min(100, Math.round(Number(item.quotaRemaining))))
    const priority = Number.isFinite(Number(item.priority)) ? Number(item.priority) : nextPriority++
    const record = {
      id,
      ownerLocked: Boolean(item.owner_locked || item.ownerLocked || item.subscription_policy === "owner_locked"),
      label: String(item.label || id).trim().slice(0, 80),
      state,
      priority,
      quotaRemaining: Number.isFinite(quotaRemaining) ? quotaRemaining : 100,
      cooldownUntil: Number.isFinite(Number(item.cooldownUntil)) ? Number(item.cooldownUntil) : 0,
      resetAt: Number.isFinite(Number(item.resetAt)) ? Number(item.resetAt) : null,
      lastError: item.lastError ? String(item.lastError).slice(0, 240) : null,
      updatedAt: now(),
    }
    entries.set(id, record)
    return structuredClone(record)
  }

  for (const item of providers) upsert(item)

  function get(id) {
    const key = String(id ?? '').trim().toLowerCase()
    const item = entries.get(key)
    if (!item) throw Object.assign(new Error('Provider not found.'), { status: 404 })
    return item
  }

  function effectiveResetAt(item, currentTime) {
    const candidates = []
    if (item.cooldownUntil && item.cooldownUntil > currentTime) candidates.push(item.cooldownUntil)
    if (item.resetAt && item.resetAt > currentTime) candidates.push(item.resetAt)
    if (!candidates.length) return null
    return Math.min(...candidates)
  }

  function soonestReset(currentTime = now()) {
    let best = null
    for (const item of entries.values()) {
      if (item.state === 'off') continue
      const resetAt = effectiveResetAt(item, currentTime)
      if (!resetAt) continue
      if (!best || resetAt < best.resetAt) {
        best = {
          id: item.id,
          label: item.label,
          state: item.state,
          resetAt,
          waitMs: Math.max(0, resetAt - currentTime),
        }
      }
    }
    return best
  }

  function list() {
    return [...entries.values()]
      .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
      .map((item) => structuredClone(item))
  }

  function snapshot() {
    const time = now()
    const all = list()
    return {
      providers: all,
      activeCount: all.filter((item) => item.state === 'active').length,
      reserveCount: all.filter((item) => item.state === 'reserve').length,
      offCount: all.filter((item) => item.state === 'off').length,
      soonestReset: soonestReset(time),
      updatedAt: time,
    }
  }

  function setState(id, nextState, extra = {}) {
    const item = get(id)
    if (item.ownerLocked) throw Object.assign(new Error("This account is read-only."), { status: 403 })
    const state = normalizeState(nextState)
    item.state = state
    if (extra.quotaRemaining !== undefined) {
      const q = Math.round(Number(extra.quotaRemaining))
      if (!Number.isFinite(q) || q < 0 || q > 100) {
        throw Object.assign(new Error('Quota must be a whole number from 0 to 100.'), { status: 400 })
      }
      item.quotaRemaining = q
    }
    if (extra.resetAt !== undefined) {
      item.resetAt = extra.resetAt === null ? null : Number(extra.resetAt)
    }
    if (state === 'off') item.cooldownUntil = 0
    item.updatedAt = now()
    onChange?.('provider.policy_changed', {
      id: item.id,
      state: item.state,
      quotaRemaining: item.quotaRemaining,
      soonestReset: soonestReset(item.updatedAt),
    })
    return structuredClone(item)
  }

  function recordCooldown(id, { until, resetAt, error, quotaRemaining } = {}) {
    const item = get(id)
    const time = now()
    if (Number.isFinite(Number(until))) item.cooldownUntil = Math.max(item.cooldownUntil || 0, Number(until))
    if (resetAt !== undefined) item.resetAt = resetAt === null ? null : Number(resetAt)
    if (error !== undefined) item.lastError = error ? String(error).slice(0, 240) : null
    if (quotaRemaining !== undefined) {
      item.quotaRemaining = Math.max(0, Math.min(100, Math.round(Number(quotaRemaining))))
    }
    item.updatedAt = time
    onChange?.('provider.cooldown', {
      id: item.id,
      cooldownUntil: item.cooldownUntil,
      resetAt: item.resetAt,
      soonestReset: soonestReset(time),
    })
    return structuredClone(item)
  }

  function recordSuccess(id, { quotaRemaining } = {}) {
    const item = get(id)
    const time = now()
    item.cooldownUntil = 0
    item.lastError = null
    if (quotaRemaining !== undefined) {
      item.quotaRemaining = Math.max(0, Math.min(100, Math.round(Number(quotaRemaining))))
    }
    item.updatedAt = time
    return structuredClone(item)
  }

  function select({ exclude = [] } = {}) {
    const time = now()
    const skip = new Set(exclude.map((entry) => String(entry).toLowerCase()))
    const ordered = list().filter((item) => item.state !== 'off' && !skip.has(item.id))
    const eligible = (tier) => ordered.filter((item) =>
      !item.ownerLocked && item.state === tier && item.quotaRemaining > 0 && (item.cooldownUntil || 0) <= time,
    )
    const activeChoice = eligible('active')[0]
    if (activeChoice) {
      return { selected: activeChoice, tier: 'active', exhausted: false, soonestReset: soonestReset(time) }
    }
    const reserveChoice = eligible('reserve')[0]
    if (reserveChoice) {
      return { selected: reserveChoice, tier: 'reserve', exhausted: false, soonestReset: soonestReset(time) }
    }
    return { selected: null, tier: null, exhausted: true, soonestReset: soonestReset(time) }
  }

  return {
    upsert,
    list,
    snapshot,
    setState,
    recordCooldown,
    recordSuccess,
    select,
    soonestReset,
  }
}

export function defaultDemoProviders(now = Date.now()) {
  const hour = 60 * 60 * 1000
  return [
    { id: 'claude', label: 'Claude CLI', state: 'active', priority: 1, quotaRemaining: 78, resetAt: now + 3 * hour },
    { id: 'codex', label: 'Codex CLI', state: 'active', priority: 2, quotaRemaining: 92, resetAt: now + 5 * hour },
    { id: 'gemini', label: 'Gemini API', state: 'reserve', priority: 3, quotaRemaining: 64, resetAt: now + 2 * hour },
    { id: 'ollama', label: 'Local Ollama', state: 'off', priority: 4, quotaRemaining: 100, resetAt: null },
  ]
}
