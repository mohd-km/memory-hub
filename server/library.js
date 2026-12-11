import { resolveDocument } from '../src/library-model.js';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { localDirectory, publish, read, records } from './local-files.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
function clean({ title, markdown }) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) throw fail(400, 'Enter a title of up to 120 characters.');
  if (typeof markdown !== 'string' || markdown.length > 50_000) throw fail(400, 'Enter up to 50,000 characters.');
  return { title: title.trim(), markdown };
}

export function createLibrary(directory, seed = {}) {
  const collections = Object.fromEntries(['documents', 'projects'].map(name => [name, localDirectory(directory, name)]));
  const file = (name, id, revision) => join(collections[name], id + '.' + revision + '.json');
  const get = (name, id) => {
    let row = read(file(name, id, 0));
    if (!row) return null;
    while (true) {
      const next = read(file(name, id, row.revision + 1));
      if (!next) return row;
      row = next;
    }
  };
  const list = name => records(collections[name], /^[a-f0-9-]{36}\.0\.json$/)
    .map(entry => get(name, entry.slice(0, 36)))
    .sort((a, b) => a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id));
  const add = (name, value, id = randomUUID()) => {
    const row = { ...clean(value), id, revision: 0 };
    if (!publish(file(name, id, 0), row)) throw fail(409, 'Record already exists.');
    return row;
  };
  for (const [name, values] of Object.entries(seed)) {
    if (!list(name).length) values.forEach(value => add(name, value));
  }
  return {
    list, add,
    resolve: (name, query) => resolveDocument(list(name), query),
    update(name, id, value) {
      if (!/^[a-f0-9-]{36}$/.test(id)) throw fail(404, 'Record not found.');
      const current = get(name, id);
      if (!current) throw fail(404, 'Record not found.');
      if (value.revision !== current.revision) throw fail(409, 'Record changed. Preserve your draft and reload the latest version.');
      const row = { ...clean(value), id, revision: current.revision + 1 };
      if (!publish(file(name, id, row.revision), row)) throw fail(409, 'Record changed. Preserve your draft and reload the latest version.');
      return row;
    },
  };
}

export function notionProjects({ token, sourceId, fetchImpl = globalThis.fetch } = {}) {
  const enabled = !!token && /^[a-f\d]{32}$|^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(sourceId || '');
  return {
    enabled,
    async list() {
      if (!enabled) throw fail(409, 'Configure a Notion token and data source first.');
      const rows = [];
      let cursor;
      let pages = 0;
      do {
        let response;
        try {
          response = await fetchImpl('https://api.notion.com/v1/data_sources/' + sourceId + '/query', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
            headers: { Authorization: 'Bearer ' + token, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' },
            body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
          });
        } catch {
          throw fail(502, 'The Notion request did not complete.');
        }
        if (!response.ok) throw fail(502, 'Notion could not read this data source.');
        const result = await response.json().catch(() => null);
        if (!Array.isArray(result?.results)) throw fail(502, 'Notion returned an invalid project list.');
        for (const page of result.results) {
          const property = Object.values(page?.properties || {}).find(value => value?.type === 'title');
          if (!Array.isArray(property?.title)) continue;
          const title = property.title.map(part => typeof part?.plain_text === 'string' ? part.plain_text : '')
            .join('').trim().slice(0, 120);
          if (page.archived || page.in_trash || page.is_archived) continue;
          const status = Object.values(page.properties || {}).find(value => value?.type === 'status')?.status?.name;
          if (title) rows.push({ title, ...(typeof status === 'string' ? { status: status.slice(0, 80) } : {}) });
        }
        cursor = result.has_more ? result.next_cursor : null;
        pages += 1;
        if (result.has_more && (!cursor || pages >= 5)) throw fail(502, 'Narrow the Notion data source before loading it.');
      } while (cursor);
      return rows.sort((a, b) => a.title.localeCompare(b.title, 'en'));
    },
  };
}

export function libraryRoutes(library, notion) {
  return async (req, url, body) => {
    if (req.method === 'GET' && url.pathname === '/api/library/notion') return { enabled: notion.enabled };
    if (req.method === 'POST' && url.pathname === '/api/library/notion') return notion.list();
    const match = /^\/api\/library\/(documents|projects)(?:\/([a-f0-9-]{36}))?$/.exec(url.pathname);
    if (!match) throw fail(404, 'Unknown library route.');
    const [, name, id] = match;
    if (req.method === 'GET' && !id) {
      if (url.searchParams.has('resolve')) {
        const result = library.resolve(name, url.searchParams.get('resolve'));
        if (!result) throw fail(404, 'Record not found.');
        return result;
      }
      return library.list(name);
    }
    if (req.method === 'POST' && !id) return library.add(name, body);
    if (req.method === 'PATCH' && id) return library.update(name, id, body);
    throw fail(405, 'Method not allowed.');
  };
}
