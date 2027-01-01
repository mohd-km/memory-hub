// Idle wake-refresh. When a tab or installed app comes back after being hidden, offline or
// idle for longer than idleMs, refresh once so the screen never shows stale state.

export function createWakeRefresh({ refresh, idleMs = 60_000, target = globalThis.document, win = globalThis.window, now = () => Date.now() } = {}) {
  if (typeof refresh !== 'function') throw new TypeError('createWakeRefresh needs a refresh function.')
  let lastSeen = now()
  let running = false

  async function wake(reason) {
    const idleFor = now() - lastSeen
    lastSeen = now()
    if (idleFor < idleMs || running) return false
    running = true
    try { await refresh({ reason, idleFor }) } finally { running = false }
    return true
  }
  const onVisibility = () => {
    if (target?.hidden) lastSeen = now()
    else wake('visible')
  }
  const onFocus = () => wake('focus')
  const onOnline = () => wake('online')
  const onActivity = () => { if (!target?.hidden) lastSeen = now() }

  target?.addEventListener?.('visibilitychange', onVisibility)
  win?.addEventListener?.('focus', onFocus)
  win?.addEventListener?.('online', onOnline)
  win?.addEventListener?.('pointerdown', onActivity)

  return {
    wake,
    touch: onActivity,
    stop() {
      target?.removeEventListener?.('visibilitychange', onVisibility)
      win?.removeEventListener?.('focus', onFocus)
      win?.removeEventListener?.('online', onOnline)
      win?.removeEventListener?.('pointerdown', onActivity)
    },
  }
}
