export function createFastRead({ engine, providerPolicy, liveEventRing, now = Date.now } = {}) {
  function readSummary() {
    const snap = engine.snapshot()
    const tasksOpen = snap.tasks.filter((task) => !task.completedAt).length
    const tasksCompleted = snap.tasks.filter((task) => Boolean(task.completedAt)).length
    const jobsRunning = snap.jobs.filter((job) => job.status === 'running').length
    const jobsQueued = snap.jobs.filter((job) => job.status === 'queued').length
    const jobsFailed = snap.jobs.filter((job) => job.status === 'failed').length
    const jobsCompleted = snap.jobs.filter((job) => job.status === 'completed').length
    const approvalsWaiting = snap.approvals.length

    return {
      zeroToken: true,
      counts: {
        tasksOpen,
        tasksCompleted,
        tasksTotal: snap.tasks.length,
        approvalsWaiting,
        jobsRunning,
        jobsQueued,
        jobsFailed,
        jobsCompleted,
      },
      providers: providerPolicy ? providerPolicy.snapshot() : null,
      lastEventId: liveEventRing ? liveEventRing.lastId : 0,
      generatedAt: now(),
    }
  }

  function tryFastRead(query) {
    const text = String(query ?? '').trim()
    if (!text) return { matched: false, zeroToken: false }
    const lower = text.toLowerCase()
    const summary = readSummary()
    const { counts } = summary

    if (/^(status|summary|overview|hub status|state|what'?s running|how many tasks|task count)\??$/i.test(lower)
      || /\b(how many|count of)\s+(open\s+)?tasks\b/i.test(lower)) {
      const answer = `${counts.tasksOpen} open tasks (${counts.tasksCompleted} done), ${counts.approvalsWaiting} waiting approvals, ${counts.jobsRunning} running, ${counts.jobsQueued} queued, ${counts.jobsFailed} failed.`
      return { matched: true, zeroToken: true, intent: 'status', answer, data: summary }
    }

    if (/\b(waiting|approvals?|pending approvals?|blockers?)\b/i.test(lower) && text.length <= 80) {
      const approvals = engine.snapshot().approvals
      const answer = approvals.length
        ? `${approvals.length} waiting: ` + approvals.map((item) => item.title).join('; ')
        : 'No approvals are waiting.'
      return { matched: true, zeroToken: true, intent: 'waiting', answer, data: { counts, approvals } }
    }

    if (/\b(failed|errors?|broken)\s*(jobs?)?\b/i.test(lower) && text.length <= 80) {
      const failed = engine.snapshot().jobs.filter((job) => job.status === 'failed')
      const answer = failed.length
        ? `${failed.length} failed: ` + failed.map((job) => `${job.title} (${job.failureHint?.label || job.error || 'failed'})`).join('; ')
        : 'No failed jobs.'
      return { matched: true, zeroToken: true, intent: 'failed', answer, data: { counts, failed } }
    }

    if (/\b(providers?|quota|reset|policy)\b/i.test(lower) && text.length <= 80 && providerPolicy) {
      const policy = providerPolicy.snapshot()
      const parts = policy.providers.map((p) => `${p.label}: ${p.state} (${p.quotaRemaining}%)`)
      const resetNote = policy.soonestReset ? ` Soonest reset: ${policy.soonestReset.label}.` : ''
      return {
        matched: true,
        zeroToken: true,
        intent: 'providers',
        answer: parts.join(', ') + '.' + resetNote,
        data: policy,
      }
    }

    if (/\b(events?|live events?|stream)\b/i.test(lower) && text.length <= 80 && liveEventRing) {
      const recent = liveEventRing.recent(10)
      return {
        matched: true,
        zeroToken: true,
        intent: 'events',
        answer: recent.length ? `${recent.length} recent live events (latest #${liveEventRing.lastId}).` : 'No live events recorded yet.',
        data: { lastEventId: liveEventRing.lastId, events: recent },
      }
    }

    return { matched: false, zeroToken: false }
  }

  return { readSummary, tryFastRead }
}
