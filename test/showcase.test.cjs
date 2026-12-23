const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../showcase/index.html'), 'utf8');

test('each related tool has a demo and public source link', () => {
  const rows = [...html.matchAll(/<div class="surface-card-actions">([\s\S]*?)<\/div>/g)];
  assert.equal(rows.length, 13);
  for (const [, row] of rows) {
    assert.match(row, /href="https:\/\/[a-z-]+\.mohammed-km\.in\/?"[^>]*>View<\/a>/);
    assert.match(row, /href="https:\/\/github\.com\/mohd-km(?:\/[a-z-]+|\?tab=repositories&amp;type=public)"[^>]*>\s*<svg width="15" height="15".*<\/svg>\s*<span>GitHub<\/span>\s*<\/a>/);
  }
  assert.ok(html.indexOf('>Connected Tools</h2>') < html.indexOf('>Open-Source Repository</h2>'));
});

test('section links keep their target and support hash-free scrolling', () => {
  for (const [, id] of html.matchAll(/class="mkm-secnav-link[^"]*" href="#([^"]+)"/g)) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  assert.match(html, /event\.preventDefault\(\)/);
  assert.match(html, /section\.scrollIntoView/);
});
