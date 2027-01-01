import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildReviewReceipt,
  getComposerPlaceholder,
  isWebsiteViewerUrl,
  resolveWorkspaceTab,
  sha256Receipt,
  toggleComposerMode,
  visibleFilterPills,
} from '../src/workspace-features.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('structured review card receipt produces deterministic SHA-256 hash', () => {
  const r1 = buildReviewReceipt({
    approvalId: 'a0',
    optionIndex: 0,
    store: 'Northwind Market',
    landedCost: 640.4,
    currency: 'INR',
    timestamp: '2026-12-27T12:00:00.000Z',
  });
  const r2 = buildReviewReceipt({
    approvalId: 'a0',
    optionIndex: 0,
    store: 'Northwind Market',
    landedCost: 640,
    currency: 'INR',
    timestamp: '2026-12-27T12:00:00.000Z',
  });
  assert.equal(r1.landedCost, 640);
  assert.equal(r1.sha256.length, 64);
  assert.equal(r1.sha256, r2.sha256);
  assert.equal(sha256Receipt('hello'), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
});

test('Ask / Modify composer toggle switches mode and placeholder cleanly', () => {
  assert.equal(toggleComposerMode('ask'), 'modify');
  assert.equal(toggleComposerMode('modify'), 'ask');
  assert.match(getComposerPlaceholder('ask'), /^Ask your Memory Hub/);
  assert.match(getComposerPlaceholder('modify'), /^Describe what to change in Memory Hub/);
});

test('in-app webpage viewer matches public https portfolio links only', () => {
  assert.equal(isWebsiteViewerUrl('https://my-site.org/projects', undefined, 'my-site.org'), 'https://my-site.org/projects');
  assert.equal(isWebsiteViewerUrl('https://engine.my-site.org/', undefined, 'my-site.org'), 'https://engine.my-site.org/');
  assert.equal(isWebsiteViewerUrl('http://engine.my-site.org/', undefined, 'my-site.org'), null);
  assert.equal(isWebsiteViewerUrl('https://example.com/page', undefined, 'my-site.org'), null);
  assert.equal(isWebsiteViewerUrl('https://private.my-site.org/', new Set(['private']), 'my-site.org'), null);
});

test('Personal items resolve under Operations and 0-count filter pills are hidden', () => {
  assert.deepEqual(resolveWorkspaceTab('personal'), { tab: 'operations', subgroup: 'personal' });
  assert.deepEqual(resolveWorkspaceTab('research'), { tab: 'research', subgroup: null });
  assert.deepEqual(
    visibleFilterPills([
      { id: 'all', count: 4 },
      { id: 'personal', count: 2 },
      { id: 'travel', count: 0 },
    ]).map((p) => p.id),
    ['all', 'personal'],
  );
});

test('showcase HTML includes Ask/Modify toggle, cache-buster, and filter row', () => {
  const html = fs.readFileSync(path.join(root, 'showcase/index.html'), 'utf8');
  assert.match(html, /id="ask-mode-toggle-btn"/);
  assert.match(html, /id="mode-filter-row"/);
  assert.match(html, /\?v=2026122[78]/);
});
