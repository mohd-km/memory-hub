export function createLiveEventRing({ capacity = 200, heartbeatMs = 15_000, now = Date.now } = {}) {
  const max = Math.max(1, Math.min(2000, Math.floor(Number(capacity) || 200)))
  const buffer = []
  const listeners = new Set()
  let seq = 0

  function push(type, payload = {}) {
    const event = {
      id: ++seq,
      type: String(type || 'update'),
      payload: structuredClone(payload),
      at: now(),
    }
    buffer.push(event)
    if (buffer.length > max) buffer.shift()
    for (const listener of listeners) {
      try {
        listener(structuredClone(event))
      } catch {
        // Keep other subscribers healthy if one stream errors.
      }
    }
    return structuredClone(event)
  }

  function since(lastId = 0) {
    const numeric = Number(lastId)
    if (!Number.isFinite(numeric) || numeric <= 0) return structuredClone(buffer)
    return structuredClone(buffer.filter((entry) => entry.id > numeric))
  }

  function recent(limit = 50) {
    const count = Math.max(1, Math.min(max, Math.floor(Number(limit) || 50)))
    return structuredClone(buffer.slice(-count))
  }

  function subscribe(listener) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function formatSse(event) {
    return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
  }

  function handleSse(req, res, { headers = {}, sinceId } = {}) {
    const headerId = Number(req.headers['last-event-id'])
    const queryId = Number(sinceId)
    const resumeFrom = Number.isFinite(queryId) && queryId > 0
      ? queryId
      : (Number.isFinite(headerId) && headerId > 0 ? headerId : 0)

    res.writeHead(200, {
      ...headers,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })
    res.write(`: connected lastId=${seq}\n\n`)

    const replay = resumeFrom > 0 ? since(resumeFrom) : []
    for (const event of replay) {
      res.write(formatSse(event))
    }

    const unsubscribe = subscribe((event) => {
      if (res.writableEnded || res.destroyed) return
      res.write(formatSse(event))
    })

    const heartbeat = heartbeatMs > 0
      ? setInterval(() => {
        if (res.writableEnded || res.destroyed) return
        res.write(`: heartbeat ${now()}\n\n`)
      }, heartbeatMs)
      : null
    heartbeat?.unref?.()

    const cleanup = () => {
      unsubscribe()
      if (heartbeat) clearInterval(heartbeat)
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
    return cleanup
  }

  return {
    get capacity() { return max },
    get size() { return buffer.length },
    get lastId() { return seq },
    get subscribers() { return listeners.size },
    push,
    since,
    recent,
    subscribe,
    formatSse,
    handleSse,
  }
}
