import { WebSocketServer } from 'ws';
import { db } from './db.js';
import { aggregateRun } from './aggregate.js';
import { readAdminSession, parseCookies, participantFromToken, cookieNames } from './auth.js';

const ROLES = new Set(['live', 'admin', 'participant']);

/** runId -> Set<ws>. Sockets carry `.runId` and `.role`. */
const rooms = new Map();
const pending = new Map();

function room(runId) {
  let set = rooms.get(runId);
  if (!set) {
    set = new Set();
    rooms.set(runId, set);
  }
  return set;
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function runByCode(code) {
  return db.prepare('SELECT * FROM runs WHERE code = ?').get(String(code || '').toUpperCase());
}

function participantView(payload) {
  return {
    type: 'state',
    run: payload.run,
    stats: payload.stats,
    // Presenter mode needs to know which question is on screen right now.
    questionCount: payload.stats.questionCount,
  };
}

function stateFor(run, role) {
  if (role === 'admin') return { type: 'state', ...aggregateRun(run, { forAdmin: true }) };
  const publicPayload = aggregateRun(run, { forAdmin: false });
  if (role === 'live') return { type: 'state', ...publicPayload };
  return participantView(publicPayload);
}

/** Coalesces bursts of answers into a single broadcast per run. */
export function broadcastRun(runId, { immediate = false } = {}) {
  if (pending.has(runId)) {
    if (!immediate) return;
    clearTimeout(pending.get(runId));
    pending.delete(runId);
  }
  const flush = () => {
    pending.delete(runId);
    const sockets = rooms.get(runId);
    if (!sockets || sockets.size === 0) return;
    const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId);
    if (!run) return;
    const cache = new Map();
    for (const ws of sockets) {
      if (!cache.has(ws.role)) cache.set(ws.role, stateFor(run, ws.role));
      send(ws, cache.get(ws.role));
    }
  };
  if (immediate) flush();
  else pending.set(runId, setTimeout(flush, 150));
}

export function attachRealtime(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const code = url.searchParams.get('code');
    const requested = url.searchParams.get('role') || 'live';
    const run = runByCode(code);

    if (!run) {
      send(ws, { type: 'error', error: 'run_not_found' });
      ws.close();
      return;
    }

    let role = ROLES.has(requested) ? requested : 'live';
    if (role === 'admin' && !readAdminSession(req)) role = 'live';
    if (role === 'live' && run.status !== 'closed') {
      // Results stay hidden from the audience if the survey says so.
      const settings = JSON.parse(run.definition).settings || {};
      if (settings.showResultsToParticipants === false && !readAdminSession(req)) {
        send(ws, { type: 'error', error: 'results_hidden' });
        ws.close();
        return;
      }
    }

    ws.runId = run.id;
    ws.role = role;
    ws.isAlive = true;
    ws.participantId = participantFromToken(parseCookies(req)[cookieNames.participant])?.id ?? null;
    room(run.id).add(ws);

    send(ws, stateFor(run, role));

    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg?.type === 'ping') send(ws, { type: 'pong' });
    });
    ws.on('close', () => {
      const sockets = rooms.get(run.id);
      if (!sockets) return;
      sockets.delete(ws);
      if (sockets.size === 0) rooms.delete(run.id);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}
