let tasks = [
  { id: 't1', title: 'Review weekly cloud backup checksums', status: 'Today' },
  { id: 't2', title: 'Book a room for the seed swap', status: 'Scheduled' },
  { id: 't3', title: 'Read new research brief on battery supply chains', status: 'Waiting' }
];

const initialApprovals = [
  {
    id: 'a0',
    type: 'Review',
    blocker: 'Spend',
    expiresDays: 7,
    title: 'Compare grocery order options',
    sub: 'Pick a store option to generate a SHA-256 verification receipt before checkout.',
    info: 'Structured review card: compares verified options with rounded landed cost, ETA, pros and cons, and records a SHA-256 receipt when you select one.',
    options: [
      { store: 'Northwind Market', name: 'Weekly pantry basket (12 items)', landedCost: 640, etaMinutes: 25 },
      { store: 'Greenleaf Delivery', name: 'Weekly pantry basket (12 items)', landedCost: 685, etaMinutes: 15 },
    ],
    pros: ['Lower landed cost on Northwind Market', 'Faster delivery window on Greenleaf Delivery'],
    cons: ['Greenleaf Delivery adds a higher service fee'],
    resolved: false,
    resolution: '',
    receiptHash: ''
  },
  {
    id: 'a1',
    type: 'Code',
    blocker: 'Auth / OTP',
    expiresDays: 7,
    title: 'Airline portal 2FA code',
    sub: 'Use any six fictional digits to try this approval.',
    info: 'Code control: accepts a 6-digit one-time verification code and sends it straight to the waiting browser step.',
    resolved: false,
    resolution: ''
  },
  {
    id: 'a2',
    type: 'Approve',
    blocker: 'Outward Comms',
    expiresDays: 7,
    title: 'Send quarterly update email to advisor',
    sub: 'Outward email gate: draft ready in Gmail (340 words, 1 attachment).',
    info: 'Approve control: binary Approve or Decline gate used before sending email, WhatsApp messages, or payments.',
    resolved: false,
    resolution: ''
  },
  {
    id: 'a3',
    type: 'Action',
    blocker: 'Outward Comms',
    expiresDays: 6,
    title: 'Inspect the sample PDF export',
    sub: 'Manual check required before the filing script marks it ready.',
    info: 'Action control: opens the target link for a quick human check, then lets you mark Done.',
    resolved: false,
    resolution: ''
  },
  {
    id: 'a4',
    type: 'Choice',
    blocker: 'High-Stakes Choice',
    expiresDays: 5,
    title: 'Pick a time for the community workshop',
    sub: 'The workshop has three sample times.',
    info: 'Choice control: lets you pick one option from a short list when an agent hits an ambiguous schedule.',
    options: ['Morning 09:30 IST', 'Afternoon 14:00 IST', 'Evening 17:30 IST'],
    resolved: false,
    resolution: ''
  },
  {
    id: 'a5',
    type: 'Input',
    blocker: 'Spend',
    expiresDays: 7,
    title: 'Confirm courier delivery fee cap',
    sub: 'Gate security asked for a brief drop-off instruction and max spend.',
    info: 'Input control: collects a short free-text answer when a background workflow is missing one field.',
    resolved: false,
    resolution: ''
  }
];

let approvals = JSON.parse(JSON.stringify(initialApprovals));

let runningJobs = [
  { id: 'r1', title: 'Sync Notion project statuses', meta: 'Cloud Node A · Codex · 42s elapsed' },
  { id: 'r2', title: 'Index morning Telegram voice notes', meta: 'Cloud Node A · Gemini · 18s elapsed' }
];

let queuedJobs = [
  { id: 'q1', title: 'Export seed inventory CSV', meta: 'Local PC · Scheduled 21:00 IST' },
  { id: 'q2', title: 'Refresh portfolio benchmark metrics', meta: 'Cloud Node B · Low priority' }
];

let failedJobs = [
  {
    id: 'f1',
    title: 'Rename project archive folders by year',
    meta: 'Send · Interrupted when server restarted mid-run. Diagnose before retrying.',
    failureHint: { label: 'Interrupted mid-run', hint: 'Run Diagnose first so completed steps are not repeated.' },
    interrupted: true,
    diagnosing: false,
    diagnosis: null
  },
  {
    id: 'f2',
    title: 'Fetch vendor portal receipt #408',
    meta: 'Timed out after 30s on Local PC',
    failureHint: { label: 'Network or timeout', hint: 'Check endpoint reachability or retry once the provider responds.' },
    interrupted: false,
    diagnosing: false,
    diagnosis: null
  }
];

let completedJobs = [
  { id: 'c1', title: 'Morning briefing pushed to Telegram', meta: 'Completed 08:05 IST · 1.4s' },
  { id: 'c2', title: 'Verified 7 open-source repo links', meta: 'Completed 12:20 IST · 3.8s' }
];

let openInfoId = null;
let undoState = null;
let undoTimer = null;

const tasksListEl = document.getElementById('tasks-list');
const approvalsListEl = document.getElementById('approvals-list');
const runningListEl = document.getElementById('running-list');
const queuedListEl = document.getElementById('queued-list');
const failedListEl = document.getElementById('failed-list');

const addTaskForm = document.getElementById('add-task-form');
const newTaskInput = document.getElementById('new-task-input');
const resetApprovalsBtn = document.getElementById('reset-approvals-btn');
const toggleQueuesBtn = document.getElementById('toggle-queues-btn');

const undoToast = document.getElementById('undo-toast');
const undoToastText = document.getElementById('undo-toast-text');
const undoBtn = document.getElementById('undo-btn');

const askBarInput = document.getElementById('ask-bar-input');
const askModeToggleBtn = document.getElementById('ask-mode-toggle-btn');
let composerMode = 'ask';
if (askModeToggleBtn) {
  askModeToggleBtn.addEventListener('click', () => {
    composerMode = composerMode === 'ask' ? 'modify' : 'ask';
    const isMod = composerMode === 'modify';
    askModeToggleBtn.textContent = isMod ? 'Modify' : 'Ask';
    askModeToggleBtn.dataset.mode = composerMode;
    askModeToggleBtn.classList.toggle('is-modify', isMod);
    askModeToggleBtn.setAttribute('aria-pressed', String(isMod));
    askModeToggleBtn.setAttribute('aria-label', isMod ? 'Composer mode: Modify. Click to switch to Ask.' : 'Composer mode: Ask. Click to switch to Modify.');
    if (askBarInput) {
      askBarInput.placeholder = isMod
        ? 'Describe what to change in Memory Hub...'
        : 'Ask your Memory Hub anything (or click Ask on a task)...';
    }
    if (openAskBtn) openAskBtn.textContent = isMod ? 'Modify' : 'Send';
  });
}
const openAskBtn = document.getElementById('open-ask-btn');
const openHistoryBarBtn = document.getElementById('open-history-bar-btn');
const closeAskBtn = document.getElementById('close-ask-btn');
const toggleHistoryBtn = document.getElementById('toggle-history-btn');
const clearHistoryBtn = document.getElementById('clear-history-btn');
const askDrawer = document.getElementById('ask-drawer');
const askDrawerKicker = document.getElementById('ask-drawer-kicker');
const askDrawerTitle = document.getElementById('ask-drawer-title');
const askBackdrop = document.getElementById('ask-drawer-backdrop');
const askDrawerForm = document.getElementById('ask-drawer-form');
const askDrawerInput = document.getElementById('ask-drawer-input');
const askSubmitBtn = document.getElementById('ask-submit-btn');
const askAttachBtn = document.getElementById('ask-attach-btn');
const askAttachmentsEl = document.getElementById('ask-attachments');
const askContextBar = document.getElementById('ask-context-bar');
const askContextLabel = document.getElementById('ask-context-label');
const askContextText = document.getElementById('ask-context-text');
const cancelContextBtn = document.getElementById('cancel-context-btn');
const askMessagesEl = document.getElementById('ask-messages');
const askEngineSelect = document.getElementById('ask-engine-select');
const askNodeSelect = document.getElementById('ask-node-select');

const SAMPLE_FILES = ['release-notes.md', 'backup-log.txt', 'checklist.md'];

let chatMessages = [
  {
    id: 'm1',
    role: 'user',
    text: 'What needs attention in the Failed queue right now?',
    status: 'answered',
    edited: false,
    files: []
  },
  {
    id: 'm2',
    role: 'assistant',
    text: 'One interrupted Send job ("Rename project archive folders by year") needs Diagnose first so partial work is not repeated, plus one timed-out receipt fetch ready for Retry.'
  },
  {
    id: 'm3',
    role: 'user',
    text: 'Summarize the vendor receipt timeout from Local PC',
    status: 'failed',
    error: 'Simulated CLI timeout. Tap Retry or Edit to send again.',
    edited: false,
    files: []
  }
];
let historyFullscreen = false;
let confirmClear = false;
let quoteTarget = null;
let editTargetId = null;
let pendingAttachments = [];
let taskAskContext = null;
let activeScopeKey = null;
let activeScopeTitle = null;

/* Live activity + 3-State Provider Policy state */
let sseSeq = 3;
let liveEvents = [
  { id: 3, type: 'job.running', detail: 'Sync Notion project statuses (Cloud Node A)', at: 'Just now' },
  { id: 2, type: 'approval.created', detail: 'Airline portal 2FA code (Auth / OTP · 7d expiry)', at: '2m ago' },
  { id: 1, type: 'provider.policy_changed', detail: 'Claude CLI set to Active (78% quota)', at: '5m ago' }
];

const providerPolicy = [
  { id: 'claude', label: 'Claude CLI', state: 'active', quota: 78, resetMins: 180 },
  { id: 'codex', label: 'Codex CLI', state: 'active', quota: 92, resetMins: 300 },
  { id: 'gemini', label: 'Gemini API', state: 'reserve', quota: 64, resetMins: 95 },
  { id: 'ollama', label: 'Local Ollama', state: 'off', quota: 100, resetMins: null }
];

function pushLiveEvent(type, detail) {
  sseSeq += 1;
  liveEvents.unshift({ id: sseSeq, type, detail, at: 'Just now' });
  if (liveEvents.length > 5) liveEvents.pop();
  renderLiveOps();
}

function getSoonestReset() {
  const candidates = providerPolicy.filter((p) => p.state !== 'off' && p.resetMins !== null);
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => a.resetMins - b.resetMins)[0];
}

function runFastRead(query) {
  const openApprovals = approvals.filter((a) => !a.resolved).length;
  const out = document.getElementById('fast-read-output');
  if (!out) return;
  if (query === 'waiting') {
    const names = approvals.filter((a) => !a.resolved).map((a) => `${a.title} (${a.blocker})`).join('; ');
    out.innerHTML = `<strong>Zero-token fast-read (waiting):</strong> ${openApprovals ? `${openApprovals} hard blockers: ${escapeHtml(names)}` : 'No approvals waiting.'}`;
  } else if (query === 'providers') {
    const soonest = getSoonestReset();
    const list = providerPolicy.map((p) => `${p.label}: ${p.state} (${p.quota}%)`).join(' · ');
    const resetText = soonest ? ` Soonest reset: ${soonest.label} in ${soonest.resetMins}m.` : '';
    out.innerHTML = `<strong>Zero-token fast-read (providers):</strong> ${escapeHtml(list)}.${escapeHtml(resetText)}`;
  } else {
    out.innerHTML = `<strong>Zero-token fast-read (status):</strong> ${tasks.length} open tasks, ${openApprovals} waiting blockers, ${runningJobs.length} running, ${queuedJobs.length} queued, ${failedJobs.length} failed.`;
  }
}

let providerPolicyExpanded = false;

function renderLiveOps() {
  const policyList = document.getElementById('provider-policy-list');
  const policySummary = document.getElementById('provider-policy-summary');
  const togglePolicyBtn = document.getElementById('toggle-provider-policy-btn');
  const resetEl = document.getElementById('provider-soonest-reset');
  const sseList = document.getElementById('sse-events-list');
  const ssePill = document.getElementById('sse-status-pill');
  if (!policyList || !sseList) return;

  if (ssePill) ssePill.textContent = `Live Stream · #${sseSeq}`;
  const selected = providerPolicy.find((p) => p.state === 'active') || providerPolicy.find((p) => p.state === 'reserve');
  if (policySummary) {
    const activeCount = providerPolicy.filter((p) => p.state === 'active').length;
    const reserveCount = providerPolicy.filter((p) => p.state === 'reserve').length;
    const offCount = providerPolicy.filter((p) => p.state === 'off').length;
    policySummary.textContent = selected
      ? `Running on ${selected.label} (${selected.quota}% quota) · ${activeCount} Active, ${reserveCount} Reserve, ${offCount} Off`
      : 'All engines set to Off';
  }
  policyList.hidden = !providerPolicyExpanded;
  if (togglePolicyBtn) {
    togglePolicyBtn.textContent = providerPolicyExpanded ? 'Hide engine switches' : `Manage engine switches (${providerPolicy.length})`;
    togglePolicyBtn.setAttribute('aria-expanded', String(providerPolicyExpanded));
    if (!togglePolicyBtn.dataset.bound) {
      togglePolicyBtn.dataset.bound = '1';
      togglePolicyBtn.addEventListener('click', () => {
        providerPolicyExpanded = !providerPolicyExpanded;
        renderLiveOps();
      });
    }
  }
  policyList.innerHTML = providerPolicy.map((p) => `
    <div class="job-row">
      <div>
        <div class="job-title">${escapeHtml(p.label)} ${selected && selected.id === p.id ? '<span class="count-pill pill-teal">Selected</span>' : ''}</div>
        <div class="job-meta">Quota ${p.quota}%${p.resetMins !== null ? ` · Resets in ${p.resetMins}m` : ' · Local'}</div>
      </div>
      <div class="policy-btn-group" role="group" aria-label="${escapeHtml(p.label)} policy">
        ${['active', 'reserve', 'off'].map((st) => `
          <button type="button" class="policy-state-btn ${p.state === st ? 'is-' + st : ''}" data-provider-id="${p.id}" data-provider-state="${st}">
            ${st[0].toUpperCase() + st.slice(1)}
          </button>
        `).join('')}
      </div>
    </div>
  `).join('');

  policyList.querySelectorAll('.policy-state-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = providerPolicy.find((p) => p.id === btn.dataset.providerId);
      if (!target || target.state === btn.dataset.providerState) return;
      target.state = btn.dataset.providerState;
      pushLiveEvent('provider.policy_changed', `${target.label} switched to ${target.state}`);
      runFastRead('providers');
    });
  });

  if (resetEl) {
    const soonest = getSoonestReset();
    resetEl.textContent = soonest
      ? `Soonest reset among non-Off providers: ${soonest.label} (${soonest.state}) in ${soonest.resetMins}m.`
      : 'No active or reserve providers scheduled for reset.';
  }

  sseList.innerHTML = liveEvents.map((ev) => `
    <div class="job-row">
      <div>
        <div class="job-title">#${ev.id} · ${escapeHtml(ev.type)}</div>
        <div class="job-meta">${escapeHtml(ev.detail)}</div>
      </div>
      <span class="job-meta">${escapeHtml(ev.at)}</span>
    </div>
  `).join('');
}

/* Custom in-app confirmation modal (zero native dialogs) */
const confirmModalEl = document.getElementById('confirm-modal');
const confirmModalBackdrop = document.getElementById('confirm-modal-backdrop');
const confirmModalTitle = document.getElementById('confirm-modal-title');
const confirmModalMessage = document.getElementById('confirm-modal-message');
const confirmModalOk = document.getElementById('confirm-modal-ok');
const confirmModalCancel = document.getElementById('confirm-modal-cancel');
let confirmCallback = null;

function openConfirmModal({ title = 'Confirm action', message = '', confirmLabel = 'Confirm', onConfirm }) {
  confirmModalTitle.textContent = title;
  confirmModalMessage.textContent = message;
  confirmModalOk.textContent = confirmLabel;
  confirmCallback = onConfirm || null;
  confirmModalEl.hidden = false;
  confirmModalBackdrop.hidden = false;
  confirmModalOk.focus();
}

function closeConfirmModal() {
  confirmModalEl.hidden = true;
  confirmModalBackdrop.hidden = true;
  confirmCallback = null;
}

if (confirmModalCancel) confirmModalCancel.addEventListener('click', closeConfirmModal);
if (confirmModalBackdrop) confirmModalBackdrop.addEventListener('click', closeConfirmModal);
if (confirmModalOk) {
  confirmModalOk.addEventListener('click', () => {
    const cb = confirmCallback;
    closeConfirmModal();
    if (cb) cb();
  });
}

window.addEventListener('memory:confirm-action', (event) => {
  openConfirmModal(event.detail || {});
});

window.addEventListener('memory:open-scoped-chat', (event) => {
  const detail = event.detail || {};
  activeScopeKey = detail.scopeKey || null;
  activeScopeTitle = detail.scopeTitle || null;
  taskAskContext = null;
  quoteTarget = null;
  editTargetId = null;
  pushLiveEvent('chat.scoped', `Opened scoped chat for ${activeScopeTitle || activeScopeKey}`);
  openAskDrawer('', false);
});

document.querySelectorAll('.fast-read-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    runFastRead(btn.dataset.fastQuery);
  });
});

const testNonBlockerBtn = document.getElementById('test-nonblocker-btn');
const blockerAdmissionNote = document.getElementById('blocker-admission-note');
if (testNonBlockerBtn && blockerAdmissionNote) {
  testNonBlockerBtn.addEventListener('click', () => {
    blockerAdmissionNote.hidden = false;
    blockerAdmissionNote.innerHTML = '<strong>Rejected (HTTP 400):</strong> "Check routine logs" is not a hard human blocker. Waiting only admits spend, irreversible destruction, outward comms, auth/OTP, or high-stakes choice.';
    pushLiveEvent('approval.rejected', 'Blocked routine item from entering Waiting');
  });
}

function updateCounts() {
  const openApprovals = approvals.filter((a) => !a.resolved).length;
  document.getElementById('count-tasks').textContent = tasks.length;
  document.getElementById('count-approvals').textContent = openApprovals;
  document.getElementById('count-running').textContent = runningJobs.length;
  document.getElementById('count-queued').textContent = queuedJobs.length;
  document.getElementById('count-failed').textContent = failedJobs.length;

  document.getElementById('tasks-pill').textContent = `${tasks.length} open`;
  document.getElementById('running-pill').textContent = `${runningJobs.length} active`;
  document.getElementById('queued-pill').textContent = `${queuedJobs.length} waiting`;
  document.getElementById('failed-pill').textContent = `${failedJobs.length} ${failedJobs.length === 1 ? 'needs attention' : 'need attention'}`;
}

function showUndoToast(task, index) {
  if (undoTimer) clearInterval(undoTimer);
  let seconds = 8;
  undoState = { task, index };
  undoToastText.textContent = `Completed "${task.title}"`;
  undoBtn.textContent = `Undo (${seconds}s)`;
  undoToast.hidden = false;

  undoTimer = setInterval(() => {
    seconds -= 1;
    if (seconds <= 0) {
      clearInterval(undoTimer);
      undoTimer = null;
      undoState = null;
      undoToast.hidden = true;
    } else {
      undoBtn.textContent = `Undo (${seconds}s)`;
    }
  }, 1000);
}

undoBtn.addEventListener('click', () => {
  if (!undoState) return;
  clearInterval(undoTimer);
  undoTimer = null;
  tasks.splice(undoState.index, 0, undoState.task);
  completedJobs = completedJobs.filter((j) => j.id !== `done-${undoState.task.id}`);
  undoState = null;
  undoToast.hidden = true;
  renderAll();
});

function renderTasks() {
  tasksListEl.innerHTML = '';
  if (tasks.length === 0) {
    tasksListEl.innerHTML = '<div class="job-meta">No open tasks. Add one above or undo the last completion.</div>';
    return;
  }
  tasks.forEach((task, idx) => {
    const row = document.createElement('div');
    row.className = 'task-row';
    row.innerHTML = `
      <div class="task-left">
        <button type="button" class="task-check-btn" aria-label="Complete ${task.title}" title="Mark done">&#10003;</button>
        <span class="task-title">${task.title}</span>
      </div>
      <div class="task-actions">
        <span class="status-tag">${task.status}</span>
        <button type="button" class="btn-send-task send-task-btn">Send</button>
        <button type="button" class="btn-amber ask-task-btn">Ask</button>
      </div>
    `;

    row.querySelector('.task-check-btn').addEventListener('click', () => {
      const [removed] = tasks.splice(idx, 1);
      completedJobs.unshift({
        id: `done-${removed.id}`,
        title: removed.title,
        meta: 'Marked done just now'
      });
      showUndoToast(removed, idx);
      renderAll();
    });

    row.querySelector('.send-task-btn').addEventListener('click', () => {
      const [sentTask] = tasks.splice(idx, 1);
      runningJobs.unshift({
        id: `send-${sentTask.id}-${Date.now()}`,
        title: sentTask.title,
        mode: 'send',
        meta: 'Send · Execute end to end · Local PC · 1s elapsed'
      });
      renderAll();
    });

    row.querySelector('.ask-task-btn').addEventListener('click', () => {
      taskAskContext = sentTitleOr(task.title);
      quoteTarget = null;
      editTargetId = null;
      openAskDrawer('');
    });

    tasksListEl.appendChild(row);
  });
}

async function computeSha256Hex(text) {
  try {
    if (globalThis.crypto?.subtle) {
      const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {}
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0').repeat(8);
}

function renderApprovals() {
  approvalsListEl.innerHTML = '';
  approvals.forEach((item) => {
    const row = document.createElement('div');
    row.className = `approval-row ${item.resolved ? 'is-resolved' : ''}`;

    let controlsHtml = '';
    let extraHtml = '';
    if (item.resolved) {
      controlsHtml = `<span class="count-pill pill-green">${escapeHtml(item.resolution)}</span>`;
      if (item.receiptHash) {
        extraHtml = `<div class="review-card-body"><span class="review-receipt-pill">SHA-256: ${escapeHtml(item.receiptHash.slice(0, 24))}…</span></div>`;
      }
    } else if (item.type === 'Review' && Array.isArray(item.options)) {
      controlsHtml = `<button type="button" class="btn-red approve-no-btn">Decline</button>`;
      const opts = item.options.map((opt, idx) => `
        <div class="review-opt-row">
          <div class="review-opt-main">
            <span class="review-opt-store">${escapeHtml(opt.store)}</span>
            <span>${escapeHtml(opt.name)}</span>
            <span class="review-opt-meta">INR ${Math.round(opt.landedCost)} · ~${Math.round(opt.etaMinutes)}m</span>
          </div>
          <button type="button" class="btn-green review-select-btn" data-opt-idx="${idx}">Select</button>
        </div>
      `).join('');
      const prosLine = item.pros?.length ? `<div><strong>Pros:</strong> ${item.pros.map(escapeHtml).join(' · ')}</div>` : '';
      const consLine = item.cons?.length ? `<div><strong>Cons:</strong> ${item.cons.map(escapeHtml).join(' · ')}</div>` : '';
      extraHtml = `<div class="review-card-body">${opts}<div class="review-pros-cons">${prosLine}${consLine}</div></div>`;
    } else if (item.type === 'Code') {
      controlsHtml = `
        <input type="text" class="inline-input-sm" maxlength="6" placeholder="6-digit code" aria-label="6-digit code" />
        <button type="button" class="btn-blue submit-code-btn">Send</button>
      `;
    } else if (item.type === 'Approve') {
      controlsHtml = `
        <button type="button" class="btn-green approve-yes-btn">Approve</button>
        <button type="button" class="btn-red approve-no-btn">Decline</button>
      `;
    } else if (item.type === 'Action') {
      controlsHtml = `
        <a href="#hub-approvals-card" class="action-link">Open PDF</a>
        <button type="button" class="btn-green action-done-btn">Done</button>
      `;
    } else if (item.type === 'Choice') {
      controlsHtml = `
        <select class="inline-select" aria-label="Choose slot">
          ${item.options.map((opt) => `<option value="${opt}">${opt}</option>`).join('')}
        </select>
        <button type="button" class="btn-blue choice-submit-btn">Submit</button>
      `;
    } else if (item.type === 'Input') {
      controlsHtml = `
        <input type="text" class="inline-input-md" placeholder="Type short reply..." aria-label="Short reply" />
        <button type="button" class="btn-blue input-send-btn">Send</button>
      `;
    }

    row.innerHTML = `
      <div class="approval-info">
        <span class="approval-type-pill">${item.type}</span>
        <div class="approval-text">
          <div class="approval-title">${item.title} <span class="status-tag">${item.blocker || 'Hard blocker'}</span> <span class="status-tag">Expires in ${item.expiresDays || 7}d</span></div>
          <div class="approval-sub">${item.sub}</div>
        </div>
      </div>
      <div class="approval-controls">
        ${controlsHtml}
        <button type="button" class="info-btn" aria-label="Info about ${item.type} control" aria-expanded="${openInfoId === item.id}">i</button>
      </div>
      ${extraHtml}
      ${openInfoId === item.id ? `<div class="info-popover">${item.info}</div>` : ''}
    `;

    row.querySelector('.info-btn').addEventListener('click', () => {
      openInfoId = openInfoId === item.id ? null : item.id;
      renderApprovals();
    });

    if (!item.resolved) {
      if (item.type === 'Review') {
        row.querySelectorAll('.review-select-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const optIdx = Number(btn.dataset.optIdx);
            const chosen = item.options[optIdx];
            if (!chosen) return;
            const digest = await computeSha256Hex(JSON.stringify({
              id: item.id,
              optionIndex: optIdx,
              store: chosen.store,
              landedCost: Math.round(chosen.landedCost),
            }));
            item.resolved = true;
            item.resolution = `Selected: ${chosen.store}`;
            item.receiptHash = digest;
            pushLiveEvent('approval.receipt_recorded', `${chosen.store} selected (SHA-256 ${digest.slice(0, 12)})`);
            renderAll();
          });
        });
        row.querySelector('.approve-no-btn').addEventListener('click', () => {
          item.resolved = true;
          item.resolution = 'Declined';
          renderAll();
        });
      } else if (item.type === 'Code') {
        const input = row.querySelector('.inline-input-sm');
        row.querySelector('.submit-code-btn').addEventListener('click', () => {
          const val = input.value.trim() || '482910';
          item.resolved = true;
          item.resolution = `Code ${val} sent`;
          renderAll();
        });
      } else if (item.type === 'Approve') {
        row.querySelector('.approve-yes-btn').addEventListener('click', () => {
          item.resolved = true;
          item.resolution = 'Approved';
          renderAll();
        });
        row.querySelector('.approve-no-btn').addEventListener('click', () => {
          item.resolved = true;
          item.resolution = 'Declined';
          renderAll();
        });
      } else if (item.type === 'Action') {
        row.querySelector('.action-done-btn').addEventListener('click', () => {
          item.resolved = true;
          item.resolution = 'Marked done';
          renderAll();
        });
      } else if (item.type === 'Choice') {
        const sel = row.querySelector('.inline-select');
        row.querySelector('.choice-submit-btn').addEventListener('click', () => {
          item.resolved = true;
          item.resolution = `Picked: ${sel.value}`;
          renderAll();
        });
      } else if (item.type === 'Input') {
        const input = row.querySelector('.inline-input-md');
        row.querySelector('.input-send-btn').addEventListener('click', () => {
          const val = input.value.trim() || 'Leave at front desk';
          item.resolved = true;
          item.resolution = `Sent: ${val}`;
          renderAll();
        });
      }
    }

    approvalsListEl.appendChild(row);
  });
}

function sentTitleOr(text) {
  return String(text || '').trim();
}

function renderQueues() {
  runningListEl.innerHTML = runningJobs
    .map(
      (j) => `
      <div class="job-row">
        <div>
          <div class="job-title">${escapeHtml(j.title)}${j.mode === 'send' ? '<span class="pill-send-badge">Send</span>' : ''}</div>
          <div class="job-meta">${escapeHtml(j.meta)}</div>
        </div>
        <span class="count-pill pill-blue">Running</span>
      </div>
    `
    )
    .join('');

  queuedListEl.innerHTML = queuedJobs
    .map(
      (j) => `
      <div class="job-row">
        <div>
          <div class="job-title">${escapeHtml(j.title)}</div>
          <div class="job-meta">${escapeHtml(j.meta)}</div>
        </div>
        <span class="count-pill pill-violet">Queued</span>
      </div>
    `
    )
    .join('');

  failedListEl.innerHTML =
    failedJobs.length === 0
      ? '<div class="job-meta">No failed jobs.</div>'
      : failedJobs
          .map((j, idx) => {
            let actionsHtml = `<button type="button" class="btn-amber retry-job-btn" data-idx="${idx}">Retry</button>`;
            if (j.interrupted) {
              if (j.diagnosing) {
                actionsHtml = '<button type="button" class="btn-ghost-sm" disabled>Diagnosing...</button>';
              } else if (!j.diagnosis) {
                actionsHtml = `<button type="button" class="btn-blue diagnose-job-btn" data-idx="${idx}">Diagnose</button>`;
              } else if (j.diagnosis.verdict === 'partial') {
                actionsHtml = `
                  <button type="button" class="btn-blue continue-job-btn" data-idx="${idx}">Continue remaining</button>
                  <button type="button" class="btn-green markdone-job-btn" data-idx="${idx}">Mark done</button>
                `;
              } else {
                actionsHtml = `<button type="button" class="btn-green markdone-job-btn" data-idx="${idx}">Mark done</button>`;
              }
            }
            const hintHtml = !j.diagnosis && j.failureHint
              ? `<div class="diagnosis-box"><strong>Auto-hint (${escapeHtml(j.failureHint.label)}):</strong> ${escapeHtml(j.failureHint.hint)}</div>`
              : '';
            const diagHtml = j.diagnosis
              ? `<div class="diagnosis-box"><strong>${j.diagnosis.label}:</strong> ${j.diagnosis.summary}</div>`
              : '';
            return `
              <div class="job-row">
                <div>
                  <div class="job-title">${escapeHtml(j.title)}${j.interrupted ? '<span class="pill-send-badge">Send</span>' : ''}</div>
                  <div class="job-meta">${escapeHtml(j.meta)}</div>
                  ${hintHtml}
                  ${diagHtml}
                </div>
                <div class="job-row-actions">${actionsHtml}</div>
              </div>
            `;
          })
          .join('');

  failedListEl.querySelectorAll('.retry-job-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      const [retried] = failedJobs.splice(idx, 1);
      runningJobs.unshift({
        id: retried.id,
        title: retried.title,
        meta: 'Retrying now · Cloud Node A · 1s elapsed'
      });
      renderAll();
    });
  });

  failedListEl.querySelectorAll('.diagnose-job-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      const job = failedJobs[idx];
      if (!job || job.diagnosing) return;
      job.diagnosing = true;
      renderAll();
      setTimeout(() => {
        job.diagnosing = false;
        job.diagnosis = {
          verdict: 'partial',
          label: 'Partly done',
          summary: '12 of 20 folders already use the new year names. The other 8 still have their old names.'
        };
        renderAll();
      }, 320);
    });
  });

  failedListEl.querySelectorAll('.continue-job-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      const [job] = failedJobs.splice(idx, 1);
      runningJobs.unshift({
        id: job.id,
        title: job.title,
        mode: 'send',
        meta: 'Continuing remaining 8 folders only · Local PC · 1s elapsed'
      });
      renderAll();
    });
  });

  failedListEl.querySelectorAll('.markdone-job-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      const [job] = failedJobs.splice(idx, 1);
      completedJobs.unshift({
        id: job.id,
        title: job.title,
        meta: 'Marked done after diagnosis'
      });
      renderAll();
    });
  });


  syncQueueToggleLabel();
}

function syncQueueToggleLabel() {
  if (!toggleQueuesBtn) return;
  const details = Array.from(document.querySelectorAll('.hub-collapsible'));
  const anyOpen = details.some((d) => d.open);
  toggleQueuesBtn.textContent = anyOpen ? 'Collapse all' : 'Expand all';
}

if (toggleQueuesBtn) {
  toggleQueuesBtn.addEventListener('click', () => {
    const details = Array.from(document.querySelectorAll('.hub-collapsible'));
    const anyOpen = details.some((d) => d.open);
    details.forEach((d) => { d.open = !anyOpen; });
    syncQueueToggleLabel();
  });
  document.querySelectorAll('.hub-collapsible').forEach((d) => {
    d.addEventListener('toggle', syncQueueToggleLabel);
  });
}

function renderAll() {
  renderTasks();
  renderApprovals();
  renderQueues();
  updateCounts();
}

addTaskForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const title = newTaskInput.value.trim();
  if (!title) return;
  tasks.unshift({ id: `t-${Date.now()}`, title, status: 'Today' });
  newTaskInput.value = '';
  renderAll();
});

resetApprovalsBtn.addEventListener('click', () => {
  approvals = JSON.parse(JSON.stringify(initialApprovals));
  openInfoId = null;
  renderAll();
});

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderComposerMeta() {
  askDrawer.classList.toggle('is-fullscreen', historyFullscreen);
  askDrawerTitle.textContent = historyFullscreen
    ? 'History'
    : (activeScopeTitle ? `Ask · ${activeScopeTitle}` : 'Ask Memory Hub');
  askDrawerKicker.textContent = activeScopeKey
    ? `SCOPED CHAT · ${activeScopeKey}`
    : (historyFullscreen ? 'FULL-SCREEN HISTORY' : 'UNIFIED INPUT ENGINE');
  toggleHistoryBtn.textContent = historyFullscreen ? 'Compact' : 'History';
  clearHistoryBtn.textContent = 'Clear';
  clearHistoryBtn.classList.remove('is-confirm-clear');
  askSubmitBtn.textContent = editTargetId ? 'Save' : 'Send';
  askAttachBtn.disabled = Boolean(editTargetId) || pendingAttachments.length >= 3;

  if (editTargetId) {
    const editingMsg = chatMessages.find((m) => m.id === editTargetId);
    askContextBar.hidden = false;
    askContextLabel.textContent = 'Editing your message';
    askContextText.textContent = editingMsg ? editingMsg.text : '';
  } else if (quoteTarget) {
    askContextBar.hidden = false;
    askContextLabel.textContent = `Replying to ${quoteTarget.role === 'user' ? 'you' : 'the assistant'}`;
    askContextText.textContent = quoteTarget.text;
  } else if (taskAskContext) {
    askContextBar.hidden = false;
    askContextLabel.textContent = 'Asking about task';
    askContextText.textContent = taskAskContext;
  } else {
    askContextBar.hidden = true;
  }

  askAttachmentsEl.hidden = pendingAttachments.length === 0;
  askAttachmentsEl.innerHTML = pendingAttachments
    .map(
      (name, idx) => `
      <span class="ask-file-chip">
        ${escapeHtml(name)}
        <button type="button" class="ask-file-remove" data-remove-file="${idx}" aria-label="Remove ${escapeHtml(name)}">&times;</button>
      </span>
    `
    )
    .join('');

  askAttachmentsEl.querySelectorAll('[data-remove-file]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pendingAttachments.splice(Number(btn.dataset.removeFile), 1);
      renderComposerMeta();
    });
  });
}

function tickLabel(msg) {
  if (msg.status === 'sent') return '<span class="ask-tick" data-state="sent">&#10003; Sent</span>';
  if (msg.status === 'working') return `<span class="ask-tick" data-state="delivered">&#10003;&#10003; Working on it ${msg.elapsed || 1}s</span>`;
  if (msg.status === 'answered') return '<span class="ask-tick" data-state="answered">&#10003;&#10003; Answered</span>';
  if (msg.status === 'failed') return '<span class="ask-tick" data-state="failed">Not answered</span>';
  return '';
}

function renderAskMessages() {
  renderComposerMeta();
  const visibleMessages = activeScopeKey
    ? chatMessages.filter((m) => m.scopeKey === activeScopeKey)
    : chatMessages.filter((m) => !m.scopeKey);
  if (visibleMessages.length === 0) {
    askMessagesEl.innerHTML = activeScopeKey
      ? `<div class="job-meta">Scoped chat (${escapeHtml(activeScopeKey)}) is isolated from general history. Ask a question about ${escapeHtml(activeScopeTitle || activeScopeKey)}.</div>`
      : '<div class="job-meta">Conversation cleared. Ask a question to start a fresh thread.</div>';
    return;
  }
  const lastUserMsg = [...visibleMessages].reverse().find((m) => m.role === 'user');
  askMessagesEl.innerHTML = visibleMessages
    .map((m) => {
      const mine = m.role === 'user';
      const quoteHtml = m.quote ? `<blockquote class="ask-msg-quote">${escapeHtml(m.quote)}</blockquote>` : '';
      const filesHtml = m.files && m.files.length
        ? `<div class="ask-msg-files">${m.files.map((f) => `<span class="ask-file-chip">${escapeHtml(f)}</span>`).join('')}</div>`
        : '';
      const actions = [`<button type="button" class="btn-ghost-xs" data-reply-id="${m.id}">Reply</button>`];
      if (mine && lastUserMsg && lastUserMsg.id === m.id && m.status !== 'working') {
        actions.push(`<button type="button" class="btn-ghost-xs" data-edit-id="${m.id}">Edit</button>`);
      }
      if (mine && m.status === 'failed') {
        actions.push(`<button type="button" class="btn-amber" style="min-height:24px;padding:0 8px;font-size:11.5px;" data-retry-msg="${m.id}">Retry</button>`);
      }
      const editedTag = mine && m.edited ? '<span class="ask-edited-tag">Edited</span>' : '';
      const errHtml = mine && m.status === 'failed' && m.error ? `<div class="ask-msg-err">${escapeHtml(m.error)}</div>` : '';
      return `
        <div class="ask-msg ${mine ? 'ask-msg-user' : 'ask-msg-assistant'}">
          ${quoteHtml}
          <div>${escapeHtml(m.text)}</div>
          ${filesHtml}
          <div class="ask-msg-foot">
            ${actions.join('')}
            ${editedTag}
            ${mine ? tickLabel(m) : ''}
          </div>
          ${errHtml}
        </div>
      `;
    })
    .join('');

  askMessagesEl.querySelectorAll('[data-reply-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = chatMessages.find((m) => m.id === btn.dataset.replyId);
      if (!target) return;
      quoteTarget = target;
      editTargetId = null;
      taskAskContext = null;
      confirmClear = false;
      renderComposerMeta();
      askDrawerInput.focus();
    });
  });

  askMessagesEl.querySelectorAll('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = chatMessages.find((m) => m.id === btn.dataset.editId);
      if (!target) return;
      editTargetId = target.id;
      quoteTarget = null;
      taskAskContext = null;
      confirmClear = false;
      askDrawerInput.value = target.text;
      renderComposerMeta();
      askDrawerInput.focus();
    });
  });

  askMessagesEl.querySelectorAll('[data-retry-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = chatMessages.find((m) => m.id === btn.dataset.retryMsg);
      if (!target) return;
      runSimulatedReply(target);
    });
  });

  askMessagesEl.scrollTop = askMessagesEl.scrollHeight;
}

function runSimulatedReply(userMsg) {
  const engine = askEngineSelect.value;
  const node = askNodeSelect.value;
  const openApprovals = approvals.filter((a) => !a.resolved).length;
  userMsg.status = 'sent';
  userMsg.error = '';
  renderAskMessages();

  setTimeout(() => {
    if (!chatMessages.includes(userMsg)) return;
    userMsg.status = 'working';
    userMsg.elapsed = 1;
    renderAskMessages();
  }, 140);

  setTimeout(() => {
    if (!chatMessages.includes(userMsg)) return;
    userMsg.status = 'answered';
    const fileNote = userMsg.files && userMsg.files.length ? ` Read ${userMsg.files.join(', ')}.` : '';
    const quoteNote = userMsg.quote ? ' Using quoted context.' : '';
    chatMessages.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      scopeKey: userMsg.scopeKey || null,
      text: `[${engine} on ${node}]${quoteNote}${fileNote}${userMsg.scopeKey ? ` [Scope: ${userMsg.scopeKey}]` : ''} You have ${tasks.length} open task(s), ${openApprovals} approval(s) waiting, and ${runningJobs.length} running job(s). Sample response only; no live AI was called.`
    });
    renderAskMessages();
  }, 460);
}

function submitAsk(promptText) {
  confirmClear = false;
  if (editTargetId) {
    const existing = chatMessages.find((m) => m.id === editTargetId);
    editTargetId = null;
    if (existing) {
      existing.text = promptText;
      existing.edited = true;
      runSimulatedReply(existing);
      return;
    }
  }
  const userMsg = {
    id: `u-${Date.now()}`,
    role: 'user',
    scopeKey: activeScopeKey || null,
    text: promptText,
    quote: quoteTarget ? quoteTarget.text : taskAskContext ? `Task: ${taskAskContext}` : '',
    files: [...pendingAttachments],
    status: 'sent',
    edited: false
  };
  quoteTarget = null;
  taskAskContext = null;
  pendingAttachments = [];
  chatMessages.push(userMsg);
  pushLiveEvent('chat.message', `${activeScopeKey ? '[' + activeScopeKey + '] ' : ''}${promptText.slice(0, 60)}`);
  runSimulatedReply(userMsg);
}

function openAskDrawer(prefill = '', openHistory = false) {
  historyFullscreen = Boolean(openHistory);
  confirmClear = false;
  askDrawer.hidden = false;
  askBackdrop.hidden = false;
  if (prefill) {
    askDrawerInput.value = prefill;
  }
  renderAskMessages();
  askDrawerInput.focus();
}

function closeAskDrawer() {
  askDrawer.hidden = true;
  askBackdrop.hidden = true;
  confirmClear = false;
}

openAskBtn.addEventListener('click', () => {
  activeScopeKey = null;
  activeScopeTitle = null;
  const q = askBarInput.value.trim();
  askBarInput.value = '';
  openAskDrawer(q, false);
  if (q) {
    askDrawerInput.value = '';
    submitAsk(q);
  }
});

if (openHistoryBarBtn) {
  openHistoryBarBtn.addEventListener('click', () => {
    activeScopeKey = null;
    activeScopeTitle = null;
    openAskDrawer('', true);
  });
}

toggleHistoryBtn.addEventListener('click', () => {
  historyFullscreen = !historyFullscreen;
  confirmClear = false;
  renderComposerMeta();
});

clearHistoryBtn.addEventListener('click', () => {
  openConfirmModal({
    title: activeScopeKey ? 'Clear scoped chat?' : 'Clear Ask history?',
    message: activeScopeKey
      ? `Remove messages in ${activeScopeTitle || activeScopeKey}? Other chats stay intact.`
      : 'Remove all general Ask history? Tasks, approvals, and scoped chats stay intact.',
    confirmLabel: 'Clear history',
    onConfirm: () => {
      chatMessages = activeScopeKey
        ? chatMessages.filter((m) => m.scopeKey !== activeScopeKey)
        : chatMessages.filter((m) => Boolean(m.scopeKey));
      quoteTarget = null;
      editTargetId = null;
      taskAskContext = null;
      pendingAttachments = [];
      pushLiveEvent('chat.cleared', activeScopeKey ? `Cleared ${activeScopeKey}` : 'Cleared general chat history');
      renderAskMessages();
    },
  });
});

cancelContextBtn.addEventListener('click', () => {
  if (editTargetId) askDrawerInput.value = '';
  quoteTarget = null;
  editTargetId = null;
  taskAskContext = null;
  renderComposerMeta();
  askDrawerInput.focus();
});

askAttachBtn.addEventListener('click', () => {
  if (pendingAttachments.length >= 3) return;
  const next = SAMPLE_FILES.find((f) => !pendingAttachments.includes(f)) || `note-${pendingAttachments.length + 1}.txt`;
  pendingAttachments.push(next);
  renderComposerMeta();
});

askBarInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    openAskBtn.click();
  }
});

closeAskBtn.addEventListener('click', closeAskDrawer);
askBackdrop.addEventListener('click', closeAskDrawer);

askDrawerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = askDrawerInput.value.trim();
  if (!q) return;
  askDrawerInput.value = '';
  submitAsk(q);
});

renderAll();
renderAskMessages();
renderLiveOps();
runFastRead('status');

/* Task history interactive module (5 Dec 2026) */
(function initUniversalContextHub() {
  const tabsEl = document.getElementById('ctx-thread-tabs');
  const goalEl = document.getElementById('ctx-goal-bar');
  const timelineEl = document.getElementById('ctx-timeline');
  const btnsEl = document.getElementById('ctx-surface-btns');
  const pillEl = document.getElementById('ctx-id-pill');
  if (!tabsEl || !goalEl || !timelineEl || !btnsEl) return;

  const SURFACES = ['Telegram', 'Voice Agent', 'Private Apps', 'Antigravity', 'Codex', 'Claude'];
  const THREADS = [
    {
      id: 'ctx_deploy_042',
      label: 'Cloud Deploy (Telegram -> Codex)',
      isolated: false,
      goal: 'Audit mobile navigation across all 32 portfolio sites and deploy verified builds without regressions.',
      turns: [
        { surface: 'Telegram', role: 'user', time: '09:12', text: 'Check why mobile nav hides the last two tabs and prepare a wrapping CSS fix.' },
        { surface: 'Antigravity', role: 'assistant', time: '09:15', text: 'Updated canonical @media (max-width: 640px) wrap rule and staged 14 Cloudflare + 7 Vercel builds.' },
        { surface: 'Codex', role: 'execution', time: '09:19', text: 'Verified 32/32 live sites at 390px (zero overflow). Auth header redacted: Bearer [credential removed].' }
      ]
    },
    {
      id: 'ctx_diligence_019',
      label: 'Research Memo (Voice -> Web App)',
      isolated: false,
      goal: 'Compare unit economics across three battery recycling startups and draft a 1-page summary.',
      turns: [
        { surface: 'Voice Agent', role: 'user', time: '11:04', text: 'Start a quick comparison on battery recycling unit costs while I walk and save it to Research.' },
        { surface: 'Private Apps', role: 'assistant', time: '11:08', text: 'Drafted table in Research Desk and linked 4 verified sources into the shared thread.' }
      ]
    },
    {
      id: 'ctx_health_008',
      label: 'Health Log (Private · Isolated)',
      isolated: true,
      goal: 'Private health check-in (strict channel isolation: never cross-linked into shared threads or coding harnesses).',
      turns: [
        { surface: 'Private Apps', role: 'user', time: '07:30', text: 'Logged morning workout and nutrition check-in inside private Health channel.' }
      ]
    }
  ];

  let activeIdx = 0;

  function render() {
    const th = THREADS[activeIdx];
    pillEl.textContent = th.id;

    tabsEl.innerHTML = THREADS.map((t, idx) => `
      <button type="button" class="ctx-tab ${idx === activeIdx ? 'is-active' : ''}" data-idx="${idx}">
        ${t.label}
      </button>
    `).join('');
    tabsEl.querySelectorAll('.ctx-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeIdx = Number(btn.dataset.idx);
        render();
      });
    });

    goalEl.innerHTML = `
      <span class="ctx-goal-badge ${th.isolated ? 'is-private' : ''}">${th.isolated ? 'PRIVACY ISOLATED' : 'SHARED GOAL'}</span>
      <span>${th.goal}</span>
    `;

    timelineEl.innerHTML = th.turns.map((turn) => `
      <div class="ctx-turn">
        <div class="ctx-turn-meta">
          <span class="ctx-surface-tag">${turn.surface}</span>
          <span class="ctx-role-tag">${turn.role}</span>
          <span class="ctx-time">${turn.time}</span>
        </div>
        <div class="ctx-turn-text">${turn.text}</div>
      </div>
    `).join('');

    btnsEl.innerHTML = SURFACES.map((s) => `
      <button type="button" class="ctx-surface-btn" data-surface="${s}" ${th.isolated ? 'disabled' : ''}>
        + ${s}
      </button>
    `).join('');

    if (th.isolated) {
      btnsEl.innerHTML += '<span class="ctx-blocked-note">Cross-surface handoff blocked by privacy boundary (health/email/public).</span>';
    } else {
      btnsEl.querySelectorAll('.ctx-surface-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const surface = btn.dataset.surface;
          const now = new Date();
          const hh = String(now.getHours()).padStart(2, '0');
          const mm = String(now.getMinutes()).padStart(2, '0');
          th.turns.push({
            surface,
            role: 'execution',
            time: `${hh}:${mm}`,
            text: `Picked up ${th.id} with full prior goal and ${th.turns.length} turns intact. Continuing seamlessly on ${surface} (secrets auto-redacted).`
          });
          render();
        });
      });
    }
  }

  render();
})();

document.getElementById('quick-task-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  const field = form.querySelector('input');
  const title = field.value.trim();
  if (!title) return;
  const build = /\b(build|prototype|implement|deploy)\b/i.test(title);
  const research = /\b(research|compare|investigate|survey)\b/i.test(title);
  const app = form.querySelector('select').value || (build === research ? 'Memory' : build ? 'Build' : 'Research');
  queuedJobs.unshift({ id: crypto.randomUUID(), title, meta: app });
  field.value = '';
  form.querySelector('output').textContent = 'Queued for ' + app + '.';
  renderAll();
});

/* In-app live webpage viewer overlay for linked public portfolio pages */
(function initInAppWebViewer() {
  let activeViewer = null;
  function getViewerUrl(rawHref) {
    if (!rawHref) return null;
    try {
      const u = new URL(rawHref, location.href);
      if (u.protocol !== 'https:') return null;
      const host = u.hostname.toLowerCase();
      if (host === location.hostname.toLowerCase()) return null;
      if (host === 'mohammed-km.in' || host === 'www.mohammed-km.in' || host.endsWith('.mohammed-km.in')) {
        return u.href;
      }
    } catch {}
    return null;
  }
  function closeViewer({ fromPop = false } = {}) {
    if (!activeViewer) return;
    const { el, frame, onKey, onPop, pushed } = activeViewer;
    activeViewer = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('popstate', onPop);
    document.documentElement.classList.remove('mkm-wv-open');
    if (frame) frame.src = 'about:blank';
    el.remove();
    if (!fromPop && pushed && history.state?.hubWebViewer) {
      try { history.back(); } catch {}
    }
  }
  function openViewer(url) {
    let hostLabel = url;
    try { hostLabel = new URL(url).hostname; } catch {}
    if (activeViewer) {
      activeViewer.titleEl.textContent = hostLabel;
      activeViewer.loadingEl.hidden = false;
      activeViewer.extEl.href = url;
      activeViewer.frame.src = url;
      return;
    }
    const el = document.createElement('div');
    el.id = 'mkm-web-viewer';
    el.className = 'mkm-web-viewer';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Live webpage viewer');

    const bar = document.createElement('div');
    bar.className = 'mkm-wv-bar';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'mkm-wv-back';
    backBtn.textContent = 'Back';
    backBtn.addEventListener('click', () => closeViewer());

    const meta = document.createElement('div');
    meta.className = 'mkm-wv-meta';
    const titleEl = document.createElement('div');
    titleEl.className = 'mkm-wv-title';
    titleEl.textContent = hostLabel;
    const loadingEl = document.createElement('div');
    loadingEl.className = 'mkm-wv-loading';
    loadingEl.textContent = 'Loading...';
    meta.append(titleEl, loadingEl);

    const extEl = document.createElement('a');
    extEl.className = 'mkm-wv-ext';
    extEl.href = url;
    extEl.target = '_blank';
    extEl.rel = 'noopener noreferrer';
    extEl.textContent = 'Open in browser';

    bar.append(backBtn, meta, extEl);
    const frame = document.createElement('iframe');
    frame.className = 'mkm-wv-frame';
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.addEventListener('load', () => { loadingEl.hidden = true; });
    el.append(bar, frame);
    document.body.appendChild(el);
    document.documentElement.classList.add('mkm-wv-open');

    let pushed = false;
    try { history.pushState({ ...(history.state || {}), hubWebViewer: true }, ''); pushed = true; } catch {}
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); closeViewer(); } };
    const onPop = () => closeViewer({ fromPop: true });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('popstate', onPop);
    activeViewer = { el, frame, titleEl, loadingEl, extEl, onKey, onPop, pushed };
    frame.src = url;
  }
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (event.target?.closest?.('#mkm-web-viewer') || event.target?.closest?.('.mkm-topbar')) return;
    const a = event.target?.closest?.('a[href]');
    if (!a) return;
    const viewerUrl = getViewerUrl(a.getAttribute('href'));
    if (!viewerUrl) return;
    event.preventDefault();
    openViewer(viewerUrl);
  }, true);
})();
