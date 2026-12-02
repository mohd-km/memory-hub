#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))) } catch (e) { if (e.code !== 'ENOENT') throw e }
const [command, ...args] = process.argv.slice(2)
const valid = command === 'start' ? args.length === 1 && args[0].trim() : command === 'progress' ? args.length === 2 && args[1].trim() : command === 'done' ? args.length === 1 : false
if (!valid) { console.error('Usage: hub-track start "title" | progress <id> "note" | done <id>'); process.exit(1) }
const url = new URL(process.env.HUB_URL || `http://127.0.0.1:${process.env.PORT || 4173}`)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('HUB_URL must point to a local hub over HTTP')
url.pathname = command === 'start' ? '/api/track' : '/api/track/' + encodeURIComponent(args[0]); url.search = ''; url.hash = ''
try {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command === 'start' ? { title: args[0] } : command === 'progress' ? { note: args[1] } : { done: true }), signal: AbortSignal.timeout(5000) })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Hub request failed')
  console.log(command === 'start' ? body.id : `${body.id} ${body.status}`)
} catch (error) { console.error(`Tracking failed: ${error.message}. Make sure the local hub is running.`); process.exitCode = 1 }
