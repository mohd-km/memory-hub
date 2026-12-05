import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createContextHub, redactContextText } from '../src/context-hub.js'

function storage(t) {
  const parent = mkdtempSync(join(tmpdir(), 'task-hub-test-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  return join(parent, 'context')
}

function start(hub, channel = 'telegram', title = 'Studio move checklist') {
  return hub.recordTurn({ channel, role: 'user', text: 'Write the ' + title, title }).contextId
}

test('thread keeps one goal and titles from multiple channels across restarts', t => {
  const directory = storage(t)
  const hub = createContextHub({ directory, now: () => 100 })
  const contextId = start(hub)
  const restarted = createContextHub({ directory, now: () => 200 })
  restarted.recordTurn({ contextId, channel: 'voice', role: 'user', title: 'Packing priorities', text: 'Start with the cables.' })
  hub.recordTurn({ contextId, channel: 'web-app', role: 'assistant', title: 'Draft checklist', text: 'Added a packing section.' })
  restarted.recordTurn({ contextId, channel: 'voice', role: 'execution', text: 'Assigned boxes.' })
  const thread = createContextHub({ directory }).readThread({ contextId, channel: 'codex' })
  assert.equal(thread.goal, 'Write the Studio move checklist')
  assert.deepEqual(thread.titles, { telegram: 'Studio move checklist', voice: 'Packing priorities', 'web-app': 'Draft checklist' })
  assert.deepEqual(thread.turns.map(turn => turn.channel), ['telegram', 'voice', 'web-app', 'voice'])
  assert.deepEqual(thread.turns.map(turn => turn.at), [100, 200, 100, 200])
  assert.deepEqual(readdirSync(directory), [contextId + '.json'])
  if (process.platform !== 'win32') {
    assert.equal(statSync(directory).mode & 0o777, 0o700)
    assert.equal(statSync(join(directory, contextId + '.json')).mode & 0o777, 0o600)
  }
})

test('handoff to each coding harness includes the goal, titles, progress and current request', () => {
  const hub = createContextHub()
  const contextId = start(hub)
  hub.recordTurn({ contextId, channel: 'voice', role: 'user', text: 'Keep tools accessible.' })
  hub.recordTurn({ contextId, channel: 'web-app', role: 'assistant', text: 'Drafted the packing list.' })
  hub.recordTurn({ contextId, channel: 'codex', role: 'execution', text: 'Assigned boxes.' })
  for (const channel of ['codex', 'claude', 'antigravity']) {
    const { brief } = hub.buildHandoffBrief({ contextId, channel, instruction: 'Review ownership.' })
    assert.match(brief, new RegExp('Task handoff for ' + channel))
    assert.match(brief, new RegExp(contextId))
    assert.match(brief, /Original goal: "Write the Studio move checklist"/)
    assert.match(brief, /Titles by channel:/)
    assert.match(brief, /voice user: "Keep tools accessible\."\n- web-app assistant: "Drafted the packing list\."\n- codex execution: "Assigned boxes\."/)
    assert.match(brief, /Current request: "Review ownership\."/)
  }
})

test('handoff bounds recent history and preserves the original goal', () => {
  const hub = createContextHub()
  const contextId = start(hub)
  for (let turn = 1; turn <= 10; turn++) {
    hub.recordTurn({ contextId, channel: 'voice', role: 'assistant', text: `Update #${turn}; ` + 'x'.repeat(1700) })
  }
  const { brief } = hub.buildHandoffBrief({ contextId, channel: 'claude' })
  assert.match(brief, /Original goal: "Write the Studio move checklist"/)
  assert.doesNotMatch(brief, /Update #[12];/)
  assert.match(brief, /Update #3;/)
  assert.match(brief, /Update #10;/)
  assert.doesNotMatch(brief, /x{1501}/)
})

test('redacts private keys, provider keys, bearer tokens, OTPs, passwords and query secrets before writing', t => {
  const directory = storage(t)
  const hub = createContextHub({ directory })
  const syntheticKey = 'sk-' + 'sample'.repeat(5)
  const contextId = hub.recordTurn({
    channel: 'telegram', role: 'user', title: 'API_KEY=title-value',
    text: [
      'Review the sample.',
      '-----BEGIN PRIVATE KEY-----\nkey-body\n-----END PRIVATE KEY-----',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nssh-body\n-----END OPENSSH PRIVATE KEY-----',
      syntheticKey, 'Authorization: Bearer short-token',
      'OTP is 713-242', 'password = reading room phrase',
      '{"client_secret":"quoted secret"}', 'Authorization: bearer abc+/=',
      'https://reader:basic-pass@127.0.0.1/?view=all&access_token=url-token&%73ignature=url-sign#code=fragment-code',
      'sessionToken = camel-value',
    ].join('\n'),
  }).contextId
  hub.recordTurn({ contextId, channel: 'codex', role: 'assistant', text: '524167' })
  const raw = readFileSync(join(directory, contextId + '.json'), 'utf8')
  const { brief } = hub.buildHandoffBrief({ contextId, channel: 'antigravity', instruction: 'PIN: handoff-secret' })
  for (const value of [
    syntheticKey, 'title-value', 'key-body', 'ssh-body', 'short-token', '713-242',
    'reading room phrase', 'quoted secret', 'abc+/=', 'basic-pass', 'url-token', 'url-sign',
    'fragment-code', 'camel-value', '524167', 'handoff-secret',
  ]) {
    assert(!raw.includes(value), `Disk contains ${value}`)
    assert(!brief.includes(value), `Brief contains ${value}`)
  }
  assert.match(raw, /Review the sample/)
  assert.match(raw, /view=all&access_token=\[redacted\]/)
  assert.match(brief, /Current request: "PIN: \[redacted\]"/)
})

test('redacts unterminated keys and preserves text outside a complete private key', () => {
  assert.equal(redactContextText('before\n-----BEGIN PRIVATE KEY-----\nsecret'), 'before\n[redacted]')
  assert.equal(redactContextText('-----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----\nafter'), '[redacted]\nafter')
  assert.equal(redactContextText('api_key=1234alongvalue'), 'api_key=[redacted]')
})

test('private and unknown channels cannot create, append, preview, read or hand off a shared thread', t => {
  const directory = storage(t)
  const hub = createContextHub({ directory })
  const denied = { status: 403 }
  for (const channel of ['health', 'app-health', 'email', 'public', 'Public', 'voice-public', 'web-app-health', 'toString', undefined]) {
    assert.throws(() => hub.recordTurn({ channel, role: 'user', text: 'Private task' }), denied)
  }
  assert.equal(existsSync(directory), false)
  const contextId = start(hub)
  const file = join(directory, contextId + '.json')
  const before = readFileSync(file, 'utf8')
  for (const channel of ['health', 'app-health', 'email', 'public', 'voice-public', 'web-app-health']) {
    const args = { contextId, channel, role: 'user', text: 'Continue the studio move checklist' }
    for (const method of ['recordTurn', 'previewImplicitHandoff', 'readThread', 'buildHandoffBrief']) {
      assert.throws(() => hub[method](args), denied)
    }
  }
  assert.equal(readFileSync(file, 'utf8'), before)
})

test('rejects invalid IDs, unknown IDs, roles and turns without leaving partial threads', t => {
  const directory = storage(t)
  const hub = createContextHub({ directory })
  const base = { channel: 'telegram', role: 'user', text: 'Keep the goal' }
  assert.throws(() => hub.recordTurn({ ...base, contextId: '../outside' }), { status: 400 })
  assert.throws(() => hub.recordTurn({ ...base, contextId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }), { status: 404 })
  assert.throws(() => hub.recordTurn({ ...base, role: 'unknown' }), { status: 400 })
  assert.throws(() => hub.recordTurn({ ...base, role: 'assistant' }), { status: 400 })
  assert.throws(() => hub.recordTurn({ ...base, text: { nested: 'value' } }), { status: 400 })
  assert.throws(() => hub.recordTurn({ ...base, title: ' ' }), { status: 400 })
  assert.equal(existsSync(directory), false)
})

test('memory reads return detached snapshots', () => {
  const hub = createContextHub()
  const request = { contextId: start(hub), channel: 'web-app' }
  const thread = hub.readThread(request)
  thread.goal = 'changed'
  thread.titles.telegram = 'changed'
  thread.turns.length = 0
  const unchanged = hub.readThread(request)
  assert.equal(unchanged.goal, 'Write the Studio move checklist')
  assert.equal(unchanged.titles.telegram, 'Studio move checklist')
  assert.equal(unchanged.turns.length, 1)
})

test('preview finds a recent cross-channel title and leaves the snapshot alone', t => {
  const directory = storage(t)
  const hub = createContextHub({ directory })
  const contextId = start(hub)
  hub.recordTurn({ contextId, channel: 'voice', role: 'user', title: 'Packing inventory', text: 'Add a cable box.' })
  const file = join(directory, contextId + '.json')
  const before = readFileSync(file, 'utf8')
  const modified = statSync(file).mtimeMs
  assert.deepEqual(hub.previewImplicitHandoff({ channel: 'codex', text: 'Continue the packing inventory from my earlier call' }), {
    contextId, outcome: 'clear-candidate',
  })
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(statSync(file).mtimeMs, modified)
})

test('preview abstains on fresh tasks, weak matches, stale threads and ties', () => {
  const week = 7 * 24 * 60 * 60 * 1000
  let now = 0
  const hub = createContextHub({ now: () => now })
  start(hub, 'telegram', 'Workshop agenda')
  now = week + 1
  const preview = (text, channel = 'codex') => hub.previewImplicitHandoff({ channel, text })
  assert.deepEqual(preview('Continue the workshop agenda'), { outcome: 'no-match' })
  start(hub, 'telegram', 'Studio move checklist')
  start(hub, 'voice', 'Studio renovation checklist')
  assert.equal(preview('Write the studio move checklist'), null)
  assert.equal(preview('Start fresh and continue the studio move checklist'), null)
  assert.deepEqual(preview('Continue'), { outcome: 'no-match' })
  assert.deepEqual(preview('Continue the studio checklist'), { outcome: 'uncertain' })
  assert.deepEqual(preview('Continue the studio move checklist', 'telegram'), { outcome: 'uncertain' })
  assert.deepEqual(preview('Continue the grocery shopping list'), { outcome: 'no-match' })
})

test('preview of an empty directory never creates it', t => {
  const directory = storage(t)
  const hub = createContextHub({ directory })
  assert.deepEqual(hub.previewImplicitHandoff({ channel: 'codex', text: 'Continue the packing inventory' }), { outcome: 'no-match' })
  assert.equal(existsSync(directory), false)
})
