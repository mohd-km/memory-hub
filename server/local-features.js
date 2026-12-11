import { isAbsolute } from 'node:path';
import { callbackContext, createCallbackQueue } from './callback.js';
import { createTaskBoard } from './task-board.js';
import { createRecommendationFeed } from './recommendations.js';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const hostPattern = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
const error = (status, message) => Object.assign(new Error(message), { status });

export function requireLocal(req) {
  if (!loopback.has(req.socket.remoteAddress) || !hostPattern.test(req.headers.host || '') ||
    ['forwarded', 'x-forwarded-host', 'x-forwarded-for'].some(header => header in req.headers) ||
    req.headers['sec-fetch-site'] === 'cross-site' ||
    (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
    throw error(403, 'Use the local app directly.');
  }
  if (req.method !== 'GET' && req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw error(415, 'Use application/json.');
  }
}

export function localFeatures({ app, directory, demo, ideaRows, verifySubject = () => true }) {
  const configured = !demo && process.env.LOCAL_HUB_DIR;
  if (configured && !isAbsolute(configured)) throw new Error('LOCAL_HUB_DIR must be absolute.');
  const board = createTaskBoard(configured || directory);
  const callback = configured && process.platform !== 'win32' ? createCallbackQueue(configured) : null;
  const simulated = new Set();
  const ideas = createRecommendationFeed(app, directory, ideaRows);
  return async function handle(req, pathname, body = {}) {
    requireLocal(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw error(400, 'Send a JSON object.');
    const { method } = req;
    if (method === 'GET' && pathname === '/api/local') return { app, shared: Boolean(configured), callback: Boolean(callback || demo), demo };
    if (method === 'GET' && pathname === '/api/local/ideas') return ideas();
    if (method === 'POST' && pathname === '/api/local/ideas') {
      if (!Number.isSafeInteger(body.revision) || body.revision < 0) throw error(400, 'Open the idea tray first.');
      if (body.id !== undefined && (typeof body.id !== 'string' || !/^[a-z0-9-]{1,90}$/.test(body.id))) {
        throw error(400, 'Choose a valid idea.');
      }
      return ideas(body.revision, body.id);
    }
    if (method === 'GET' && pathname === '/api/local/tasks') return board.list();
    if (method === 'POST' && pathname === '/api/local/tasks') {
      if (configured || demo) return board.add(app, body);
      if (body.target !== undefined && body.target !== app) throw error(409, 'Set LOCAL_HUB_DIR to route to another app.');
      return board.add(app, { ...body, target: app });
    }
    const task = /^\/api\/local\/tasks\/([a-f0-9-]{36})$/.exec(pathname);
    if (method === 'PATCH' && task) return board.update(app, task[1], body);
    if (method === 'POST' && pathname === '/api/local/callback') {
      const context = callbackContext(app, body);
      if (context.subjectId && !await verifySubject(context)) throw error(404, 'Callback context not found.');
      if (demo) {
        const key = JSON.stringify(context);
        const accepted = !simulated.has(key);
        simulated.add(key);
        return { accepted, status: 'simulated' };
      }
      if (!callback) throw error(409, 'Set LOCAL_HUB_DIR to enable callbacks.');
      return callback.request(app, context);
    }
    throw error(404, 'Unknown local API route.');
  };
}
