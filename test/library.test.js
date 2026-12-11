import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLibrary, notionProjects } from '../server/library.js';
import { askDocument, resolveDocument } from '../src/library-model.js';

test('document resolution prefers ID, then exact title, then slug; ties are explicit', () => {
  const rows = [{ id: 'one', title: 'A new guide' }, { id: 'two', title: 'A-new-guide' }];
  assert.equal(resolveDocument(rows, 'one').id, 'one');
  assert.equal(resolveDocument(rows, ' A NEW GUIDE ').id, 'one');
  assert.equal(resolveDocument(rows, 'a-new-guide').id, 'two');
  assert.equal(resolveDocument(rows, 'absent'), null);
  const ambiguous = [{ id: 'one', title: 'A new guide' }, { id: 'two', title: 'A new-guide' }];
  assert.throws(() => resolveDocument(ambiguous, 'a-new-guide'), { status: 409 });
});

test('documents and projects are separate and stale modifications cannot overwrite data', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'library-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const library = createLibrary(directory);
  const row = library.add('documents', { title: 'Field notes', markdown: 'Version one' });
  const project = library.add('projects', { title: 'Field notes', markdown: 'A project file' });
  const next = library.update('documents', row.id, { ...row, markdown: 'Version two' });
  assert.equal(next.revision, 1);
  assert.equal(library.resolve('projects', 'Field notes').id, project.id);
  const reopened = createLibrary(directory);
  assert.throws(() => reopened.update('documents', row.id, row), { status: 409 });
  assert.equal(reopened.resolve('documents', row.id).markdown, 'Version two');
});

test('optional Notion adapter projects title only and follows injected pagination', async () => {
  const seen = [];
  const adapter = notionProjects({
    token: 'test-token', sourceId: 'a'.repeat(32),
    async fetchImpl(url, options) {
      seen.push(JSON.parse(options.body));
      assert.match(url, /^https:\/\/api\.notion\.com\/v1\/data_sources\//);
      assert.equal(options.redirect, 'error');
      return { ok: true, json: async () => ({
        results: [{ secret: 'filtered', properties: { Label: { type: 'title', title: [{ plain_text: seen.length === 1 ? 'Tulips' : 'Crocuses' }] } } }],
        has_more: seen.length === 1, next_cursor: 'page-two',
      }) };
    },
  });
  assert.deepEqual(await adapter.list(), [{ title: 'Crocuses' }, { title: 'Tulips' }]);
  assert.deepEqual(seen, [{ page_size: 100 }, { page_size: 100, start_cursor: 'page-two' }]);
  assert.equal(notionProjects().enabled, false);
});

test('offline Ask returns matching passages in a stable order', () => {
  const guide = 'First: seeds need water.\n\nSecond: label each seed tray.\n\nThird: water the tray.';
  assert.deepEqual(askDocument(guide, 'How do I water the tray?'), ['Third: water the tray.', 'First: seeds need water.', 'Second: label each seed tray.']);
  assert.deepEqual(askDocument(guide, 'Unrelated'), []);
});
