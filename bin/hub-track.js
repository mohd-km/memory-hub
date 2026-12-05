#!/usr/bin/env node
import { fileURLToPath } from 'node:url'

try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))) } catch (error) { if (error.code !== 'ENOENT') throw error }
const [command, ...args] = process.argv.slice(2)
const [first, second, third, fourth, fifth] = args
let pathname, data, output

switch (command) {
  case 'start':
    if (args.length !== 1 || !first.trim()) break
    pathname = '/api/track'
    data = { title: first }
    output = body => body.id
    break
  case 'progress':
  case 'done':
    if (command === 'progress' ? args.length !== 2 || !second.trim() : args.length !== 1) break
    pathname = '/api/track/' + encodeURIComponent(first)
    data = command === 'progress' ? { note: second } : { done: true }
    output = body => `${body.id} ${body.status}`
    break
  case 'context-turn':
    if (args.length < 3 || args.length > 5) break
    pathname = '/api/context/turns'
    data = { channel: first, role: second, text: third, contextId: fourth === '-' ? undefined : fourth, title: fifth }
    output = body => body.contextId
    break
  case 'context-preview':
    if (args.length !== 2) break
    pathname = '/api/context/preview'
    data = { channel: first, text: second }
    break
  case 'context-handoff':
    if (args.length < 2 || args.length > 3) break
    pathname = '/api/context/handoff'
    data = { channel: first, contextId: second, instruction: third }
    output = body => body.brief
    break
}

if (!pathname) {
  console.error(`Usage: hub-track start "title" | progress <id> "note" | done <id>
       hub-track context-turn <channel> <user|assistant|execution> "text" [context-id|-] ["title"]
       hub-track context-preview <channel> "follow-up"
       hub-track context-handoff <channel> <context-id> ["current request"]`)
  process.exit(1)
}

const url = new URL(process.env.HUB_URL || `http://127.0.0.1:${process.env.PORT || 4173}`)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('HUB_URL must point to a local hub over HTTP')
url.pathname = pathname
url.search = ''
url.hash = ''
const headers = { 'content-type': 'application/json' }
if (pathname.startsWith('/api/context/') && process.env.HUB_CONTEXT_TOKEN) {
  headers.authorization = 'Bearer ' + process.env.HUB_CONTEXT_TOKEN
}

try {
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(data), signal: AbortSignal.timeout(5000), redirect: 'error' })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Hub request failed')
  console.log(output ? output(body) : JSON.stringify(body))
} catch (error) {
  console.error(`Tracking failed: ${error.message}. Make sure the local hub is running.`)
  process.exitCode = 1
}
