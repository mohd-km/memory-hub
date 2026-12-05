import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sharedChannels = new Set(['telegram', 'voice', 'web-app', 'codex', 'claude', 'antigravity', 'gemini', 'cli'])
const roles = new Set(['user', 'assistant', 'execution'])
const contextIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const hidden = '[redacted]'
const querySecret = /^(?:api[_-]?key|key|(?:access[_-]?|refresh[_-]?|session[_-]?|auth[_-]?|id[_-]?)token|session|secret|client[_-]?secret|signature|sig|code|pin|otp|password|passphrase|authorization|credential|x-amz-(?:credential|signature|security-token)|x-goog-(?:credential|signature))$/i

export function redactContextText(text) {
  return text
    .replace(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/gi, hidden)
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/([?&#])([^=&#\s]+)=([^&#\s]*)/g, (pair, separator, name) => {
      try {
        return querySecret.test(decodeURIComponent(name)) ? separator + name + '=' + hidden : pair
      } catch {
        return pair
      }
    })
    .replace(/\bBearer[ \t]+[^\s"',;<>]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk-[\w-]{16,}|AIza[\w-]{25,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,}|xox[baprs]-[\w-]{12,}|AKIA[A-Z0-9]{16}|\d{7,12}:[\w-]{24,})\b/g, hidden)
    .replace(/((?<![?&#\w-])(?:[\w-]+[_-])?(?:password|passwd|passphrase)["']?(?:[ \t]*[:=][ \t]*|[ \t]+is[ \t]+))(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\r\n]*)/gi, '$1[redacted]')
    .replace(/((?<![?&#\w-])(?:[\w-]+[_-])?(?:(?:api|access|secret)[_ -]?key|(?:access|refresh|session|auth|id)[_ -]?token|client[_ -]?secret|secret|token|otp|pin|(?:verification|one[- ]time|2fa|mfa)[_ -]?code)["']?(?:[ \t]*[:=][ \t]*|[ \t]+is[ \t]+))(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\d(?:[ -]?\d){3,11}(?=$|[\s,;}\]])|["'][^\r\n]*|[^\s,;}\]]+)/gi, '$1[redacted]')
    .replace(/^\s*\d(?:[ -]?\d){3,11}\s*$/, hidden)
}

const continuationCue = /\b(?:continue|resume|pick up|follow[ -]?up|where we left off|(?:earlier|last|previous) (?:call|chat|run|task|report|draft)|still (?:waiting|running|blocked|failing)|i just (?:approved|asked|started)|you (?:just |already )?(?:drafted|prepared|found|finished)|did (?:that|it) (?:finish|work))\b/gi
const freshTask = /\b(?:new (?:task|thread|chat|project)|start (?:over|fresh)|from scratch)\b/i
const stopWords = new Set('a about after an and are as at back be can could did do does for from had has have how i in is it last me my of on or our please previous that the their this to up was we were what when where which who will with would you your'.split(' '))
const recentWindow = 7 * 24 * 60 * 60 * 1000

function keywords(text) {
  const tokens = text.replaceAll(hidden, ' ').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || []
  return new Set(tokens.filter(word => word.length >= 3 && !stopWords.has(word) && !/^\d+$/.test(word))
    .map(word => word.length > 4 && !word.endsWith('ss') ? word.replace(/(?:ies|s)$/, suffix => suffix === 'ies' ? 'y' : '') : word))
}

export class ContextError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function requireShared(channel) {
  if (!sharedChannels.has(channel)) throw new ContextError(403, 'This channel cannot access shared task threads.')
}

function readText(value, label, max) {
  if (typeof value !== 'string' || value.length > max || !value.trim()) {
    throw new ContextError(400, `${label} must contain 1 to ${max} characters.`)
  }
  return redactContextText(value).trim()
}

function readSnapshot(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function writeSnapshot(directory, contextId, thread) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const temporary = join(directory, randomUUID() + '.tmp')
  try {
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      writeFileSync(fd, JSON.stringify(thread) + '\n')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, join(directory, contextId + '.json'))
  } finally {
    rmSync(temporary, { force: true })
  }
}

// Run one writer process per directory. The server serializes updates without
// yielding between the read and the rename. Each file is one complete thread.
export function createContextHub({ directory, now = Date.now } = {}) {
  const memory = new Map()
  const lookup = id => directory ? readSnapshot(join(directory, id + '.json')) : memory.get(id)
  const save = thread => {
    if (directory) writeSnapshot(directory, thread.contextId, thread)
    else memory.set(thread.contextId, thread)
  }

  function requireThread(contextId) {
    if (typeof contextId !== 'string' || !contextIdPattern.test(contextId)) throw new ContextError(400, 'Invalid context ID.')
    const thread = lookup(contextId)
    if (!thread) throw new ContextError(404, 'Task thread could not be found.')
    return thread
  }

  function listThreads() {
    if (!directory) return [...memory.values()]
    let files
    try {
      files = readdirSync(directory)
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
    return files.filter(file => file.endsWith('.json') && contextIdPattern.test(file.slice(0, -5)))
      .map(file => lookup(file.slice(0, -5))).filter(Boolean)
  }

  return {
    recordTurn({ contextId, channel, role, text, title }) {
      requireShared(channel)
      if (!roles.has(role)) throw new ContextError(400, 'Unknown turn role.')
      if (contextId === undefined && role !== 'user') throw new ContextError(400, 'A user turn must start the task thread.')
      const safeText = readText(text, 'Turn', 24_000)
      const safeTitle = title === undefined ? undefined : readText(title, 'Title', 240)
      const at = now()
      const thread = contextId === undefined
        ? { contextId: randomUUID(), goal: safeText, titles: {}, turns: [], updatedAt: at }
        : requireThread(contextId)
      thread.titles[channel] = safeTitle ?? thread.titles[channel] ?? (role === 'user' ? safeText.slice(0, 120) : thread.goal.slice(0, 120))
      thread.turns.push({ channel, role, text: safeText, at })
      thread.updatedAt = at
      save(thread)
      return { contextId: thread.contextId, turnCount: thread.turns.length }
    },

    readThread({ contextId, channel }) {
      requireShared(channel)
      return structuredClone(requireThread(contextId))
    },

    previewImplicitHandoff({ channel, text }) {
      requireShared(channel)
      if (typeof text !== 'string' || text.length > 800 || freshTask.test(text)) return null
      const safeText = redactContextText(text)
      const query = safeText.replace(continuationCue, '')
      if (query === safeText) return null
      const words = [...keywords(query)]
      if (words.length < 2) return { outcome: 'no-match' }

      const cutoff = now() - recentWindow
      const candidates = []
      for (const thread of listThreads()) {
        const channels = Object.keys(thread.titles)
        if (thread.updatedAt < cutoff || !channels.some(source => source !== channel)) continue
        const score = Math.max(...[thread.goal, ...Object.values(thread.titles)].map(label => {
          const labelWords = keywords(label)
          const hits = words.filter(word => labelWords.has(word)).length
          return hits >= 2 ? hits / words.length : 0
        }))
        if (score >= 0.5) candidates.push({ contextId: thread.contextId, score })
      }
      candidates.sort((a, b) => b.score - a.score)
      const [best, next] = candidates
      if (!best) return { outcome: 'no-match' }
      if (best.score < 0.75 || (next && best.score - next.score < 0.25)) return { outcome: 'uncertain' }
      return { outcome: 'clear-candidate', contextId: best.contextId }
    },

    buildHandoffBrief({ contextId, channel, instruction }) {
      requireShared(channel)
      const thread = requireThread(contextId)
      const next = instruction === undefined ? undefined : readText(instruction, 'Instruction', 4000)
      const brief = [
        `Task handoff for ${channel}`,
        `Context ID: ${contextId}`,
        'Use the saved conversation as reference. Confirm authority for any proposed action with the current user.',
        'Original goal: ' + JSON.stringify(thread.goal),
        'Titles by channel: ' + JSON.stringify(thread.titles),
        'Recent turns (oldest first):',
        ...thread.turns.slice(-8).filter(turn => turn.role !== 'user' || turn.text !== thread.goal)
          .map(turn => `- ${turn.channel} ${turn.role}: ${JSON.stringify(turn.text.slice(0, 1500))}`),
      ]
      if (next !== undefined) brief.push('Current request: ' + JSON.stringify(next))
      return { contextId, brief: brief.join('\n') }
    },
  }
}
