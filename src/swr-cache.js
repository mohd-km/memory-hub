// Stale-while-revalidate cache. Fresh hits return at once, stale hits return at once and
// refresh in the background, and concurrent misses share one fetch.

export function createSwrCache({ fetcher, freshMs = 30_000, staleMs = 300_000, maxEntries = 200, now = () => Date.now(), onError = () => {} } = {}) {
  if (typeof fetcher !== 'function') throw new TypeError('createSwrCache needs a fetcher function.')
  const entries = new Map()
  const inflight = new Map()

  function load(key) {
    if (inflight.has(key)) return inflight.get(key)
    const promise = Promise.resolve()
      .then(() => fetcher(key))
      .then((value) => {
        entries.delete(key)
        entries.set(key, { value, at: now() })
        while (entries.size > maxEntries) entries.delete(entries.keys().next().value)
        return value
      })
      .finally(() => inflight.delete(key))
    inflight.set(key, promise)
    return promise
  }

  return {
    async get(key) {
      const entry = entries.get(key)
      if (entry) {
        const age = now() - entry.at
        if (age <= freshMs) return { value: entry.value, state: 'fresh' }
        if (age <= freshMs + staleMs) {
          load(key).catch(onError)
          return { value: entry.value, state: 'stale' }
        }
      }
      return { value: await load(key), state: 'miss' }
    },
    invalidate(key) { key === undefined ? entries.clear() : entries.delete(key) },
    get size() { return entries.size },
  }
}
