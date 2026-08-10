import express from 'express';
import http from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { db, now } from './db.js';
import { requireAdmin } from './auth.js';
import { normalizeDefinition, newId } from './validate.js';
import { router as adminRouter, joinUrl } from './adminRoutes.js';
import { router as publicRouter } from './publicRoutes.js';
import { attachRealtime } from './realtime.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(__dirname, '../public');
const seedDir = resolve(__dirname, '../seed');
const PORT = Number.parseInt(process.env.PORT, 10) || 3000;

const app = express();
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
  );
  next();
});

app.use(express.json({ limit: '1mb' }));

/* ------------------------------------------------------- brute-force guard */

const loginAttempts = new Map();
app.use('/api/auth/login', (req, res, next) => {
  const key = req.ip || 'unknown';
  const entry = loginAttempts.get(key) || { count: 0, until: 0 };
  if (entry.until > Date.now()) {
    return res.status(429).json({ error: 'too_many_attempts', retryAfter: Math.ceil((entry.until - Date.now()) / 1000) });
  }
  res.on('finish', () => {
    if (res.statusCode === 200) {
      loginAttempts.delete(key);
      return;
    }
    entry.count += 1;
    if (entry.count >= 8) {
      entry.until = Date.now() + 5 * 60 * 1000;
      entry.count = 0;
    }
    loginAttempts.set(key, entry);
  });
  next();
});

app.get('/healthz', (req, res) => res.json({ ok: true, time: now() }));

app.use('/api', publicRouter);
app.use('/api', adminRouter);

/* -------------------------------------------------------------- HTML pages */

const page = (file) => (req, res) => res.sendFile(join(publicDir, file));

app.get('/', page('index.html'));
app.get('/j/:code', page('play.html'));
app.get('/live/:code', page('live.html'));

app.get('/admin/login', page('admin/login.html'));
app.get('/admin', requireAdmin, page('admin/index.html'));
app.get('/admin/participants', requireAdmin, page('admin/participants.html'));
app.get('/admin/surveys/:id', requireAdmin, page('admin/editor.html'));
app.get('/admin/runs/:id', requireAdmin, page('admin/present.html'));
app.get('/admin/runs/:id/summary', requireAdmin, page('admin/summary.html'));

// Convenience for printing: a standalone QR poster for a run code.
app.get('/admin/runs/:id/poster', requireAdmin, page('admin/poster.html'));

app.use(
  express.static(publicDir, {
    index: false,
    maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
    setHeaders: (res, path) => {
      if (path.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

app.use((req, res) => {
  if (req.accepts(['html', 'json']) === 'html') return res.status(404).sendFile(join(publicDir, '404.html'));
  res.status(404).json({ error: 'not_found' });
});

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('[error]', err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'internal_error' });
});

/* --------------------------------------------------------------------- seed */

function seedSurveys() {
  const existing = db.prepare('SELECT COUNT(*) AS c FROM surveys').get().c;
  if (existing > 0) return;
  let files = [];
  try {
    files = readdirSync(seedDir).filter((f) => f.endsWith('.json'));
  } catch {
    return;
  }
  for (const file of files) {
    try {
      const definition = normalizeDefinition(JSON.parse(readFileSync(join(seedDir, file), 'utf8')));
      const ts = now();
      db.prepare(
        'INSERT INTO surveys (id, title, description, definition, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(newId(), definition.title, definition.description, JSON.stringify(definition), ts, ts);
      console.log(`[seed] imported ${file}`);
    } catch (err) {
      console.warn(`[seed] skipped ${file}: ${err.message}`);
    }
  }
}

seedSurveys();

const server = http.createServer(app);
const wss = attachRealtime(server);

server.listen(PORT, () => {
  console.log(`Umfragentool läuft auf http://localhost:${PORT}`);
  console.log(`Admin: http://localhost:${PORT}/admin`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  // Live pages hold long-running websockets; without closing them explicitly
  // server.close() never fires and `docker stop` waits for the SIGKILL.
  for (const client of wss.clients) client.terminate();
  server.closeAllConnections?.();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);

export { app, joinUrl };
