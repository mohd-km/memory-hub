import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { bindComposer, button, callbackControl, confirmModal, loadLocal, node, request, saveLocal } from './workspace-ui.js';
import './library.css';

import { askDocument, resolveDocument } from '../../src/library-model.js';

export function mountLibrary(home, page, { onOpenChat } = {}) {
  let generation = 0;
  let active;
  const label = name => name === 'documents' ? 'Documents' : 'Projects';
  const url = (name, id) => '#' + name + (id ? '/' + encodeURIComponent(id) : '');
  const cacheKey = name => 'library:' + name;

  function link(text, href) {
    const element = node('a', text);
    element.href = href;
    return element;
  }

  async function render() {
    const version = ++generation;
    const match = /^#(documents|projects)(?:\/(new|[a-f0-9-]{36}))?$/.exec(location.hash);
    const recordOpen = Boolean(match && match[2]);
    home.hidden = !!match;
    page.hidden = !match;
    for (const control of document.querySelectorAll('[data-hub-control]')) {
      control.hidden = recordOpen;
    }
    if (recordOpen) {
      for (const dialog of document.querySelectorAll('dialog[data-hub-dialog]')) {
        if (dialog.open) dialog.close();
      }
    }
    if (!match) { active = undefined; page.replaceChildren(); return; }
    const [, name, id] = match;
    page.dataset.library = name;
    const heading = node('h1', label(name));
    const status = node('p', 'Loading…');
    status.setAttribute('role', 'status');
    page.replaceChildren(link(id ? label(name) : 'Back to Today', id ? url(name) : '#'), heading, status);
    let rows;
    let offline = false;
    try {
      rows = await request('library/' + name);
    } catch (error) {
      rows = loadLocal(localStorage, cacheKey(name), []);
      offline = true;
    }
    if (version !== generation) return;
    if (!offline) saveLocal(localStorage, cacheKey(name), rows);
    status.textContent = offline ? 'Offline copy. You can read and ask questions. Save drafts when the app reconnects.' : '';
    const row = rows.find(item => item.id === id);
    if (!id) {
      showList(name, rows, status, offline, version);
      return;
    }
    if (!row && id !== 'new') {
      status.textContent = offline ? 'This record has no cached copy.' : 'Record not found.';
      return;
    }
    active = { name, id };
    heading.textContent = row?.title || (name === 'documents' ? 'New document' : 'New project');
    if (row) showReader(name, row);
    showEditor(name, row, id, status);
  }

  function showList(name, rows, status, offline, version) {
    const find = node('form');
    const query = node('input');
    query.type = 'search';
    query.required = true;
    query.setAttribute('aria-label', 'Find by title, slug, or ID');
    const submit = node('button', 'Open');
    find.append(query, submit);
    find.addEventListener('submit', event => {
      event.preventDefault();
      try {
        const match = resolveDocument(rows, query.value);
        if (!match) throw new Error('No matching record.');
        location.hash = url(name, match.id);
      } catch (error) {
        status.textContent = error.message;
      }
    });
    const list = node('ul');
    for (const row of rows) {
      const item = node('li');
      item.append(link(row.title, url(name, row.id)));
      list.append(item);
    }
    const toolbar = node('div');
    toolbar.className = 'library-nav';
    toolbar.append(link(name === 'documents' ? 'New document' : 'New project', url(name, 'new')));
    if (name === 'projects') {
      const viewModeKey = 'mkm-projects-view-mode';
      let viewMode = loadLocal(localStorage, viewModeKey, 'grid') === 'list' ? 'list' : 'grid';
      const applyViewMode = () => {
        list.dataset.viewMode = viewMode;
        list.className = viewMode === 'grid' ? 'projects-view-grid' : 'projects-view-list';
        toggleBtn.textContent = viewMode === 'grid' ? 'List view' : 'Grid view';
        toggleBtn.setAttribute('aria-pressed', String(viewMode === 'list'));
      };
      const toggleBtn = button('List view', () => {
        viewMode = viewMode === 'grid' ? 'list' : 'grid';
        saveLocal(localStorage, viewModeKey, viewMode);
        applyViewMode();
      });
      toggleBtn.className = 'button secondary';
      toggleBtn.setAttribute('aria-label', 'Toggle projects Grid or List view');
      applyViewMode();
      toolbar.append(toggleBtn);
    }
    page.append(toolbar, find);
    page.append(rows.length ? list : node('p', 'No records yet.'));
    if (name === 'projects') showNotionProjects(offline, version);
  }

  function showNotionProjects(offline, version) {
    const key = 'library:notion-projects';
    const cache = loadLocal(localStorage, key, null);
    const section = node('section');
    const syncStatus = node('p');
    syncStatus.setAttribute('role', 'status');
    const results = node('ul');
    const control = button('Sync Notion projects', sync);
    control.hidden = offline;
    section.append(node('h2', 'Notion projects'), control, results, syncStatus);

    function show(projects) {
      results.replaceChildren(...projects.map(project =>
        node('li', project.status ? `${project.title} (${project.status})` : project.title)));
      syncStatus.textContent = projects.length ? '' : 'No Notion projects found.';
    }

    async function sync() {
      if (control.disabled) return;
      control.disabled = true;
      syncStatus.textContent = 'Syncing…';
      try {
        const projects = await request('library/notion', 'POST', {});
        saveLocal(localStorage, key, { updatedAt: Date.now(), projects });
        show(projects);
        if (projects.length) syncStatus.textContent = 'Notion projects synced.';
      } catch {
        syncStatus.textContent = results.children.length
          ? 'Could not refresh Notion. Showing the saved copy.'
          : 'Could not sync Notion projects.';
      } finally {
        control.disabled = false;
      }
    }

    if (Array.isArray(cache?.projects)) {
      show(cache.projects);
      if (offline) syncStatus.textContent = 'Showing the saved Notion projects.';
      page.append(section);
    }
    if (!offline) {
      request('library/notion').then(({ enabled }) => {
        if (version !== generation) return;
        control.hidden = !enabled;
        if (!enabled) return;
        if (!section.isConnected) page.append(section);
        if (!cache || Date.now() - cache.updatedAt >= 15 * 60 * 1000) void sync();
      }).catch(() => { control.hidden = true; });
    }
  }

  function showReader(name, row) {
    const article = node('article');
    article.className = 'library-article';
    article.innerHTML = DOMPurify.sanitize(marked.parse(row.markdown), {
      FORBID_TAGS: ['img', 'video', 'audio', 'source', 'form', 'style'],
    });
    const form = node('form');
    const prompt = node('textarea');
    prompt.setAttribute('aria-label', 'Ask about this record');
    prompt.placeholder = 'Ask about this record';
    prompt.maxLength = 400;
    prompt.required = true;
    const ask = node('button', 'Ask');
    ask.className = 'button primary';
    const answers = node('div');
    answers.setAttribute('aria-live', 'polite');
    bindComposer(prompt, form, 'library:' + row.id);
    form.append(prompt, ask);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const passages = askDocument(row.markdown, prompt.value);
      answers.replaceChildren(...(passages.length ? passages.map(text => node('blockquote', text)) :
        [node('p', 'No matching passage. Try a word used in the record.')]));
    });
    const scopeKey = (name === 'documents' ? 'document:' : 'project:') + row.id;
    const scopedChatButton = onOpenChat
      ? button(name === 'documents' ? 'Scoped document chat' : 'Scoped project chat', () => {
        onOpenChat(scopeKey, { scopeKey, scopeTitle: row.title });
      })
      : null;
    page.append(
      callbackControl(name === 'documents' ? 'document' : 'project', row.id),
      ...(scopedChatButton ? [scopedChatButton] : []),
      article,
      form,
      answers,
    );
  }

  function showEditor(name, row, id, status) {
    const details = node('details');
    details.open = !row;
    const form = node('form');
    const title = node('input');
    const markdown = node('textarea');
    title.setAttribute('aria-label', 'Title');
    title.maxLength = 120;
    title.required = true;
    markdown.setAttribute('aria-label', 'Markdown');
    markdown.rows = 10;
    markdown.maxLength = 50_000;
    const key = 'library-draft:' + name + ':' + id;
    const draft = loadLocal(localStorage, key, {
      title: row?.title ?? '', markdown: row?.markdown ?? '', revision: row?.revision,
    });
    title.value = draft.title;
    markdown.value = draft.markdown;
    for (const input of [title, markdown]) input.addEventListener('input', () => {
      if (!saveLocal(localStorage, key, { title: title.value, markdown: markdown.value, revision: draft.revision })) {
        status.textContent = 'Browser storage is full. Keep this page open to preserve your draft.';
      }
    });
    const save = node('button', 'Save');
    save.className = 'button primary';
    const reload = button('Discard draft', async () => {
      const ok = await confirmModal({
        title: 'Discard draft?',
        message: 'Discard this browser draft? Unsaved edits in this tab will be lost.',
        confirmLabel: 'Discard draft',
        danger: true,
      });
      if (!ok) return;
      saveLocal(localStorage, key, null);
      void render();
    });
    form.append(title, markdown, save, reload);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      status.textContent = 'Saving…';
      try {
        const saved = await request('library/' + name + (row ? '/' + id : ''), row ? 'PATCH' : 'POST',
          { title: title.value, markdown: markdown.value, revision: draft.revision });
        const cached = loadLocal(localStorage, cacheKey(name), []);
        saveLocal(localStorage, cacheKey(name), [...cached.filter(item => item.id !== saved.id), saved]);
        saveLocal(localStorage, key, null);
        if (active?.name !== name || active?.id !== id) return;
        if (row) await render();
        else location.hash = url(name, saved.id);
      } catch (error) {
        status.textContent = error.status ? error.message : 'Save could not reach the app. Your draft stays on this device.';
      } finally {
        save.disabled = false;
      }
    });
    details.append(node('summary', row ? 'Modify' : 'Write'), form);
    page.append(details);
  }

  window.addEventListener('hashchange', render);
  window.addEventListener('online', () => { if (!active && !page.hidden) void render(); });
  void render();
}
