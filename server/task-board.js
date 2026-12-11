import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { localDirectory, publish, read, records } from './local-files.js';

export const taskApps = ['memory', 'build', 'research'];
const transitions = {
  Waiting: ['Queued'],
  Queued: ['Waiting', 'Running'],
  Running: ['Waiting', 'Failed', 'Done'],
  Failed: ['Queued', 'Done'],
  Done: [],
};
const fail = (status, message) => Object.assign(new Error(message), { status });

export function routeTask(title) {
  const build = /\b(build|implement|fix|debug|refactor|deploy)\b/i.test(title);
  const research = /\b(research|compare|investigate|survey|study)\b/i.test(title);
  return build === research ? 'memory' : build ? 'build' : 'research';
}

export function createTaskBoard(directory) {
  const folder = localDirectory(directory, 'tasks');
  const firstVersion = /^[a-f0-9-]{36}\.0\.json$/;
  const file = (id, version) => join(folder, id + '.' + version + '.json');

  function latest(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw fail(404, 'Task not found.');
    let task = read(file(id, 0));
    if (!task) throw fail(404, 'Task not found.');
    while (true) {
      const next = read(file(id, task.version + 1));
      if (!next) return task;
      task = next;
    }
  }

  return {
    list() {
      return records(folder, firstVersion).map(name => latest(name.slice(0, 36)))
        .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    },
    add(source, { title, target, waiting }) {
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 180) throw fail(400, 'Enter a task of up to 180 characters.');
      if (target !== undefined && !taskApps.includes(target)) throw fail(400, 'Choose a destination.');
      if (waiting !== undefined && typeof waiting !== 'boolean') throw fail(400, 'Choose a valid initial status.');
      const task = { id: randomUUID(), title: title.trim(), source, target: target ?? routeTask(title),
        status: waiting ? 'Waiting' : 'Queued', createdAt: Date.now(), version: 0 };
      if (!publish(file(task.id, 0), task)) throw fail(409, 'Task ID already exists.');
      return task;
    },
    update(app, id, { status, version }) {
      const task = latest(id);
      if (task.target !== app) throw fail(403, 'Update this task in its destination app.');
      if (version !== task.version) throw fail(409, 'Task changed. Refresh and try again.');
      if (!transitions[task.status].includes(status)) throw fail(400, 'This status change is unavailable.');
      const next = { ...task, status, version: version + 1 };
      if (!publish(file(id, next.version), next)) throw fail(409, 'Task changed. Refresh and try again.');
      return next;
    },
  };
}
