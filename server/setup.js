import { createInterface } from 'node:readline/promises'
import { writeFileSync, existsSync } from 'node:fs'
import { detectAgents } from './cli-runner.js'
const rl = createInterface({ input: process.stdin, output: process.stdout })
const ask = async (label, fallback = '') => (await rl.question(`${label}${fallback ? ` [${fallback}]` : ''}: `)).trim() || fallback
const quote = value => JSON.stringify(value)
try {
  if (existsSync('.env') && (await ask('.env exists. Type overwrite to replace it')) !== 'overwrite') throw new Error('Existing .env left unchanged')
  const found = detectAgents(); console.log('Installed agents: ' + (found.join(', ') || 'none detected'))
  const workspace = await ask('Workspace directory', process.cwd())
  const selected = await ask('CLI agent (claude, codex, gemini, agy, or none for API)', found[0] || 'none')
  if (!['claude', 'codex', 'gemini', 'agy', 'none'].includes(selected)) throw new Error('Choose a listed CLI agent or none')
  const agent = selected === 'none' ? '' : selected
  const key = await ask('Optional API key')
  const base = await ask('Optional API base URL')
  const model = await ask('API model (required for API fallback)')
  const order = await ask('Provider order (comma separated, blank for single provider)')
  const nodes = await ask('Optional node configuration file')
  const values = { WORKSPACE_DIR: workspace, LLM_PROVIDER: agent ? 'cli' : 'openai-compatible', CLI_AGENT: agent, LLM_API_KEY: key, LLM_BASE_URL: base, LLM_MODEL: model, PROVIDER_ORDER: order, NODES_CONFIG: nodes }
  writeFileSync('.env', Object.entries(values).map(([k,v]) => `${k}=${quote(v)}`).join('\n') + '\n', { mode: 0o600 })
  console.log('Saved .env. Keep it private. Add provider-specific keys and models to .env when using an order. Copy nodes.example.json for remote workers and set token environment variables on both machines.')
} catch (e) { console.error(e.message); process.exitCode = 1 } finally { rl.close() }
