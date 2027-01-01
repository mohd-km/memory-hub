import { askDocument, resolveDocument } from './library-model.js';
import { openIdeas } from './recommendations.js';
import { PILLARS, setAutonomy, setPillar } from './workspace-model.js';

const seed = {
  documents: [
    { id: 'seed-library-guide', title: 'Seed library guide', markdown: '# Seed library guide\n\nReturn dry seeds in labelled paper envelopes. Add the plant name and harvest month.\n\nThe library opens on Saturdays. Leave the envelopes in the marked tray.' },
    { id: 'workshop-plan', title: 'Workshop plan', markdown: '# Workshop plan\n\nBring spare fabric and scissors to the repair workshop.\n\nSet up a cutting table and a quiet area for demonstrations.' },
  ],
  projects: [
    { title: 'Community seed library', summary: 'Set up a small shelf for neighbours to share seeds.', status: 'In progress', pillars: ['memory', 'research', 'build', 'network', 'operations'], autonomy: 'manual' },
    { title: 'Repair workshop', summary: 'Draft a plan for a Saturday session on clothing repairs.', status: 'Planning', pillars: ['memory', 'operations'], autonomy: 'auto' },
  ],
};
const key = 'sample-memory-workspace';
const viewModeKey = 'mkm-projects-view-mode';
const councilCitizens = [
  { id: 'auto', label: 'Auto', worldview: 'Routes automatically to the right specialist or convenes two or three assistants when cross-domain trade-offs appear.', lessons: 12, tone: 'Balanced' },
  { id: 'memory', label: '@Memory', worldview: 'Guards continuity, canonical files, and clean cross-surface state across workspace tabs.', lessons: 9, tone: 'Direct' },
  { id: 'research', label: '@Research', worldview: 'First-principles evidence, primary sources, and explicit uncertainty bounds.', lessons: 14, tone: 'Analytical' },
  { id: 'build', label: '@Build', worldview: 'Radical simplicity, clean main-only deploys, and verified readback.', lessons: 16, tone: 'Pragmatic' },
  { id: 'operations', label: '@Operations', worldview: 'Protect downside, verify schedules, keep personal admin organized, and reduce daily friction.', lessons: 7, tone: 'Crisp' },
  { id: 'network', label: '@Network', worldview: 'High-trust relationships, warm intros, and human writing with zero fluff.', lessons: 8, tone: 'Warm' },
  { id: 'health', label: '@Health', worldview: 'Actionable exercise, nutrition, and recovery habits grounded in daily trends.', lessons: 6, tone: 'Calm' },
];
const modeFilters = {
  memory: [
    { id: 'all', label: 'All', count: 5 },
    { id: 'tasks', label: 'Tasks', count: 3 },
    { id: 'notes', label: 'Notes', count: 2 },
    { id: 'archive', label: 'Archive', count: 0 },
  ],
  research: [
    { id: 'all', label: 'All', count: 2 },
    { id: 'reports', label: 'Reports', count: 2 },
    { id: 'drafts', label: 'Drafts', count: 0 },
  ],
  build: [
    { id: 'all', label: 'All', count: 2 },
    { id: 'active', label: 'Active', count: 2 },
    { id: 'blocked', label: 'Blocked', count: 0 },
  ],
  operations: [
    { id: 'all', label: 'All', count: 4 },
    { id: 'personal', label: 'Personal', count: 2 },
    { id: 'finance', label: 'Bills', count: 2 },
    { id: 'travel', label: 'Travel', count: 0 },
  ],
  network: [
    { id: 'all', label: 'All', count: 2 },
    { id: 'followups', label: 'Follow-ups', count: 2 },
    { id: 'archived', label: 'Archived', count: 0 },
  ],
};
function initial() {
  try { return JSON.parse(localStorage.getItem(key)) || structuredClone(seed); }
  catch { return structuredClone(seed); }
}
const state = initial();
let projectViewMode = (() => {
  try { return localStorage.getItem(viewModeKey) === 'list' ? 'list' : 'grid'; }
  catch { return 'grid'; }
})();
let activeModeTab = 'memory';
let activeFilterId = 'all';
let selectedCitizen = 'auto';
let showGroupInfo = false;
let councilMessages = [
  { from: 'Council (Auto)', text: 'Choose an assistant or pick Auto to let the app decide who can help.' },
];
const workspace = document.getElementById('sample-workspace');
const library = workspace.querySelector('#sample-library');
const controls = [...workspace.querySelectorAll('[data-workspace-view]')];
const modeTabs = [...workspace.querySelectorAll('[data-mode-tab]')];
const modeFilterRow = workspace.querySelector('#mode-filter-row');
const viewToggleBtn = workspace.querySelector('#projects-view-toggle');

function renderModeFilters() {
  if (!modeFilterRow) return;
  const raw = modeFilters[activeModeTab] || [];
  const visible = raw.filter(item => item.count > 0);
  modeFilterRow.replaceChildren();
  for (const item of visible) {
    const pill = button(`${item.label} (${item.count})`, () => {
      activeFilterId = item.id;
      renderModeFilters();
    });
    pill.className = `mode-filter-pill${activeFilterId === item.id ? ' is-active' : ''}`;
    pill.setAttribute('aria-pressed', String(activeFilterId === item.id));
    modeFilterRow.append(pill);
  }
  const hiddenCount = raw.length - visible.length;
  if (activeModeTab === 'operations') {
    const note = element('span', 'Personal items live under Operations · empty filters hidden');
    note.className = 'mode-subgroup-note';
    modeFilterRow.append(note);
  } else if (hiddenCount > 0) {
    const note = element('span', `${hiddenCount} empty filter hidden`);
    note.className = 'mode-subgroup-note';
    modeFilterRow.append(note);
  }
}
renderModeFilters();

function syncViewToggleBtn() {
  if (!viewToggleBtn) return;
  viewToggleBtn.textContent = projectViewMode === 'grid' ? 'List view' : 'Grid view';
  viewToggleBtn.setAttribute('aria-pressed', String(projectViewMode === 'list'));
}
if (viewToggleBtn) {
  syncViewToggleBtn();
  viewToggleBtn.addEventListener('click', () => {
    projectViewMode = projectViewMode === 'grid' ? 'list' : 'grid';
    try { localStorage.setItem(viewModeKey, projectViewMode); } catch {}
    syncViewToggleBtn();
    if (view !== 'projects') view = 'projects';
    draw();
  });
}
for (const tab of modeTabs) {
  tab.addEventListener('click', () => {
    activeModeTab = tab.dataset.modeTab || 'memory';
    activeFilterId = 'all';
    modeTabs.forEach(btn => {
      const on = btn === tab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
    const addr = document.querySelector('.window-address span:last-child');
    if (addr) addr.textContent = `hub.local / ${activeModeTab}`;
    renderModeFilters();
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, run) {
  const node = element('button', label);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}
function save() {
  try { localStorage.setItem(key, JSON.stringify(state)); return true; }
  catch { return false; }
}

let view = 'tasks';
let active = null;
let mode = 'Ask';

function showReader(doc) {
  active = doc;
  mode = 'Ask';
  draw();
}

function draw() {
  library.replaceChildren();
  library.hidden = view === 'tasks';
  workspace.dataset.view = view;
  controls.forEach(control => control.setAttribute('aria-pressed', String(control.dataset.workspaceView === view)));
  const existingPill = workspace.querySelector('.hub-autohide-pill');
  if (view === 'tasks') {
    existingPill?.remove();
    return;
  }
  if (!existingPill) {
    const pill = element('span', 'Hub auto-hidden · Focus mode');
    pill.className = 'hub-autohide-pill';
    workspace.querySelector('#sample-navigation')?.append(pill);
  }

  if (view === 'council') {
    const head = element('div');
    head.className = 'reader-actions';
    const title = element('h3', 'Team chat');
    const infoBtn = button(showGroupInfo ? 'Hide Group Info' : 'Group Info', () => {
      showGroupInfo = !showGroupInfo;
      draw();
    });
    infoBtn.setAttribute('aria-pressed', String(showGroupInfo));
    const reflectBtn = button('Reflect now', () => {
      councilMessages.push({
        from: 'Nightly Reflection',
        text: 'Saved two lessons for future projects.',
      });
      draw();
    });
    head.append(infoBtn, reflectBtn);

    const pills = element('div');
    pills.className = 'council-pills';
    for (const c of councilCitizens) {
      const p = button(c.label, () => { selectedCitizen = c.id; draw(); });
      p.setAttribute('aria-pressed', String(selectedCitizen === c.id));
      pills.append(p);
    }

    library.append(title, head, pills);

    if (showGroupInfo) {
      const infoCard = element('div');
      infoCard.className = 'council-group-info';
      const activeCitizen = councilCitizens.find(c => c.id === selectedCitizen) || councilCitizens[0];
      infoCard.append(
        element('h4', `${activeCitizen.label} · Worldview & Persona Tuning`),
        element('p', activeCitizen.worldview),
        element('p', `Saved lessons: ${activeCitizen.lessons} · Current tone: ${activeCitizen.tone} · Local backup synced`),
      );
      const toneBar = element('div');
      toneBar.className = 'reader-actions';
      for (const tone of ['Direct', 'Analytical', 'Balanced', 'Calm']) {
        const tBtn = button(`Tone: ${tone}`, () => {
          activeCitizen.tone = tone;
          draw();
        });
        tBtn.setAttribute('aria-pressed', String(activeCitizen.tone === tone));
        toneBar.append(tBtn);
      }
      infoCard.append(toneBar);
      library.append(infoCard);
    }

    const thread = element('ul');
    thread.className = 'council-thread';
    for (const msg of councilMessages) {
      const item = element('li');
      const who = element('strong', msg.from + ': ');
      item.append(who, document.createTextNode(msg.text));
      thread.append(item);
    }

    const form = element('form');
    const input = element('input');
    input.placeholder = `Message ${selectedCitizen === 'auto' ? 'Council (Auto)' : '@' + selectedCitizen}...`;
    input.setAttribute('aria-label', 'Team chat message');
    input.required = true;
    const send = element('button', 'Send to Council');
    send.type = 'submit';
    form.append(input, send);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const citizen = councilCitizens.find(c => c.id === selectedCitizen) || councilCitizens[0];
      councilMessages.push({ from: 'You', text });
      councilMessages.push({
        from: `${citizen.label} (${citizen.tone})`,
        text: `Saved in ${activeModeTab} and shared with Discord. The next step is queued.`,
      });
      draw();
    });

    library.append(thread, form);
    return;
  }

  if (view === 'projects') {
    const list = element('ul');
    list.className = projectViewMode === 'grid' ? 'projects-grid-view' : 'projects-list-view';
    list.dataset.viewMode = projectViewMode;
    for (const project of state.projects) {
      const row = element('li');
      const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
      const scopedBtn = button('Scoped project chat', () => {
        window.dispatchEvent(new CustomEvent('memory:open-scoped-chat', {
          detail: { scopeKey: 'project:' + slug, scopeTitle: project.title },
        }));
      });
      if (!Array.isArray(project.pillars) || !project.pillars.length) project.pillars = [...PILLARS];
      if (project.autonomy !== 'auto') project.autonomy = 'manual';
      const index = state.projects.indexOf(project);
      const asWorkspace = () => ({ projects: state.projects.map((p, i) => ({ ...p, id: 'p' + i })), notes: [], tasks: [] });
      const note = element('output');
      note.setAttribute('role', 'status');
      const chips = element('div');
      chips.className = 'pillar-chips';
      chips.setAttribute('aria-label', 'Functions for ' + project.title);
      for (const pillar of PILLARS) {
        const on = project.pillars.includes(pillar);
        const chip = button(pillar[0].toUpperCase() + pillar.slice(1), () => {
          try {
            const { project: next } = setPillar(asWorkspace(), 'p' + index, pillar, !on);
            project.pillars = next.pillars;
            save();
            draw();
          } catch (error) {
            note.textContent = error.message;
          }
        });
        chip.setAttribute('aria-pressed', String(on));
        chips.append(chip);
      }
      const autonomyBtn = button('Autonomy: ' + (project.autonomy === 'auto' ? 'Auto' : 'Manual'), () => {
        project.autonomy = setAutonomy(asWorkspace(), 'p' + index, project.autonomy === 'auto' ? 'manual' : 'auto').project.autonomy;
        save();
        draw();
      });
      autonomyBtn.setAttribute('aria-pressed', String(project.autonomy === 'auto'));
      autonomyBtn.title = 'Background agents only run on projects set to Auto';
      const meta = element('div');
      meta.className = 'reader-actions';
      meta.append(element('span', project.status), scopedBtn, autonomyBtn);
      row.append(element('h4', project.title), element('p', project.summary), chips, meta, note);
      list.append(row);
    }
    const form = element('form');
    const title = element('input');
    title.placeholder = 'Project title';
    title.setAttribute('aria-label', 'Project title');
    title.maxLength = 100;
    title.required = true;
    const add = element('button', 'Add project');
    add.type = 'submit';
    form.append(title, add);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!title.value.trim()) return;
      state.projects.push({ title: title.value.trim(), summary: 'New project', status: 'Planning', pillars: [...PILLARS], autonomy: 'manual' });
      save();
      draw();
    });
    library.append(element('h3', 'Projects'), form, list);
    return;
  }

  if (!active) {
    const title = element('h3', 'Documents');
    const form = element('form');
    const query = element('input');
    query.setAttribute('aria-label', 'Document title or ID');
    query.placeholder = 'Document title or ID';
    query.required = true;
    const status = element('p');
    status.setAttribute('role', 'status');
    form.append(query, element('button', 'Open document'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      try {
        const match = resolveDocument(state.documents, query.value);
        if (match) showReader(match);
        else status.textContent = 'No document matches that title or ID.';
      } catch (error) { status.textContent = error.message; }
    });
    const list = element('ul');
    for (const doc of state.documents) {
      const row = element('li');
      row.append(button(doc.title, () => showReader(doc)));
      list.append(row);
    }
    library.append(title, form, list, status);
    return;
  }

  const doc = active;
  const actionBar = element('div');
  actionBar.className = 'reader-actions';
  actionBar.append(button('Back to Library', () => { active = null; draw(); }));
  for (const label of ['Ask', 'Modify']) {
    const control = button(label, () => { mode = label; draw(); });
    control.setAttribute('aria-pressed', String(mode === label));
    actionBar.append(control);
  }
  actionBar.append(button('Scoped document chat', () => {
    window.dispatchEvent(new CustomEvent('memory:open-scoped-chat', {
      detail: { scopeKey: 'document:' + doc.id, scopeTitle: doc.title },
    }));
  }));
  const status = element('p');
  status.setAttribute('role', 'status');
  library.append(element('h3', doc.title), actionBar);
  if (mode === 'Ask') {
    const article = element('article');
    for (const paragraph of doc.markdown.split(/\n\s*\n/)) {
      if (!paragraph.startsWith('# ')) article.append(element('p', paragraph));
    }
    const form = element('form');
    const query = element('input');
    query.placeholder = 'Ask about this document';
    query.setAttribute('aria-label', 'Question about this document');
    query.required = true;
    form.append(query, element('button', 'Ask document'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const passages = askDocument(doc.markdown, query.value);
      status.textContent = passages.length ? passages.join('\n\n') : 'No matching passage in this document.';
    });
    library.append(article, form);
  } else {
    const form = element('form');
    const edit = element('textarea');
    edit.setAttribute('aria-label', 'Document draft');
    edit.value = doc.markdown;
    edit.maxLength = 24000;
    edit.required = true;
    const discard = button('Discard draft', () => {
      window.dispatchEvent(new CustomEvent('memory:confirm-action', {
        detail: {
          title: 'Discard draft?',
          message: 'Revert unsaved edits in this document draft?',
          confirmLabel: 'Discard draft',
          onConfirm: () => {
            edit.value = doc.markdown;
            status.textContent = 'Draft reverted.';
          },
        },
      }));
    });
    form.append(edit, element('button', 'Save document'), discard);
    form.addEventListener('submit', event => {
      event.preventDefault();
      doc.markdown = edit.value;
      status.textContent = save() ? 'Saved on this device.' : 'Saved for this visit.';
    });
    library.append(form);
  }
  status.className = 'reader-status';
  library.append(status);
}

for (const control of controls) {
  control.addEventListener('click', () => { view = control.dataset.workspaceView; active = null; draw(); });
}

workspace.querySelector('#memory-ideas').addEventListener('click', () => {
  openIdeas('memory', () => [
    ...state.projects,
    ...Array.from(workspace.querySelectorAll('#tasks-list .task-title'), item => ({ title: item.textContent })),
  ], prompt => {
    if (prompt.startsWith('Outline a small project')) {
      view = 'projects';
      draw();
      const title = library.querySelector('input');
      title.value = prompt;
      title.focus();
      return;
    }
    view = 'tasks';
    draw();
    const input = workspace.querySelector('#new-task-input');
    input.value = prompt;
    input.focus();
  });
});
draw();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/demo-library-offline.js').catch(() => {});
}
