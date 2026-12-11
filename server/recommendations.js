import { join } from 'node:path';
import { localDirectory, publish, read } from './local-files.js';

const fields = {
  memory: ['title', 'name'],
  build: ['name', 'idea'],
  research: ['title', 'topic'],
};
const themes = [
  'Accessibility', 'Backups', 'Birdwatching', 'Budgeting', 'Calendars', 'Classrooms',
  'Clothing repair', 'Community events', 'Composting', 'Cooking', 'Cycling',
  'Data quality', 'Desk ergonomics', 'Energy', 'Equipment loans', 'File naming',
  'Gardening', 'Household repairs', 'Language practice', 'Learning', 'Libraries',
  'Meeting notes', 'Music practice', 'Neighbourhood maps', 'Open data',
  'Paper recycling', 'Personal archives', 'Photography', 'Public transport',
  'Rainwater reuse', 'Reading', 'Recipes', 'Reusable packaging', 'Seed swaps',
  'Shared workspaces', 'Shopping lists', 'Sports clubs', 'Study groups',
  'Travel', 'Tree cover', 'Urban noise', 'Volunteer shifts', 'Walking routes',
  'Water conservation', 'Weather records', 'Workshop safety',
];
const formats = {
  memory: [
    ['checklist', 'Write a checklist for'],
    ['reference notes', 'Collect useful references for'],
    ['review questions', 'Write questions to review'],
    ['starter project', 'Outline a small project for'],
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

function workspaceValues(app, rows) {
  return rows.flatMap(row => fields[app].flatMap(field =>
    typeof row[field] === 'string' ? [normalize(row[field].slice(0, 1000))] : []
  )).filter(Boolean);
}

function conflicts(item, existing) {
  const title = normalize(item.title);
  const prompt = normalize(item.prompt);
  return existing.some(value => overlaps(value, title) || value === prompt);
}

function catalog(app, values) {
  const count = theme => {
    const phrase = ` ${normalize(theme)} `;
    return values.filter(value => ` ${value} `.includes(phrase)).length;
  };
  const orderedThemes = [...themes].sort((a, b) => count(b) - count(a) || a.localeCompare(b, 'en'));
  const types = formats[app];
  return types.flatMap((_, pass) => orderedThemes.map((theme, position) => {
    const index = app === 'memory' ? (pass + position) % types.length : pass;
    const [suffix, lead] = types[index];
    return {
      id: app + '-' + index + '-' + normalize(theme).replaceAll(' ', '-'),
      title: theme + ' ' + suffix,
      prompt: lead + ' ' + theme.toLowerCase() + '.',
    };
  }));
}

function selectIdeas(app, values, seen, limit) {
  if (limit <= 0) return [];
  const candidates = catalog(app, values);
  const excluded = new Set(seen);
  const existing = values.concat(candidates.filter(item => excluded.has(item.id)).map(item => normalize(item.title)));
  const selected = [];
  for (const item of candidates) {
    if (excluded.has(item.id) || conflicts(item, existing)) continue;
    selected.push(item);
    existing.push(normalize(item.title));
    if (selected.length === limit) break;
  }
  return selected;
}

export function suggestions(app, rows, seen = [], limit = 5) {
  return selectIdeas(app, workspaceValues(app, rows), seen, limit);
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
    while (true) {
      const current = latest();
      const values = workspaceValues(app, await rows());
      if (latest().revision !== current.revision) continue;

      const refreshed = consumedId === undefined && expectedRevision === current.revision;
      const keep = refreshed ? [] : current.batch.filter(item =>
        item.id !== consumedId && !conflicts(item, values));
      const added = selectIdeas(app, values, current.seen, 5 - keep.length);
      if (current.revision >= 0 && !added.length && keep.length === current.batch.length) {
        return { batch: current.batch, revision: current.revision };
      }
      const batch = [...keep, ...added];
      const next = { revision: current.revision + 1, seen: [...current.seen, ...added.map(item => item.id)], batch };
      if (publish(file(next.revision), next)) return { batch, revision: next.revision };
    }
  };
}
