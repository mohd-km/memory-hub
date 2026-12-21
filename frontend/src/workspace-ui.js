import './workspace-ui.css';

const icon = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6m-5 3h4m-5-6c0-2-3-3-3-7a6 6 0 0 1 12 0c0 4-3 5-3 7"/></svg>';
const transitions = {
  Waiting: ['Queued'],
  Queued: ['Waiting', 'Running'],
  Running: ['Waiting', 'Failed', 'Done'],
  Failed: ['Queued', 'Done'],
};
const names = { memory: 'Memory', build: 'Build', research: 'Research' };

export const node = (tag, text) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
};

export function button(text, activate) {
  const element = node('button', text);
  element.type = 'button';
  element.className = 'workspace-button';
  element.addEventListener('click', activate);
  return element;
}

export async function request(path, method = 'GET', body) {
  const response = await fetch('/api/' + path, method === 'GET' ? {} : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

export function loadLocal(store, key, fallback) {
  try {
    return JSON.parse(store.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveLocal(store, key, value) {
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    return false;
  }
  return true;
}

export function setComposerText(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export function bindComposer(input, form, scope) {
  const key = scope && 'composer:' + scope;
  if (key) {
    input.value = loadLocal(sessionStorage, key, input.value);
    input.addEventListener('input', () => saveLocal(sessionStorage, key, input.value));
  }
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.repeat ||
        event.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey || event.metaKey || matchMedia('(hover: hover) and (pointer: fine)').matches) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
}

function panel(title) {
  const dialog = node('dialog');
  dialog.className = 'workspace-dialog';
  dialog.setAttribute('aria-label', title);
  const close = button('Close', () => dialog.close());
  const heading = node('header');
  heading.append(node('h2', title), close);
  const body = node('div');
  dialog.append(heading, body);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  return { dialog, body };
}

export function confirmModal({
  title = 'Confirm action',
  message = 'Are you sure you want to continue?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
} = {}) {
  return new Promise(resolve => {
    const dialog = node('dialog');
    dialog.className = 'workspace-dialog confirm-dialog';
    dialog.setAttribute('aria-label', title);
    const heading = node('header');
    heading.append(node('h2', title));
    const body = node('p', message);
    const actions = node('div');
    actions.className = 'confirm-actions';
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const cancel = button(cancelLabel, () => finish(false));
    const confirm = button(confirmLabel, () => finish(true));
    if (danger) confirm.classList.add('danger');
    actions.append(cancel, confirm);
    dialog.append(heading, body, actions);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog) finish(false);
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (!settled) finish(false);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    confirm.focus();
  });
}

export function ideaButton(choose) {
  const control = button('Ideas', () => {
    const { dialog, body } = panel('Ideas');
    const status = node('p');
    status.setAttribute('role', 'status');
    const list = node('ul');
    let revision;
    let busy = false;
    const refill = button('Get five more', () => fill(true));
    body.append(list, refill, status);
    async function fill(next = false, consumedId) {
      if (busy) return;
      busy = refill.disabled = true;
      status.textContent = 'Loading ideas…';
      try {
        const { batch, revision: current } = await request('local/ideas', next ? 'POST' : 'GET', { revision, id: consumedId });
        revision = current;
        list.replaceChildren(...batch.map(item => {
          const row = node('li');
          row.append(button(item.title, async () => {
            if (await fill(true, item.id)) { dialog.close(); choose(item.prompt); }
          }), button('Dismiss', () => fill(true, item.id)));
          return row;
        }));
        status.textContent = batch.length ? '' : 'All ideas have been shown.';
        refill.hidden = !batch.length;
        return true;
      } catch (error) {
        status.textContent = error.message || 'Ideas are unavailable.';
      } finally {
        busy = refill.disabled = false;
      }
    }
    void fill();
  });
  control.innerHTML = icon + '<span>Ideas</span>';
  control.title = 'Suggested ideas';
  return control;
}

export function callbackControl(surface, subjectId) {
  const container = node('span');
  container.className = 'workspace-actions';
  const status = node('span');
  status.setAttribute('role', 'status');
  const control = button('Call me', async () => {
    control.disabled = true;
    try {
      const result = await request('local/callback', 'POST', { surface, subjectId });
      status.textContent = {
        queued: result.accepted ? 'Callback queued.' : 'Callback already queued.',
        claimed: 'Callback claimed. It cannot be retried.',
        submitted: 'Callback already submitted.',
        uncertain: 'Outcome uncertain. This callback cannot be retried.',
        simulated: 'Demo callback recorded. No call was placed.',
      }[result.status];
    } catch (error) {
      status.textContent = error.message || 'Callback request unavailable.';
      control.disabled = false;
    }
  });
  control.hidden = true;
  request('local').then(info => { control.hidden = !info.callback; }).catch(() => {});
  container.append(control, status);
  return container;
}

export function hubButton(app, openDraft) {
  const control = button('Local Hub', () => {
    const { dialog, body } = panel('Local Hub');
    dialog.dataset.hubDialog = 'true';
    const form = node('form');
    const title = node('input');
    title.setAttribute('aria-label', 'Task title');
    title.placeholder = 'Add a quick task';
    title.required = true;
    title.maxLength = 180;
    const target = node('select');
    target.setAttribute('aria-label', 'Destination');
    for (const [value, label] of [['', 'Auto route'], ...Object.entries(names)]) {
      const option = node('option', label);
      option.value = value;
      target.append(option);
    }
    const add = node('button', 'Route task');
    add.className = 'workspace-button';
    const wait = node('label');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    wait.append(checkbox, ' Start in Waiting');
    form.append(title, target, wait, add);
    const status = node('p');
    status.setAttribute('role', 'status');
    const groups = node('div');
    body.append(form, status, groups);

    async function load() {
      const tasks = await request('local/tasks');
      groups.replaceChildren(...Object.entries(transitions).map(([state, choices]) => {
        const section = node('section');
        const items = tasks.filter(task => task.status === state);
        section.append(node('h3', state + ' (' + items.length + ')'));
        if (!items.length) return section;
        const list = node('ul');
        for (const task of items) {
          const row = node('li', task.title + ' · ' + names[task.target] + ' ');
          if (task.target === app) {
            row.append(button('Open draft', () => {
              dialog.close();
              openDraft(task.title);
            }));
            for (const choice of choices) row.append(button(choice, async event => {
              event.currentTarget.disabled = true;
              try {
                await request('local/tasks/' + task.id, 'PATCH', { version: task.version, status: choice });
                await load();
              } catch (error) {
                status.textContent = error.message;
                await refresh();
              }
            }));
          }
          list.append(row);
        }
        section.append(list);
        return section;
      }));
    }

    async function refresh() {
      try { await load(); }
      catch (error) { status.textContent = error.message || 'Local Hub is unavailable.'; }
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (add.disabled) return;
      add.disabled = true;
      status.textContent = '';
      try {
        await request('local/tasks', 'POST', { title: title.value, target: target.value || undefined, waiting: checkbox.checked });
        title.value = '';
        await load();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        add.disabled = false;
      }
    });
    status.before(button('Refresh', refresh));
    request('local').then(info => {
      if (info.shared || info.demo) return;
      target.replaceChildren();
      const option = node('option', names[app]);
      option.value = app;
      target.append(option);
    }).catch(() => {});
    void refresh();
  });
  control.dataset.hubControl = 'true';
  return control;
}
