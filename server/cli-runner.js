import { spawn, spawnSync } from 'node:child_process'

export const agents = ['claude', 'codex', 'gemini', 'agy']
export function detectAgents(env = process.env) {
  return agents.filter(name => {
    const result = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { env, stdio: 'ignore' })
    return result.status === 0
  })
}
export function runCli(prompt, { env = process.env, signal, timeout = 120000 } = {}) {
  const name = (env.CLI_AGENT || detectAgents(env)[0] || '').trim().toLowerCase()
  if (!agents.includes(name)) return Promise.reject(new Error('Choose an installed CLI_AGENT: ' + agents.join(', ')))
  const args = name === 'codex' ? ['exec', '--skip-git-repo-check', '-'] : ['-p', prompt]
  return new Promise((resolve, reject) => {
    let out = '', settled = false
    const child = spawn(name, args, { cwd: env.WORKSPACE_DIR || process.cwd(), env, shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(value) }
    const abort = () => { child.kill(); finish(new Error('CLI request cancelled')) }
    const timer = setTimeout(() => { child.kill(); finish(new Error('CLI request timed out')) }, timeout)
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    child.on('error', () => finish(new Error('Could not start CLI agent')))
    child.stdout.on('data', chunk => { out += chunk; if (out.length > 1000000) { child.kill(); finish(new Error('CLI output too large')) } })
    child.stderr.resume()
    child.on('close', code => code === 0 && out.trim() ? finish(null, out.trim().slice(0, 60000)) : finish(new Error('CLI agent failed or returned no output')))
    child.stdin.on('error', () => {})
    child.stdin.end(name === 'codex' ? prompt : undefined)
  })
}
