import { join } from 'node:path';
import { localDirectory, publish, read } from './local-files.js';

const fields = {
  memory: ['title', 'name'],
  build: ['name', 'idea'],
  research: ['title', 'topic'],
};
const themes = [
  'Accessibility', 'Backups', 'Budgeting', 'Calendars', 'Energy', 'Gardening',
  'Learning', 'Reading', 'Recipes', 'Travel',
];
const formats = {
  memory: [
    ['checklist', 'Write a checklist for'],
    ['reference notes', 'Collect useful references for'],
    ['review questions', 'Write questions to review'],
  ],
  build: [
    ['tracker', 'Build a local tracker for'],
    ['planner', 'Prototype a planner for'],
    ['dashboard', 'Design a small dashboard for'],
  ],
  research: [
    ['methods', 'Compare common methods for'],
    ['trade-offs', 'Examine the main trade-offs in'],
    ['evidence review', 'Review the evidence on'],
  ],
};
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function words(value) {
  return new Set(value.split(' ').map(word =>
    word.length > 4 ? word.replace(/(?:ing|ed|s)$/u, '') : word
  ).filter(Boolean));
}

const formatWords = new Set(Object.values(formats).flatMap(rows => rows.flatMap(([label]) => [...words(normalize(label))])));

function overlaps(value, other) {
  if (value === other) return true;
  if (value.length >= 12 && other.length >= 12
      && (` ${value} `.includes(` ${other} `) || ` ${other} `.includes(` ${value} `))) return true;
  const left = words(value);
  const right = words(other);
  const shared = [...left].filter(word => right.has(word));
  return shared.length >= 2 && shared.some(word => !formatWords.has(word))
    && shared.length / (left.size + right.size - shared.length) >= 0.5;
}

export function suggestions(app, rows, seen = [], limit = 5) {
  const values = rows.flatMap(row => fields[app].flatMap(field =>
    typeof row[field] === 'string' ? [normalize(row[field].slice(0, 1000))] : []));
  const existing = new Set(values.filter(Boolean));
  const excluded = new Set(seen);
  const selected = [];
  const count = theme => values.filter(value => value.split(' ').includes(normalize(theme))).length;
  const orderedThemes = [...themes].sort((a, b) => count(b) - count(a) || a.localeCompare(b, 'en'));
  for (const [index, [suffix, lead]] of formats[app].entries()) {
    for (const theme of orderedThemes) {
      const title = theme + ' ' + suffix;
      const id = app + '-' + index + '-' + normalize(theme);
      const prompt = lead + ' ' + theme.toLowerCase() + '.';
      const titleKey = normalize(title);
      const promptKey = normalize(prompt);
      if (excluded.has(id) || [...existing].some(value =>
        overlaps(value, titleKey) || value === promptKey)) continue;
      selected.push({ id, title, prompt });
      existing.add(titleKey);
      if (selected.length === limit) return selected;
    }
  }
  return selected;
}

export function createRecommendationFeed(app, directory, rows) {
  const folder = localDirectory(directory, 'ideas-' + app);
  const file = revision => join(folder, revision + '.json');

  function latest() {
    let current = { revision: -1, seen: [], batch: [] };
    while (true) {
      const next = read(file(current.revision + 1));
      if (!next) return current;
      current = next;
    }
  }

  return async function currentBatch(expectedRevision, consumedId) {
    const context = await rows();
    while (true) {
      const current = latest();
      const refreshed = consumedId === undefined && expectedRevision === current.revision;
      const consumed = consumedId !== undefined && current.batch.some(item => item.id === consumedId);
      const keep = refreshed ? [] : current.batch.filter(item => item.id !== consumedId);
      const added = keep.length < 5
        ? suggestions(app, context, current.seen, 5 - keep.length)
        : [];
      if (current.revision >= 0 && !added.length && !consumed && (!refreshed || !current.batch.length)) {
        return { batch: current.batch, revision: current.revision };
      }
      const batch = [...keep, ...added];
      const next = { revision: current.revision + 1, seen: [...current.seen, ...added.map(item => item.id)], batch };
      if (publish(file(next.revision), next)) return { batch, revision: next.revision };
    }
  };
}
