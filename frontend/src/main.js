import { openEngine } from './engine-modal.js'

import { bindComposer, callbackControl, confirmModal, hubButton, ideaButton, setComposerText } from './workspace-ui.js'
import { mountLibrary } from './library.js'
import { createWakeRefresh } from '../../src/wake-refresh.js'
import '@fontsource-variable/inter'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import './style.css'

const get = (id) => document.getElementById(id)
const chat = get('chat')
const states = { open: 'Open', queued: 'Queued', running: 'Running', ready: 'Ready', failed: 'Failed', completed: 'Completed' }
const kinds = { code: 'Code', approve: 'Approve', action: 'Action', choice: 'Choice', input: 'Input' }
const categoryLabels = { general: 'General', build: 'Build', research: 'Research', operations: 'Operations', network: 'Network', personal: 'Personal' }
const groups = [
  ['running', 'No jobs running.'],
  ['queued', 'Nothing in the queue.'],
  ['failed', 'No failed jobs.'],
]
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])

let state = { tasks: [], approvals: [], jobs: [], chatMessages: [] }
const categoryLabel = key => Object.hasOwn(categoryLabels, key) ? categoryLabels[key] : key
let categoryFilter = 'all'
let subTagFilter = ''
let visibleThread
let activeScopeKey
let activeScopeTitle
let taskContext
let quote
let editing
let attachments = []
let pending
let historyOpen = false
let clearing = false
let inFlight = false
let submitting = false
let revision = 0
let chatSignature = ''
const signatures = new Map()

function markdown(value) {
  return DOMPurify.sanitize(marked.parse(value ?? ''), {
    ALLOWED_TAGS: ['p', 'br', 'em', 'strong', 'del', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['start'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
}

function relative(timestamp) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return minutes + 'm ago'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + 'h ago'
  return Math.floor(hours / 24) + 'd ago'
}

function button(label, action, id, css = 'secondary') {
  return '<button type="button" class="button ' + css + '" data-' + action + '="' + escape(id) + '">' + label + '</button>'
}

function tag(status) {
  return '<span class="tag ' + status + '">' + states[status] + '</span>'
}

function metaPills(item) {
  const parts = []
  if (item.category) {
    parts.push('<span class="pill-meta pill-cat">' + escape(categoryLabel(item.category)) + '</span>')
  }
  if (item.subTag) {
    parts.push('<span class="pill-meta pill-subtag">' + escape(item.subTag) + '</span>')
  }
  return parts.join('')
}

function matchesFilter(item) {
  if (categoryFilter !== 'all' && (item.category || 'general') !== categoryFilter) return false
  if (subTagFilter && item.subTag !== subTagFilter) return false
  return true
}

function renderFilters() {
  const bar = get('filter-bar')
  const allItems = [...state.tasks, ...state.approvals, ...state.jobs]
  const present = new Set(allItems.map(item => item.category || 'general'))
  const presentCategories = [...Object.keys(categoryLabels).filter(key => present.delete(key)), ...[...present].sort()]
  if (presentCategories.length <= 1) {
    categoryFilter = 'all'
    subTagFilter = ''
    bar.hidden = true
    return
  }
  if (categoryFilter !== 'all' && !presentCategories.includes(categoryFilter)) {
    categoryFilter = 'all'
    subTagFilter = ''
  }
  const subTags = categoryFilter === 'all' ? [] : [...new Set(
    allItems
      .filter((item) => (item.category || 'general') === categoryFilter && item.subTag)
      .map((item) => item.subTag)
  )]
  if (subTagFilter && !subTags.includes(subTagFilter)) subTagFilter = ''

  const signature = JSON.stringify([presentCategories, categoryFilter, subTags, subTagFilter])
  if (signatures.get('filter-bar') === signature) {
    bar.hidden = false
    return
  }
  const catRow = '<div class="filter-row" role="group" aria-label="Filter by category">'
    + '<button type="button" class="filter-pill' + (categoryFilter === 'all' ? ' active' : '') + '" data-cat-filter="all" aria-pressed="' + (categoryFilter === 'all') + '">All</button>'
    + presentCategories.map((key) =>
      '<button type="button" class="filter-pill' + (categoryFilter === key ? ' active' : '') + '" data-cat-filter="' + escape(key) + '" aria-pressed="' + (categoryFilter === key) + '">' + escape(categoryLabel(key)) + '</button>'
    ).join('')
    + '</div>'
  const subRow = subTags.length
    ? '<div class="filter-row filter-subrow" role="group" aria-label="Filter by sub-tag">'
      + '<button type="button" class="filter-pill' + (!subTagFilter ? ' active' : '') + '" data-subtag-filter="" aria-pressed="' + (!subTagFilter) + '">All ' + escape(categoryLabel(categoryFilter)) + '</button>'
      + subTags.map((sub) =>
        '<button type="button" class="filter-pill' + (subTagFilter === sub ? ' active' : '') + '" data-subtag-filter="' + escape(sub) + '" aria-pressed="' + (subTagFilter === sub) + '">' + escape(sub) + '</button>'
      ).join('')
      + '</div>'
    : ''
  bar.innerHTML = catRow + subRow
  bar.hidden = false
  signatures.set('filter-bar', signature)
}

function taskRow(task) {
  const id = escape(task.id)
  const title = escape(task.title)
  return `<li class="task-row ${task.completedAt ? 'checked' : ''}">
    <label class="task-label">
      <input type="checkbox" data-complete="${id}" ${task.completedAt ? 'checked' : ''}>
      <span>${title}</span>
    </label>
    <div class="task-actions">
      ${metaPills(task)}
      ${tag(task.status)}
      ${task.status === 'open' && !task.completedAt ? button('Send', 'send', task.id, 'primary send-task') : ''}
      ${button('Ask', 'ask', 'task:' + task.id)}
    </div>
  </li>`
}

function approvalControls(item) {
  const id = escape(item.id)
  const inputLabel = (label) => '<label class="sr-only" for="approval-' + id + '">' + label + '</label>'
  const field = ' id="approval-' + id + '" name="value" required'
  const submit = (label) => '<button class="button secondary" type="submit">' + label + '</button>'
  switch (item.type) {
    case 'code':
      return inputLabel('Numeric code') + '<input' + field + ' class="otp-field" type="text" inputmode="numeric" pattern="[0-9]{4,12}" maxlength="12" placeholder="Enter code" autocomplete="one-time-code">' + submit('Send')
    case 'approve':
      return '<button class="button positive" type="submit" name="value" value="approved">Approve</button><button class="button secondary" type="submit" name="value" value="declined">Decline</button>'
    case 'action':
      return '<a class="button secondary" data-target href="' + escape(item.target) + '" rel="noopener noreferrer">Open target ↗</a><button type="submit" class="button secondary" name="value" value="done">Done</button>'
    case 'choice':
      return inputLabel('Choose an option') + '<select' + field + '><option value="" selected disabled>Choose an option</option>' +
        item.options.map((option) => '<option>' + escape(option) + '</option>').join('') + '</select>' + submit('Submit')
    case 'input':
      return inputLabel('Your reply') + '<input' + field + ' type="text" maxlength="3000" placeholder="Write a reply…">' + submit('Send')
  }
}

const blockerLabels = {
  spend: 'Spend',
  irreversible_destruction: 'Irreversible',
  outward_comms: 'Outward',
  auth_gate: 'Auth / OTP',
  high_stakes_choice: 'Decision',
}

function expiryLabel(expiresAt) {
  if (!expiresAt) return ''
  const days = Math.max(0, Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000)))
  return '<span class="pill-meta pill-expiry">Expires in ' + days + 'd</span>'
}

function approvalRow(item) {
  const blockerBadge = item.blocker && blockerLabels[item.blocker]
    ? '<span class="pill-meta pill-blocker">' + escape(blockerLabels[item.blocker]) + '</span>'
    : ''
  return `<li class="approval-row">
    <span class="approval-kind"><span class="kind kind-${item.type}">${kinds[item.type]}</span><button type="button" class="approval-info" popovertarget="info-${escape(item.id)}" aria-label="About ${kinds[item.type]}">i</button>${blockerBadge}${expiryLabel(item.expiresAt)}${metaPills(item)}<span popover id="info-${escape(item.id)}" class="approval-pop"><strong>${kinds[item.type]}</strong><br>${escape(item.detail || ({code:'Enter the requested code.',approve:'Approve or decline this request.',action:'Open the target and mark it done.',choice:'Choose one option.',input:'Write a response.'})[item.type])}</span></span>
    <h3>${escape(item.title)}</h3>
    ${item.detail ? '<p>' + escape(item.detail) + '</p>' : ''}
    <form class="approval-form" data-approval="${escape(item.id)}">${approvalControls(item)}</form>
  </li>`
}

function renderGroupedApprovals(entries) {
  const decisions = entries.filter((item) => item.type === 'code' || item.type === 'approve')
  const actions = entries.filter((item) => item.type !== 'code' && item.type !== 'approve')
  if (decisions.length && actions.length) {
    return '<li class="approval-subhead" role="presentation">Decisions &amp; Codes</li>'
      + decisions.map(approvalRow).join('')
      + '<li class="approval-subhead" role="presentation">Actions &amp; Questions</li>'
      + actions.map(approvalRow).join('')
  }
  return entries.map(approvalRow).join('')
}

const verdictLabels = { done: 'Already done', partial: 'Partly done', safe_to_retry: 'Safe to retry', unclear: 'Unclear' }

// An interrupted job may have done part of its work, so the first step is a check, not a blind retry.
function recoveryActions(job) {
  if (!job.interrupted) return button('Retry', 'retry', job.id)
  if (job.diagnosing) return '<button type="button" class="button secondary" disabled>Diagnosing…</button>'
  const verdict = job.diagnosis?.verdict
  if (!verdict) return button('Diagnose', 'diagnose', job.id, 'primary')
  if (verdict === 'partial') return button('Continue remaining', 'continue', job.id, 'primary') + button('Mark done', 'mark-done', job.id)
  if (verdict === 'done') return button('Mark done', 'mark-done', job.id, 'primary')
  if (verdict === 'safe_to_retry') return button('Retry', 'retry', job.id, 'primary')
  return button('Retry anyway', 'force-retry', job.id) + button('Mark done', 'mark-done', job.id)
}

function diagnosisNote(job) {
  if (!job.diagnosis) return ''
  return '<p class="diagnosis"><strong>' + verdictLabels[job.diagnosis.verdict] + ':</strong> ' + escape(job.diagnosis.summary || 'No details returned.') + '</p>'
}

function failureHintNote(job) {
  if (!job.failureHint) return ''
  return '<p class="diagnosis"><strong>' + escape(job.failureHint.label) + ':</strong> ' + escape(job.failureHint.hint) + '</p>'
}

function jobRow(job) {
  const failed = job.status === 'failed'
  const finished = job.status === 'completed'
  const laneLabel = job.external ? 'External' : job.lane === 'think' ? 'Think' : 'Fast'
  return `<li class="job-row">
    <div class="job-text">
      <h3>${escape(job.title)}</h3>
      <p class="job-meta"><span class="pill-meta pill-lane">${laneLabel}</span>${job.mode === 'send' ? '<span class="pill-meta pill-send">Send</span>' : ''}${metaPills(job)}<span class="job-time">${relative(job.updatedAt)}${job.thread ? ' · Ask' : ''}</span></p>
      ${job.external && job.answer ? '<p>' + escape(job.answer) + '</p>' : ''}
      ${failed && !job.diagnosis ? '<p class="form-error">' + escape(job.error) + '</p>' : ''}
      ${failed && !job.diagnosis ? failureHintNote(job) : ''}
      ${failed ? diagnosisNote(job) : ''}
    </div>
    <div class="job-actions">
      ${failed ? recoveryActions(job) : ''}
      ${finished ? button('Ask', 'ask', job.thread && job.status === 'completed' ? job.id + ':assistant' : 'job:' + job.id) : ''}
      ${failed || finished ? button('Delete', 'delete', job.id, 'danger') : ''}
    </div>
  </li>`
}

function updateList(id, entries, row, formattedTimes = false, renderAll = null) {
  const signature = JSON.stringify(formattedTimes ? entries.map((entry) => [entry, relative(entry.updatedAt)]) : entries)
  if (signatures.get(id) === signature) return
  const list = get(id)
  const drafts = new Map([...list.querySelectorAll('input[name="value"], select[name="value"]')].map((field) => [field.id, field.value]))
  const focused = list.contains(document.activeElement) ? document.activeElement : null
  const focusAttribute = focused && [...focused.attributes].find((attribute) => attribute.name.startsWith('data-'))
  const focusId = focused?.id
  list.innerHTML = renderAll ? renderAll(entries) : entries.map(row).join('')
  for (const [fieldId, value] of drafts) {
    const field = get(fieldId)
    if (field) field.value = value
  }
  if (focusId) get(focusId)?.focus({ preventScroll: true })
  else if (focusAttribute) {
    [...list.querySelectorAll('[' + focusAttribute.name + ']')]
      .find((element) => element.getAttribute(focusAttribute.name) === focusAttribute.value)
      ?.focus({ preventScroll: true })
  }
  signatures.set(id, signature)
}

function render() {
  renderFilters()
  const visibleTasks = state.tasks.filter(matchesFilter)
  const visibleApprovals = state.approvals.filter(matchesFilter)
  const visibleJobs = state.jobs.filter(matchesFilter)
  const openCount = state.tasks.filter((task) => !task.completedAt).length
  const approvals = state.approvals.length
  const running = state.jobs.filter((job) => job.status === 'running').length
  get('mode').hidden = !state.demo
  get('overview').textContent = [
    openCount + (openCount === 1 ? ' task to do' : ' tasks to do'),
    approvals + (approvals === 1 ? ' approval waiting' : ' approvals waiting'),
    running + ' running',
  ].join(' · ')
  get('answer-all').disabled = !state.tasks.some((task) => task.status === 'open' && !task.completedAt)
  get('approval-count').textContent = visibleApprovals.length
  get('tasks-empty').hidden = Boolean(visibleTasks.length)
  get('approvals-empty').hidden = Boolean(visibleApprovals.length)
  updateList('task-list', visibleTasks, taskRow)
  updateList('approval-list', visibleApprovals, approvalRow, false, renderGroupedApprovals)
  for (const [status] of groups) {
    const jobs = visibleJobs.filter((job) => job.status === status)
    get('count-' + status).textContent = jobs.length
    get('empty-' + status).hidden = Boolean(jobs.length)
    updateList('jobs-' + status, jobs, jobRow, true)
  }
  if (chat.open) renderChat()
}

// Delivery ticks: one tick once the hub has it, two once the agent picks it up, coloured when answered.
function delivery(job, message) {
  const edited = message.edited ? '<span class="edited">Edited</span>' : ''
  switch (job.status) {
    case 'queued': return edited + '<span class="ticks" data-state="sent" title="Sent, waiting in the queue">✓ Sent</span>'
    case 'running': return edited + '<span class="ticks" data-state="delivered">✓✓ Working on it <span data-elapsed="' + job.updatedAt + '"></span></span>'
    case 'completed': return edited + '<span class="ticks" data-state="answered" title="Answered">✓✓ Answered</span>'
    case 'failed': return edited + '<span class="ticks" data-state="failed">Not answered</span>'
  }
  return edited
}

function tickElapsed() {
  for (const span of document.querySelectorAll('[data-elapsed]')) {
    const seconds = Math.max(0, Math.round((Date.now() - Number(span.dataset.elapsed)) / 1000))
    span.textContent = seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
  }
}

function renderAttachments() {
  const list = get('attachments')
  const signature = JSON.stringify(attachments.map(file => file.name))
  if (list.dataset.signature === signature) return
  list.dataset.signature = signature
  list.hidden = !attachments.length
  list.innerHTML = attachments.map((file, index) => '<span class="file-chip">' + escape(file.name)
    + '<button type="button" class="chip-remove" data-unattach="' + index + '" aria-label="Remove ' + escape(file.name) + '">×</button></span>').join('')
}

function renderChat() {
  const title = get('chat-title')
  title.textContent = historyOpen ? 'History' : (activeScopeTitle ? 'Ask · ' + activeScopeTitle : 'Ask')
  const contextEl = get('chat-context')
  contextEl.hidden = !activeScopeKey
  contextEl.textContent = activeScopeKey ? 'Scoped chat: ' + (activeScopeTitle || activeScopeKey) : ''
  chat.classList.toggle('full-history', historyOpen)
  get('ask-form').hidden = historyOpen
  const clear = get('clear-history')
  clear.hidden = !historyOpen
  const scopedMessages = activeScopeKey
    ? state.chatMessages.filter(msg => msg.scopeKey === activeScopeKey)
    : state.chatMessages
  clear.disabled = clearing || submitting || !scopedMessages.length
  clear.setAttribute('aria-label', 'Clear history')
  clear.title = 'Clear history'
  get('send-question').disabled = submitting || clearing
  get('send-question').textContent = editing ? 'Save' : 'Send'
  get('attach').disabled = Boolean(editing) || attachments.length >= 3
  renderAttachments()
  get('reply-preview').hidden = !quote && !taskContext && !editing
  get('reply-label').textContent = editing
    ? 'Editing your message'
    : quote
      ? 'Replying to ' + (quote.role === 'user' ? 'you' : 'the assistant')
      : 'Asking about'
  get('reply-text').textContent = editing?.text || quote?.text || taskContext?.title || ''

  const messages = historyOpen
    ? scopedMessages
    : (activeScopeKey
      ? state.chatMessages.filter(msg => msg.scopeKey === activeScopeKey)
      : state.chatMessages.filter(msg => msg.thread === visibleThread))
  const jobs = state.jobs.filter(job => job.thread && (
    historyOpen
      ? (!activeScopeKey || job.scopeKey === activeScopeKey)
      : (activeScopeKey ? job.scopeKey === activeScopeKey : job.thread === visibleThread)
  ))
  const signature = JSON.stringify([historyOpen, activeScopeKey, messages, jobs, pending, editing?.id])
  if (chatSignature === signature) return
  const log = get('chat-log')
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60
  const currentFocus = log.contains(document.activeElement) ? document.activeElement.dataset.reply : undefined
  chatSignature = signature
  const byId = new Map(state.chatMessages.map(message => [message.id, message]))
  const byJob = new Map(jobs.map(job => [job.id, job]))
  const latestByThread = new Map()
  for (const message of state.chatMessages) if (message.role === 'user') latestByThread.set(message.thread, message.id)
  const rows = messages.map(message => {
    const mine = message.role === 'user'
    const parent = byId.get(message.replyTo)
    const cited = parent ? '<blockquote class="chat-quote">' + escape(parent.text) + '</blockquote>' : ''
    const files = message.attachments?.length
      ? '<p class="chat-files">' + message.attachments.map(name => '<span class="file-chip">' + escape(name) + '</span>').join('') + '</p>'
      : ''
    const content = mine ? '<div class="chat-text">' + escape(message.text) + '</div>' + files
      : '<div class="markdown">' + markdown(message.text) + '</div>'
    const job = byJob.get(message.jobId)
    let status = ''
    let actions = button('Reply', 'reply', message.id, 'quiet')
    if (mine && job) {
      status = delivery(job, message)
      if (job.status !== 'running' && latestByThread.get(message.thread) === message.id) {
        actions += button('Edit', 'edit', message.id, 'quiet')
      }
      if (job.status === 'failed') actions += button('Retry', 'retry', job.id, 'quiet retry-now')
    }
    return '<article class="' + (mine ? 'message' : 'answer') + '">' + cited + content
      + '<div class="bubble-foot">' + actions + status + '</div>'
      + (mine && job?.status === 'failed' ? '<p class="form-error">' + escape(job.error) + '</p>' : '')
      + '</article>'
  })
  if (pending && (historyOpen || pending.thread === visibleThread)) {
    rows.push('<article class="message sending"><div class="chat-text">' + escape(pending.text) + '</div><div class="bubble-foot"><span class="ticks" data-state="sending">Sending</span></div></article>')
  }
  log.innerHTML = rows.join('') || '<p class="empty">' + (historyOpen ? 'No history yet.' : 'Ask a question to start.') + '</p>'
  tickElapsed()
  if (nearBottom || (!currentFocus && !historyOpen)) log.scrollTop = log.scrollHeight
  if (currentFocus) {
    log.querySelector('[data-reply="' + CSS.escape(currentFocus) + '"]')?.focus({ preventScroll: true })
  }
}

function showHistory(open) {
  historyOpen = open
  get('history-status').hidden = true
  renderChat()
  get(open ? 'close-chat' : 'open-history').focus()
  if (open) get('chat-log').scrollTop = get('chat-log').scrollHeight
}

function openChat(target, options = {}) {
  quote = state.chatMessages.find(message => message.id === target)
  taskContext = undefined
  editing = undefined
  activeScopeKey = options.scopeKey || quote?.scopeKey || undefined
  activeScopeTitle = options.scopeTitle || undefined
  if (target.startsWith('task:') || target.startsWith('job:')) {
    const items = target.startsWith('task:') ? state.tasks : state.jobs
    const item = items.find(entry => entry.id === target.slice(target.indexOf(':') + 1))
    if (item) taskContext = { thread: target, title: item.title }
  }
  visibleThread = quote?.thread || taskContext?.thread || (activeScopeKey ? 'scope:' + activeScopeKey : undefined)
  get('chat-error').hidden = true
  if (!chat.open) chat.showModal()
  showHistory(false)
  get('question').focus()
}

async function api(path, method = 'GET', body = {}) {
  const response = await fetch('/api' + path, method === 'GET' ? {} : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.error || 'The hub could not finish that request.')
  }
  return response.json()
}

async function refresh(force = false) {
  if (inFlight && !force) return
  const request = ++revision
  inFlight = true
  try {
    const next = await api('/state')
    if (request !== revision) return
    state = next
    get('connection').hidden = true
    render()
  } catch {
    if (request !== revision) return
    get('connection').textContent = 'The hub server is unavailable. Reconnecting…'
    get('connection').hidden = false
  } finally {
    if (request === revision) inFlight = false
  }
}

function notify(message, undo) {
  const notice = document.createElement('div')
  notice.className = 'toast'
  const label = document.createElement('span')
  label.setAttribute('role', 'status')
  label.textContent = message
  notice.append(label)
  const timer = setTimeout(() => notice.remove(), undo ? undo.duration : 5000)
  if (undo) {
    const control = document.createElement('button')
    control.type = 'button'
    control.className = 'button secondary'
    control.textContent = 'Undo'
    control.addEventListener('click', async () => {
      control.disabled = true
      try {
        await api('/jobs/' + encodeURIComponent(undo.id) + '/undo', 'POST')
        clearTimeout(timer)
        notice.remove()
        await refresh(true)
        notify('Job restored.')
      } catch (error) {
        notify(error.message)
      }
    })
    notice.append(control)
  }
  const container = chat.open ? get('chat-notices') : get('notices')
  container.append(notice)
}

async function act(promise, control, success) {
  if (control) control.disabled = true
  try {
    const result = await promise
    success?.(result)
  } catch (error) {
    notify(error.message)
  } finally {
    if (control) control.disabled = false
    await refresh(true)
  }
}

get('groups').innerHTML = groups.map(([status, empty]) => `<details class="group" id="${status}" open>
  <summary><span class="dot dot-${status}" aria-hidden="true"></span><span>${states[status]}</span><span id="count-${status}" class="count">0</span></summary>
  <ul id="jobs-${status}" class="rows"></ul>
  <p id="empty-${status}" class="empty">${empty}</p>
</details>`).join('')
const queueGroups = Array.from(get('groups').querySelectorAll('details'))
const toggleQueues = get('toggle-queues')
const anyQueueOpen = () => queueGroups.some(group => group.open)

function updateQueueToggle() {
  toggleQueues.textContent = anyQueueOpen() ? 'Collapse all' : 'Expand all'
}

toggleQueues.addEventListener('click', () => {
  const open = !anyQueueOpen()
  queueGroups.forEach(group => { group.open = open })
  updateQueueToggle()
})
queueGroups.forEach(group => group.addEventListener('toggle', updateQueueToggle))

const chatNotices = document.createElement('div')
chatNotices.id = 'chat-notices'
chatNotices.className = 'toasts'
chat.append(chatNotices)

document.addEventListener('click', (event) => {
  const target = event.target.closest('button, a[data-target]')
  if (!target) return
  if (target.dataset.catFilter !== undefined) {
    categoryFilter = target.dataset.catFilter
    subTagFilter = ''
    render()
    return
  }
  if (target.dataset.subtagFilter !== undefined) {
    subTagFilter = target.dataset.subtagFilter
    render()
    return
  }
  if (target.dataset.unattach !== undefined) {
    attachments.splice(Number(target.dataset.unattach), 1)
    renderChat()
    return
  }
  if (target.dataset.ask) openChat(target.dataset.ask)
  if (target.dataset.edit) {
    const message = state.chatMessages.find(entry => entry.id === target.dataset.edit)
    if (message) {
      editing = { id: message.jobId, text: message.text }
      quote = undefined
      taskContext = undefined
      attachments = []
      visibleThread = message.thread
      showHistory(false)
      get('question').value = message.text
      get('question').focus()
    }
  }
  if (target.dataset.send) {
    act(api('/tasks/' + encodeURIComponent(target.dataset.send) + '/send', 'POST'), target, () => notify('Sent to the agent. Follow it in the Hub.'))
  }
  if (target.dataset.diagnose) {
    act(api('/jobs/' + encodeURIComponent(target.dataset.diagnose) + '/diagnose', 'POST'), target, () => notify('Checking what already happened…'))
  }
  if (target.dataset.continue) {
    act(api('/jobs/' + encodeURIComponent(target.dataset.continue) + '/continue', 'POST'), target, () => notify('Continuing with the remaining steps.'))
  }
  if (target.dataset.markDone) act(api('/jobs/' + encodeURIComponent(target.dataset.markDone) + '/mark-done', 'POST'), target, () => notify('Marked done.'))
  if (target.dataset.forceRetry) act(api('/jobs/' + encodeURIComponent(target.dataset.forceRetry) + '/retry', 'POST', { force: true }), target)
  if (target.dataset.reply) {
    const message = state.chatMessages.find(entry => entry.id === target.dataset.reply)
    if (message) {
      quote = message
      taskContext = undefined
      editing = undefined
      visibleThread = message.thread
      showHistory(false)
      get('question').focus()
    }
  }
  if (target.dataset.run) act(api('/tasks/' + encodeURIComponent(target.dataset.run) + '/run', 'POST'), target)
  if (target.dataset.retry) act(api('/jobs/' + encodeURIComponent(target.dataset.retry) + '/retry', 'POST'), target)
  if (target.dataset.delete) {
    const id = target.dataset.delete
    act(api('/jobs/' + encodeURIComponent(id), 'DELETE'), target, ({ expiresAt }) => {
      const remaining = Math.min(8000, Math.max(0, expiresAt - Date.now()))
      notify('Job deleted.', remaining ? { id, duration: remaining } : null)
    })
  }
  if (target.matches('a[data-target]') && target.hash && target.pathname === location.pathname && target.origin === location.origin) {
    const group = document.getElementById(target.hash.slice(1))
    if (group instanceof HTMLDetailsElement) group.open = true
  }
})
get('answer-all').addEventListener('click', (event) => {
  act(api('/batches', 'POST'), event.currentTarget, () => notify('Open tasks added to the queue.'))
})
get('task-list').addEventListener('change', (event) => {
  const input = event.target
  if (!input.dataset.complete) return
  const completed = input.checked
  input.checked = !completed
  act(api('/tasks/' + encodeURIComponent(input.dataset.complete), 'PATCH', { completed }), input)
})
get('add-task').addEventListener('submit', (event) => {
  event.preventDefault()
  const form = event.currentTarget
  const field = get('task-title')
  const title = field.value
  act(api('/tasks', 'POST', { title }), event.submitter, () => {
    if (field.value === title) form.reset()
    field.focus()
  })
})
get('approval-list').addEventListener('input', (event) => {
  const field = event.target
  if (field.classList.contains('otp-field')) {
    const digits = field.value.replace(/\D/g, '')
    if (field.value !== digits) field.value = digits
  }
})
get('approval-list').addEventListener('submit', (event) => {
  event.preventDefault()
  const form = event.target
  const value = new FormData(form, event.submitter).get('value')
  act(api('/approvals/' + encodeURIComponent(form.dataset.approval) + '/resolve', 'POST', { value }),
    event.submitter, () => notify('Response recorded.'))
})
get('open-history').addEventListener('click', () => showHistory(true))
get('close-chat').addEventListener('click', () => {
  if (historyOpen) showHistory(false)
  else chat.close()
})
chat.addEventListener('cancel', event => {
  if (!historyOpen) return
  event.preventDefault()
  showHistory(false)
})
get('cancel-reply').addEventListener('click', () => {
  if (editing) get('question').value = ''
  quote = undefined
  taskContext = undefined
  editing = undefined
  renderChat()
  get('question').focus()
})
get('clear-history').addEventListener('click', async () => {
  const status = get('history-status')
  const confirmed = await confirmModal({
    title: activeScopeKey ? 'Clear scoped chat?' : 'Clear Ask history?',
    message: activeScopeKey
      ? 'Remove all messages in this scoped chat? Other chats and tasks stay intact.'
      : 'Remove all Ask conversation history? Tasks, approvals, and non-chat jobs stay intact.',
    confirmLabel: 'Clear history',
    danger: true,
  })
  if (!confirmed) return
  status.hidden = false
  clearing = true
  renderChat()
  try {
    await api('/threads', 'DELETE', activeScopeKey ? { scopeKey: activeScopeKey } : {})
    quote = undefined
    visibleThread = activeScopeKey ? 'scope:' + activeScopeKey : undefined
    state.chatMessages = activeScopeKey
      ? state.chatMessages.filter(msg => msg.scopeKey !== activeScopeKey)
      : []
    state.jobs = activeScopeKey
      ? state.jobs.filter(job => !job.thread || job.scopeKey !== activeScopeKey)
      : state.jobs.filter(job => !job.thread)
    await refresh(true)
    status.textContent = 'History cleared.'
  } catch (error) {
    status.textContent = error.message
  } finally {
    clearing = false
    renderChat()
  }
})
get('attach').addEventListener('click', () => get('attach-file').click())
get('attach-file').addEventListener('change', async (event) => {
  const input = event.currentTarget
  const error = get('chat-error')
  error.hidden = true
  for (const file of [...input.files]) {
    if (attachments.length >= 3) { error.textContent = 'Attach up to 3 files.'; error.hidden = false; break }
    if (file.size > 24_000) { error.textContent = file.name + ' is larger than 24 KB.'; error.hidden = false; continue }
    const text = await file.text()
    if (!text.trim() || text.includes('\u0000')) { error.textContent = file.name + ' is empty or is not a text file.'; error.hidden = false; continue }
    attachments.push({ name: file.name, text })
  }
  input.value = ''
  renderChat()
})
bindComposer(get('question'), get('ask-form'), 'memory:ask')
get('ask-tools').append(
  ideaButton(text => { setComposerText(get('question'), text); get('question').focus() }),
  callbackControl('ask'),
)
const todayCallback = callbackControl('hub')
const updateCallbackVisibility = () => { todayCallback.hidden = /^#(documents|projects)(?:\/|$)/.test(location.hash) }
window.addEventListener('hashchange', updateCallbackVisibility)
updateCallbackVisibility()
get('library-nav').append(hubButton('memory', text => {
  location.hash = ''
  const field = get('task-title')
  field.value = text
  requestAnimationFrame(() => field.focus())
}), ideaButton(text => {
  openChat('general')
  setComposerText(get('question'), text)
}), todayCallback)
mountLibrary(get('today-page'), get('library-page'), {
  onOpenChat: (target, options) => openChat(target, options),
})
get('ask-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  if (submitting || clearing) return
  const field = get('question')
  const errorMessage = get('chat-error')
  const prompt = field.value
  if (!prompt.trim()) return
  const requestedQuote = quote
  const requestedContext = taskContext
  const requestedEdit = editing
  const files = attachments
  submitting = true
  errorMessage.hidden = true
  if (!requestedEdit) pending = { text: prompt, thread: quote?.thread || (taskContext ? undefined : visibleThread) }
  renderChat()
  try {
    const result = requestedEdit
      ? await api('/ask/' + encodeURIComponent(requestedEdit.id), 'PATCH', { prompt })
      : await api('/ask', 'POST', {
        prompt, thread: taskContext?.thread, fresh: Boolean(taskContext), replyTo: quote?.id,
        ...(activeScopeKey ? { scopeKey: activeScopeKey } : {}),
        ...(activeScopeTitle ? { scopeTitle: activeScopeTitle } : {}),
        ...(files.length ? { attachments: files } : {}),
      })
    if (quote === requestedQuote && taskContext === requestedContext && editing === requestedEdit) {
      if (field.value === prompt) setComposerText(field, '')
      visibleThread = result.thread
      quote = undefined
      taskContext = undefined
      editing = undefined
      attachments = []
    }
    await refresh(true)
  } catch (error) {
    errorMessage.textContent = error.message
    errorMessage.hidden = false
  } finally {
    pending = undefined
    submitting = false
    renderChat()
  }
})
chat.addEventListener('close', () => get('notices').append(...chatNotices.children))
chat.addEventListener('click', (event) => {
  if (event.target !== chat) return
  const bounds = chat.getBoundingClientRect()
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) chat.close()
})

const preference = matchMedia('(prefers-color-scheme: dark)')
function updateTheme(theme) {
  document.documentElement.dataset.theme = theme
  const dark = theme === 'dark' || (theme === 'system' && preference.matches)
  get('theme').textContent = dark ? 'Light' : 'Dark'
  get('theme').setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode')
  document.querySelector('meta[name="theme-color"]').content = dark ? '#191c19' : '#f5f4ee'
}
let savedTheme
try { savedTheme = localStorage.getItem('daily-hub-theme') } catch {}
updateTheme(['light', 'dark'].includes(savedTheme) ? savedTheme : 'system')
preference.addEventListener('change', () => updateTheme(document.documentElement.dataset.theme))
get('theme').addEventListener('click', () => {
  const next = get('theme').textContent === 'Light' ? 'light' : 'dark'
  updateTheme(next)
  try { localStorage.setItem('daily-hub-theme', next) } catch {}
})

refresh()
if ('EventSource' in window) {
  const stream = new EventSource('/api/events/stream')
  const handleEvent = () => { if (!document.hidden) refresh(true) }
  for (const name of ['task.added', 'task.updated', 'job.queued', 'job.running', 'job.completed', 'job.failed', 'job.deleted', 'job.restored', 'approval.created', 'approval.resolved', 'approval.expired', 'chat.message', 'chat.cleared', 'provider.policy_changed']) {
    stream.addEventListener(name, handleEvent)
  }
}
setInterval(() => { if (!document.hidden) refresh() }, 5000)
setInterval(tickElapsed, 1000)
// Short absences are covered by the 5 second poll; longer idle, hidden or offline spells
// trigger one forced refresh on return.
createWakeRefresh({ refresh: () => refresh(true), idleMs: 15_000 })
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}
get('engine-open').addEventListener('click', openEngine)
