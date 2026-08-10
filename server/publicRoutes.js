import express from 'express';
import QRCode from 'qrcode';
import { db, now, tx } from './db.js';
import { joinUrl } from './urls.js';
import { resolveParticipant, readAdminSession } from './auth.js';
import { normalizeAnswer, answerToLabel, scoreAnswer, ValidationError, newId } from './validate.js';
import { aggregateRun } from './aggregate.js';
import { broadcastRun } from './realtime.js';

export const router = express.Router();

const parse = (json, fallback = null) => {
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
};

function runByCode(code) {
  return db.prepare('SELECT * FROM runs WHERE code = ?').get(String(code || '').trim().toUpperCase());
}

/** Quiz answers must not leak through the API before the reveal. */
function publicQuestion(question, { revealed }) {
  if (question.type !== 'quiz') return question;
  return {
    ...question,
    quiz: {
      ...question.quiz,
      options: question.quiz.options.map((o) =>
        revealed ? o : { id: o.id, label: o.label, ...(o.emoji ? { emoji: o.emoji } : {}) }
      ),
    },
  };
}

router.get('/join/:code', (req, res) => {
  const run = runByCode(req.params.code);
  if (!run) return res.status(404).json({ error: 'run_not_found' });

  const participant = resolveParticipant(req, res);
  const definition = parse(run.definition, { questions: [] });

  db.prepare(
    'INSERT OR IGNORE INTO run_participants (run_id, participant_id, joined_at, score) VALUES (?, ?, ?, 0)'
  ).run(run.id, participant.id, now());

  const answers = Object.fromEntries(
    db
      .prepare('SELECT question_id, value, points FROM responses WHERE run_id = ? AND participant_id = ?')
      .all(run.id, participant.id)
      .map((r) => [r.question_id, { ...parse(r.value, {}), points: r.points }])
  );

  const labels = Object.fromEntries(
    db
      .prepare('SELECT key, value FROM participant_labels WHERE participant_id = ?')
      .all(participant.id)
      .map((r) => [r.key, r.value])
  );

  const score = db
    .prepare('SELECT score FROM run_participants WHERE run_id = ? AND participant_id = ?')
    .get(run.id, participant.id)?.score ?? 0;

  broadcastRun(run.id);

  res.json({
    run: {
      id: run.id,
      code: run.code,
      title: run.title,
      status: run.status,
      mode: run.mode,
      currentIndex: run.current_index,
      revealed: Boolean(run.revealed),
      questionCount: definition.questions.length,
    },
    survey: {
      title: definition.title,
      description: definition.description,
      settings: definition.settings,
    },
    questions: definition.questions.map((q, i) =>
      publicQuestion(q, {
        revealed:
          run.status === 'closed' ||
          i < run.current_index ||
          (Boolean(run.revealed) && i === run.current_index) ||
          // Self-paced quizzes give feedback as soon as you have answered.
          (run.mode === 'self' && Boolean(answers[q.id])),
      })
    ),
    answers,
    me: { alias: participant.alias, labels, score },
  });
});

router.post('/join/:code/answer', express.json({ limit: '32kb' }), (req, res) => {
  const run = runByCode(req.params.code);
  if (!run) return res.status(404).json({ error: 'run_not_found' });
  if (run.status !== 'live') return res.status(409).json({ error: 'run_closed' });

  const participant = resolveParticipant(req, res);
  const definition = parse(run.definition, { questions: [] });
  const index = definition.questions.findIndex((q) => q.id === req.body?.questionId);
  if (index < 0) return res.status(404).json({ error: 'question_not_found' });
  const question = definition.questions[index];

  if (run.mode === 'presenter' && index !== run.current_index) {
    return res.status(409).json({ error: 'question_not_active' });
  }

  let value;
  try {
    value = normalizeAnswer(question, req.body?.value);
  } catch (err) {
    if (err instanceof ValidationError) {
      return res.status(400).json({ error: 'invalid_answer', message: err.message, path: err.path });
    }
    throw err;
  }

  const existing = db
    .prepare('SELECT id FROM responses WHERE run_id = ? AND question_id = ? AND participant_id = ?')
    .get(run.id, question.id, participant.id);
  if (existing && !definition.settings?.allowChangeAnswer) {
    return res.status(409).json({ error: 'already_answered' });
  }

  const points = scoreAnswer(question, value, { elapsedMs: Number(req.body?.elapsedMs) || 0 });
  const labelValue = answerToLabel(question, value);

  tx(() => {
    db.prepare(
      'INSERT OR IGNORE INTO run_participants (run_id, participant_id, joined_at, score) VALUES (?, ?, ?, 0)'
    ).run(run.id, participant.id, now());

    if (existing) {
      db.prepare('UPDATE responses SET value = ?, points = ?, created_at = ? WHERE id = ?').run(
        JSON.stringify(value),
        points,
        now(),
        existing.id
      );
    } else {
      db.prepare(
        'INSERT INTO responses (id, run_id, question_id, participant_id, value, points, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(newId(), run.id, question.id, participant.id, JSON.stringify(value), points, now());
    }

    db.prepare(
      `UPDATE run_participants
          SET score = (SELECT COALESCE(SUM(points), 0) FROM responses
                        WHERE run_id = ? AND participant_id = ?)
        WHERE run_id = ? AND participant_id = ?`
    ).run(run.id, participant.id, run.id, participant.id);

    if (labelValue) {
      db.prepare(
        `INSERT INTO participant_labels (participant_id, key, value, run_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(participant_id, key) DO UPDATE SET value = excluded.value, run_id = excluded.run_id, updated_at = excluded.updated_at`
      ).run(participant.id, question.labelKey, labelValue, run.id, now());
    }
  });

  // "Everyone answered" auto-reveal, so the presenter does not have to guess.
  let revealed = Boolean(run.revealed);
  if (!revealed && index === run.current_index && definition.settings?.autoReveal !== false) {
    const joined = db.prepare('SELECT COUNT(*) AS c FROM run_participants WHERE run_id = ?').get(run.id).c;
    const answered = db
      .prepare('SELECT COUNT(*) AS c FROM responses WHERE run_id = ? AND question_id = ?')
      .get(run.id, question.id).c;
    if (joined > 0 && answered >= joined) {
      db.prepare('UPDATE runs SET revealed = 1 WHERE id = ?').run(run.id);
      revealed = true;
    }
  }

  broadcastRun(run.id, { immediate: revealed && !run.revealed });

  // In self-paced mode you learn right away whether you were right; in
  // presenter mode the answer waits for the reveal.
  const showCorrect = question.type === 'quiz' && (revealed || run.mode === 'self');

  res.json({
    ok: true,
    points,
    revealed,
    ...(showCorrect
      ? { correctOptions: question.quiz.options.filter((o) => o.correct).map((o) => o.id) }
      : {}),
  });
});

router.get('/live/:code', (req, res) => {
  const run = runByCode(req.params.code);
  if (!run) return res.status(404).json({ error: 'run_not_found' });
  const isAdmin = Boolean(readAdminSession(req));
  const definition = parse(run.definition, { settings: {} });
  if (!isAdmin && definition.settings?.showResultsToParticipants === false && run.status !== 'closed') {
    return res.status(403).json({ error: 'results_hidden' });
  }
  res.json(aggregateRun(run, { forAdmin: isAdmin }));
});

/** QR-Code zum Beitrittslink – öffentlich, damit die Beamer-Ansicht ihn zeigen kann. */
router.get('/qr/:code', async (req, res, next) => {
  const run = runByCode(req.params.code);
  if (!run) return res.status(404).json({ error: 'run_not_found' });
  try {
    const svg = await QRCode.toString(joinUrl(req, run.code), {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#1b1a27', light: '#0000' },
    });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  } catch (err) {
    next(err);
  }
});

/** Lets the landing page tell "unknown code" from "closed" before redirecting. */
router.get('/runs/by-code/:code', (req, res) => {
  const run = runByCode(req.params.code);
  if (!run) return res.status(404).json({ error: 'run_not_found' });
  res.json({ code: run.code, title: run.title, status: run.status });
});
