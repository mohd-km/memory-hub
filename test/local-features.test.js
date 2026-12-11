import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { requireLocal } from '../server/local-features.js';
import { createRecommendationFeed, suggestions } from '../server/recommendations.js';
import { createTaskBoard, routeTask } from '../server/task-board.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'workspace-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('ideas use only per-app fields with deterministic batches and persistent deduplication', async t => {
  const directory = await fixture(t);
  for (const [app, field] of [['memory', 'title'], ['build', 'name'], ['research', 'topic']]) {
    const rows = [{ [field]: 'Travel', ignored: 'Backups Backups Backups' }];
    const first = suggestions(app, rows);
    assert.equal(first.length, 5);
    assert.match(first[0].title, /^Travel/);
    if (app === 'memory') assert.ok(first.some(item => item.title.endsWith('starter project')));
    assert.deepEqual(first, suggestions(app, [{ [field]: 'Travel' }]));
    assert.ok(!suggestions(app, [{ [field]: first[0].title + '!' }]).some(item => item.id === first[0].id));
    const feed = createRecommendationFeed(app, directory, () => rows);
    let current = await feed();
    assert.deepEqual(current.batch, first);
    const ids = new Set(current.batch.map(item => item.id));
    const clone = createRecommendationFeed(app, directory, () => rows);
    assert.deepEqual(await clone(), current);
    const [nextA, nextB] = await Promise.all([feed(current.revision), clone(current.revision)]);
    assert.deepEqual(nextA, nextB);
    current = nextA;
    while (current.batch.length) {
      assert.ok(current.batch.length <= 5);
      for (const item of current.batch) {
        assert.ok(!ids.has(item.id));
        ids.add(item.id);
      }
      current = await clone(current.revision);
    }
    assert.ok(ids.size >= 75);
  }
});

test('consuming an idea refills the tray once and filters near-duplicate titles', async t => {
  const directory = await fixture(t);
  const known = [{ idea: 'Prepare an accessibility tracker with examples' }];
  const feed = createRecommendationFeed('build', directory, () => known);
  const initial = await feed();
  assert.ok(!initial.batch.some(item => item.title === 'Accessibility tracker'));
  const [first, ...keep] = initial.batch;
  const refilled = await feed(initial.revision, first.id);
  assert.equal(refilled.batch.length, 5);
  assert.deepEqual(refilled.batch.slice(0, 4), keep);
  assert.ok(!refilled.batch.some(item => item.id === first.id));
  assert.deepEqual(await feed(initial.revision, first.id), refilled);
});

test('a saved item replaces a conflicting recommendation in an existing batch', async t => {
  const directory = await fixture(t);
  const rows = [];
  const feedA = createRecommendationFeed('research', directory, () => rows);
  const feedB = createRecommendationFeed('research', directory, () => rows);
  const initial = await feedA();
  const added = initial.batch[0];
  rows.push({ title: added.title.toUpperCase() + '!' });
  const [nextA, nextB] = await Promise.all([feedA(), feedB()]);
  assert.deepEqual(nextA, nextB);
  assert.equal(nextA.batch.length, 5);
  assert.ok(!nextA.batch.some(item => item.id === added.id));
  assert.deepEqual(nextA.batch.slice(0, 4), initial.batch.slice(1));
});

test('task handoffs use explicit destinations and guarded status transitions', async t => {
  const directory = await fixture(t);
  const from = createTaskBoard(directory);
  const to = createTaskBoard(directory);
  assert.equal(routeTask('Build a sample'), 'build');
  assert.equal(routeTask('Compare approaches'), 'research');
  assert.equal(routeTask('Build and compare samples'), 'memory');
  const task = from.add('memory', { title: 'Build a sample', waiting: true });
  assert.equal(task.status, 'Waiting');
  assert.equal(task.target, 'build');
  assert.throws(() => to.update('memory', task.id, { status: 'Queued', version: 0 }), { status: 403 });
  const queued = to.update('build', task.id, { status: 'Queued', version: 0 });
  assert.throws(() => to.update('build', task.id, { status: 'Running', version: 0 }), { status: 409 });
  assert.throws(() => to.update('build', task.id, { status: 'Done', version: queued.version }), { status: 400 });
  const running = to.update('build', task.id, { status: 'Running', version: 1 });
  to.update('build', task.id, { status: 'Failed', version: running.version });
  assert.equal(from.list()[0].status, 'Failed');
  assert.equal(from.add('memory', { title: 'Build this', target: 'research' }).target, 'research');
});

test('local APIs deny rebinding, forwarding and non-JSON writes', () => {
  const req = { socket: { remoteAddress: '127.0.0.1' }, method: 'POST' };
  assert.doesNotThrow(() => requireLocal({ ...req, headers: { host: 'localhost:8000', 'content-type': 'application/json' } }));
  for (const headers of [{ host: 'example.test' }, { host: 'localhost', forwarded: 'for=someone' },
    { host: 'localhost', origin: 'https://example.test' }]) {
    assert.throws(() => requireLocal({ ...req, headers }), { status: 403 });
  }
  assert.throws(() => requireLocal({ ...req, headers: { host: 'localhost' } }), { status: 415 });
});
