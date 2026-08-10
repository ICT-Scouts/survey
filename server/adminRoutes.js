import express from 'express';
import QRCode from 'qrcode';
import { db, now, tx } from './db.js';
import { requireAdmin, loginWithSharedPassword, logoutAdmin, readAdminSession } from './auth.js';
import { normalizeDefinition, ValidationError, newId, newCode } from './validate.js';
import { aggregateRun, participantsOverview, runToCsv } from './aggregate.js';
import { broadcastRun } from './realtime.js';

export const router = express.Router();

const parse = (json, fallback = null) => {
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
};

function handleValidation(err, res) {
  if (err instanceof ValidationError) {
    return res.status(400).json({ error: 'invalid_definition', message: err.message, path: err.path });
  }
  throw err;
}

const filenameSafe = (text) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'umfrage';

/* --------------------------------------------------------------------- auth */

router.post('/auth/login', express.json(), (req, res) => {
  if (!loginWithSharedPassword(req, res, req.body?.password)) {
    return res.status(401).json({ error: 'invalid_password' });
  }
  res.json({ ok: true });
});

router.post('/auth/logout', (req, res) => {
  logoutAdmin(req, res);
  res.json({ ok: true });
});

router.get('/auth/me', (req, res) => {
  const session = readAdminSession(req);
  if (!session) return res.status(401).json({ error: 'not_authenticated' });
  res.json({ name: session.name, provider: session.provider, role: session.role, email: session.email });
});

router.use(requireAdmin);

/* ------------------------------------------------------------------ surveys */

router.get('/surveys', (req, res) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.title, s.description, s.created_at, s.updated_at,
              (SELECT COUNT(*) FROM runs r WHERE r.survey_id = s.id) AS run_count
         FROM surveys s ORDER BY s.updated_at DESC`
    )
    .all();
  res.json({
    surveys: rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      runCount: row.run_count,
      questionCount: (parse(db.prepare('SELECT definition FROM surveys WHERE id = ?').get(row.id).definition, {
        questions: [],
      }).questions || []).length,
    })),
  });
});

router.post('/surveys', (req, res) => {
  let definition;
  try {
    definition = normalizeDefinition(
      req.body?.definition ?? {
        title: req.body?.title || 'Neue Umfrage',
        description: req.body?.description || '',
        questions: [{ type: 'text', title: 'Erste Frage' }],
      }
    );
  } catch (err) {
    return handleValidation(err, res);
  }
  const id = newId();
  const ts = now();
  db.prepare(
    'INSERT INTO surveys (id, title, description, definition, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, definition.title, definition.description, JSON.stringify(definition), ts, ts);
  res.status(201).json({ id, definition });
});

function loadSurvey(req, res) {
  const survey = db.prepare('SELECT * FROM surveys WHERE id = ?').get(req.params.id);
  if (!survey) {
    res.status(404).json({ error: 'survey_not_found' });
    return null;
  }
  return survey;
}

router.get('/surveys/:id', (req, res) => {
  const survey = loadSurvey(req, res);
  if (!survey) return;
  res.json({
    id: survey.id,
    createdAt: survey.created_at,
    updatedAt: survey.updated_at,
    definition: parse(survey.definition),
    runs: db
      .prepare('SELECT id, code, title, status, current_index, created_at, closed_at FROM runs WHERE survey_id = ? ORDER BY created_at DESC')
      .all(survey.id)
      .map((r) => ({
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        createdAt: r.created_at,
        closedAt: r.closed_at,
        participants: db.prepare('SELECT COUNT(*) AS c FROM run_participants WHERE run_id = ?').get(r.id).c,
      })),
  });
});

router.put('/surveys/:id', (req, res) => {
  const survey = loadSurvey(req, res);
  if (!survey) return;
  let definition;
  try {
    definition = normalizeDefinition(req.body?.definition ?? req.body);
  } catch (err) {
    return handleValidation(err, res);
  }
  db.prepare('UPDATE surveys SET title = ?, description = ?, definition = ?, updated_at = ? WHERE id = ?').run(
    definition.title,
    definition.description,
    JSON.stringify(definition),
    now(),
    survey.id
  );
  res.json({ id: survey.id, definition });
});

router.delete('/surveys/:id', (req, res) => {
  const survey = loadSurvey(req, res);
  if (!survey) return;
  db.prepare('DELETE FROM surveys WHERE id = ?').run(survey.id);
  res.json({ ok: true });
});

router.post('/surveys/:id/duplicate', (req, res) => {
  const survey = loadSurvey(req, res);
  if (!survey) return;
  const definition = parse(survey.definition);
  definition.title = `${definition.title} (Kopie)`;
  const id = newId();
  const ts = now();
  db.prepare(
    'INSERT INTO surveys (id, title, description, definition, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, definition.title, definition.description, JSON.stringify(definition), ts, ts);
  res.status(201).json({ id });
});

/* --------------------------------------------------------- import / export */

router.post('/surveys/import', (req, res) => {
  const payload = req.body?.definition ?? req.body;
  let definition;
  try {
    definition = normalizeDefinition(payload);
  } catch (err) {
    return handleValidation(err, res);
  }
  const id = newId();
  const ts = now();
  db.prepare(
    'INSERT INTO surveys (id, title, description, definition, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, definition.title, definition.description, JSON.stringify(definition), ts, ts);
  res.status(201).json({ id, definition });
});

router.get('/surveys/:id/export', (req, res) => {
  const survey = loadSurvey(req, res);
  if (!survey) return;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameSafe(survey.title)}.json"`);
  res.send(JSON.stringify(parse(survey.definition), null, 2));
});

/* --------------------------------------------------------------------- runs */

router.get('/runs', (req, res) => {
  const rows = db
    .prepare(
      `SELECT r.*, s.title AS survey_title,
              (SELECT COUNT(*) FROM run_participants rp WHERE rp.run_id = r.id) AS participants,
              (SELECT COUNT(*) FROM responses re WHERE re.run_id = r.id) AS responses
         FROM runs r LEFT JOIN surveys s ON s.id = r.survey_id
        ORDER BY r.created_at DESC LIMIT 200`
    )
    .all();
  res.json({
    runs: rows.map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      surveyId: r.survey_id,
      surveyTitle: r.survey_title,
      status: r.status,
      mode: r.mode,
      participants: r.participants,
      responses: r.responses,
      createdAt: r.created_at,
      closedAt: r.closed_at,
    })),
  });
});

router.post('/surveys/:id/runs', (req, res) => {
  const survey = loadSurvey(req, res);
  if (!survey) return;
  const definition = parse(survey.definition);
  const id = newId();

  let code = newCode();
  for (let i = 0; i < 10 && db.prepare('SELECT 1 FROM runs WHERE code = ?').get(code); i += 1) code = newCode();

  const mode = req.body?.mode === 'presenter' ? 'presenter' : definition.settings?.defaultMode || 'self';
  const title = String(req.body?.title || '').trim().slice(0, 120) || new Date().toLocaleDateString('de-CH');

  db.prepare(
    `INSERT INTO runs (id, survey_id, code, title, definition, status, mode, current_index, revealed, created_at)
     VALUES (?, ?, ?, ?, ?, 'live', ?, 0, 0, ?)`
  ).run(id, survey.id, code, title, JSON.stringify(definition), mode, now());

  res.status(201).json({ id, code });
});

function loadRun(req, res) {
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'run_not_found' });
    return null;
  }
  return run;
}

router.get('/runs/:id', (req, res) => {
  const run = loadRun(req, res);
  if (!run) return;
  res.json(aggregateRun(run, { forAdmin: true }));
});

router.post('/runs/:id/control', (req, res) => {
  const run = loadRun(req, res);
  if (!run) return;
  const definition = parse(run.definition, { questions: [] });
  const last = definition.questions.length - 1;
  const action = String(req.body?.action || '');

  let index = run.current_index;
  let revealed = run.revealed;
  let status = run.status;
  let closedAt = run.closed_at;

  switch (action) {
    case 'next':
      // Show the answer first, advance on the second press.
      if (!revealed && definition.questions[index]?.type === 'quiz') revealed = 1;
      else if (index < last) {
        index += 1;
        revealed = 0;
      }
      break;
    case 'prev':
      index = Math.max(0, index - 1);
      revealed = 0;
      break;
    case 'goto':
      index = Math.min(last, Math.max(0, Number.parseInt(req.body?.index, 10) || 0));
      revealed = 0;
      break;
    case 'reveal':
      revealed = 1;
      break;
    case 'hide':
      revealed = 0;
      break;
    case 'close':
      status = 'closed';
      revealed = 1;
      closedAt = now();
      break;
    case 'reopen':
      status = 'live';
      closedAt = null;
      break;
    case 'mode':
      db.prepare('UPDATE runs SET mode = ? WHERE id = ?').run(
        req.body?.mode === 'presenter' ? 'presenter' : 'self',
        run.id
      );
      break;
    default:
      return res.status(400).json({ error: 'unknown_action' });
  }

  db.prepare('UPDATE runs SET current_index = ?, revealed = ?, status = ?, closed_at = ? WHERE id = ?').run(
    index,
    revealed,
    status,
    closedAt,
    run.id
  );
  broadcastRun(run.id, { immediate: true });
  res.json(aggregateRun(db.prepare('SELECT * FROM runs WHERE id = ?').get(run.id), { forAdmin: true }));
});

router.delete('/runs/:id', (req, res) => {
  const run = loadRun(req, res);
  if (!run) return;
  db.prepare('DELETE FROM runs WHERE id = ?').run(run.id);
  res.json({ ok: true });
});

router.post('/runs/:id/reset', (req, res) => {
  const run = loadRun(req, res);
  if (!run) return;
  tx(() => {
    db.prepare('DELETE FROM responses WHERE run_id = ?').run(run.id);
    db.prepare('UPDATE run_participants SET score = 0 WHERE run_id = ?').run(run.id);
    db.prepare('UPDATE runs SET current_index = 0, revealed = 0 WHERE id = ?').run(run.id);
  });
  broadcastRun(run.id, { immediate: true });
  res.json({ ok: true });
});

router.get('/runs/:id/export.json', (req, res) => {
  const run = loadRun(req, res);
  if (!run) return;
  const payload = aggregateRun(run, { forAdmin: true });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameSafe(run.title || run.code)}-${run.code}.json"`);
  res.send(JSON.stringify({ ...payload, definitionFull: parse(run.definition) }, null, 2));
});

router.get('/runs/:id/export.csv', (req, res) => {
  const run = loadRun(req, res);
  if (!run) return;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameSafe(run.title || run.code)}-${run.code}.csv"`);
  res.send(runToCsv(run));
});

/* ---------------------------------------------------------------------- QR */

export function joinUrl(req, code) {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return `${configured}/j/${code}`;
  const proto =
    process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto']
      ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
      : req.protocol;
  return `${proto}://${req.get('host')}/j/${code}`;
}

router.get('/runs/:id/qr.svg', async (req, res, next) => {
  const run = loadRun(req, res);
  if (!run) return;
  try {
    const svg = await QRCode.toString(joinUrl(req, run.code), {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: req.query.dark || '#1b1a27', light: '#0000' },
    });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------- participants */

router.get('/participants', (req, res) => {
  res.json(participantsOverview({ limit: Math.min(2000, Number.parseInt(req.query.limit, 10) || 500) }));
});

router.get('/participants/:id', (req, res) => {
  const participant = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id);
  if (!participant) return res.status(404).json({ error: 'participant_not_found' });
  const labels = Object.fromEntries(
    db.prepare('SELECT key, value FROM participant_labels WHERE participant_id = ?').all(participant.id).map((r) => [r.key, r.value])
  );
  const runs = db
    .prepare(
      `SELECT r.id, r.code, r.title, r.created_at, rp.score, s.title AS survey_title
         FROM run_participants rp JOIN runs r ON r.id = rp.run_id
         LEFT JOIN surveys s ON s.id = r.survey_id
        WHERE rp.participant_id = ? ORDER BY r.created_at DESC`
    )
    .all(participant.id);
  res.json({
    id: participant.id,
    alias: participant.alias,
    firstSeen: participant.created_at,
    lastSeen: participant.last_seen_at,
    labels,
    runs: runs.map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      surveyTitle: r.survey_title,
      createdAt: r.created_at,
      score: r.score,
    })),
  });
});

router.delete('/participants/:id', (req, res) => {
  db.prepare('DELETE FROM participants WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
