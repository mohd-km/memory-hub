import { readFile } from 'node:fs/promises'

export async function dispatchRemote(job, { file, env = process.env, request = fetch } = {}) {
  if (!file) return { dispatched: false }
  const nodes = JSON.parse(await readFile(file, 'utf8'))
  if (!Array.isArray(nodes)) throw new Error('NODES_CONFIG must contain an array')
  for (const node of nodes) {
    const token = env[node.tokenEnv]
    if (!token) continue
    let url
    try { url = new URL(node.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue } catch { continue }
    const headers = { authorization: 'Bearer ' + token }
    let health
    try {
      const response = await request(new URL('/health', url), { headers, signal: AbortSignal.timeout(5000), redirect: 'error' })
      if (!response.ok) continue
      health = await response.json()
    } catch { continue }
    if (!health.healthy || !Number.isFinite(health.freeBytes) || health.freeBytes < (node.minFreeBytes || 0) || !Number.isInteger(health.running) || !Number.isInteger(health.maxConcurrency) || health.running >= health.maxConcurrency) continue
    // Once dispatched, an uncertain response must not trigger a duplicate job.
    const response = await request(new URL('/run', url), { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(job), signal: AbortSignal.timeout(180000), redirect: 'error' })
    if (!response.ok) throw new Error('Remote worker returned HTTP ' + response.status)
    const data = await response.json()
    if (typeof data.result !== 'string' || !data.result.trim()) throw new Error('Remote worker returned an empty result')
    return { dispatched: true, result: data.result }
  }
  return { dispatched: false }
}

export function withRemote(local, options = {}) {
  return async job => {
    const remote = await dispatchRemote(job, options)
    return remote.dispatched ? remote.result : local(job)
  }
}
