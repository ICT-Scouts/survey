import { db } from './db.js';

const parse = (json, fallback = null) => {
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
};

const STOPWORDS = new Set([
  'und', 'oder', 'der', 'die', 'das', 'ein', 'eine', 'einen', 'ist', 'war', 'mit', 'von',
  'für', 'ich', 'wir', 'es', 'im', 'in', 'am', 'zu', 'den', 'dem', 'des', 'auf', 'bei',
]);

/**
 * Grouping key for free text. "Robotik!", "robotik" and "3D Druck"/"3D-Druck"
 * collapse into one bucket; the most common original spelling is displayed.
 * Whitespace is dropped entirely so "St. Gallen" and "St.Gallen" line up.
 */
function groupKey(text) {
  return text
    .toLowerCase()
    .replace(/[.,;:!?"'`´()[\]{}\-_/]/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function tally(entries) {
  const buckets = new Map();
  for (const word of entries) {
    const key = groupKey(word);
    if (!key || STOPWORDS.has(key)) continue;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { count: 0, spellings: new Map() };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    const display = word.trim();
    bucket.spellings.set(display, (bucket.spellings.get(display) || 0) + 1);
  }
  return [...buckets.entries()]
    .map(([key, bucket]) => {
      const best = [...bucket.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
      return { key, word: best, count: bucket.count };
    })
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

export function labelsForParticipants(ids) {
  const map = new Map();
  if (ids.length === 0) return map;
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT participant_id, key, value FROM participant_labels WHERE participant_id IN (${placeholders})`)
    .all(...ids);
  for (const row of rows) {
    if (!map.has(row.participant_id)) map.set(row.participant_id, {});
    map.get(row.participant_id)[row.key] = row.value;
  }
  return map;
}

/**
 * Builds the result payload for a run.
 * `forAdmin` adds aliases and ignores the quiz reveal gate.
 */
export function aggregateRun(run, { forAdmin = false } = {}) {
  const definition = parse(run.definition, { questions: [] });
  const rows = db
    .prepare('SELECT * FROM responses WHERE run_id = ? ORDER BY created_at ASC')
    .all(run.id);

  const participantIds = [...new Set(rows.map((r) => r.participant_id))];
  const labelMap = labelsForParticipants(participantIds);
  const aliases = new Map();
  if (forAdmin && participantIds.length) {
    const placeholders = participantIds.map(() => '?').join(',');
    for (const row of db
      .prepare(`SELECT id, alias FROM participants WHERE id IN (${placeholders})`)
      .all(...participantIds)) {
      aliases.set(row.id, row.alias);
    }
  }

  const byQuestion = new Map();
  for (const row of rows) {
    if (!byQuestion.has(row.question_id)) byQuestion.set(row.question_id, []);
    byQuestion.get(row.question_id).push(row);
  }

  const joined = db
    .prepare('SELECT COUNT(*) AS c FROM run_participants WHERE run_id = ?')
    .get(run.id).c;

  const currentQuestion = definition.questions[run.current_index];
  const questions = definition.questions.map((question, index) => {
    const answers = byQuestion.get(question.id) || [];
    const values = answers.map((a) => ({ row: a, value: parse(a.value, {}) }));
    const isCurrent = index === run.current_index;
    // Quiz answers stay hidden until the presenter reveals them. Questions the
    // group has already moved past stay revealed.
    const gated =
      question.type === 'quiz' &&
      !forAdmin &&
      run.status !== 'closed' &&
      index >= run.current_index &&
      !(run.revealed && isCurrent);

    const base = {
      id: question.id,
      index,
      type: question.type,
      title: question.title,
      help: question.help,
      responseCount: answers.length,
      revealed: !gated,
    };

    if (gated) return base;

    switch (question.type) {
      case 'scale': {
        const counts = new Map();
        for (let v = question.scale.min; v <= question.scale.max; v += 1) counts.set(v, 0);
        let sum = 0;
        for (const { value } of values) {
          counts.set(value.value, (counts.get(value.value) || 0) + 1);
          sum += value.value;
        }
        return {
          ...base,
          scale: question.scale,
          average: answers.length ? Number((sum / answers.length).toFixed(2)) : null,
          distribution: [...counts.entries()].map(([value, count]) => ({ value, count })),
        };
      }
      case 'text': {
        return {
          ...base,
          answers: values
            .slice()
            .reverse()
            .map(({ row, value }) => ({
              id: row.id,
              text: value.value,
              at: row.created_at,
              labels: labelMap.get(row.participant_id) || {},
              ...(forAdmin ? { alias: aliases.get(row.participant_id) || '' } : {}),
            })),
        };
      }
      case 'wordcloud': {
        return { ...base, words: tally(values.flatMap(({ value }) => value.words || [])) };
      }
      case 'choice':
      case 'quiz': {
        const cfg = question.type === 'quiz' ? question.quiz : question.choice;
        const counts = new Map(cfg.options.map((o) => [o.id, 0]));
        for (const { value } of values) {
          for (const id of value.options || []) counts.set(id, (counts.get(id) || 0) + 1);
        }
        return {
          ...base,
          multiple: cfg.multiple,
          options: cfg.options.map((o) => ({
            id: o.id,
            label: o.label,
            emoji: o.emoji,
            count: counts.get(o.id) || 0,
            ...(question.type === 'quiz' ? { correct: Boolean(o.correct) } : {}),
          })),
          ...(question.type === 'quiz'
            ? { correctCount: answers.filter((a) => a.points > 0).length }
            : {}),
        };
      }
      default:
        return base;
    }
  });

  // Label overview for everyone in this run (not just those who answered a
  // text question), grouped the same way as word clouds.
  const runParticipantIds = db
    .prepare('SELECT participant_id FROM run_participants WHERE run_id = ?')
    .all(run.id)
    .map((r) => r.participant_id);
  const runLabels = new Map();
  for (const labels of labelsForParticipants(runParticipantIds).values()) {
    for (const [key, value] of Object.entries(labels)) {
      if (!runLabels.has(key)) runLabels.set(key, []);
      runLabels.get(key).push(value);
    }
  }
  const labels = [...runLabels.entries()].map(([key, values]) => ({
    key,
    values: tally(values).map((entry) => ({ value: entry.word, count: entry.count })),
  }));

  const hasQuiz = definition.questions.some((q) => q.type === 'quiz');
  const leaderboard = hasQuiz
    ? db
        .prepare(
          `SELECT rp.participant_id, rp.score, p.alias
             FROM run_participants rp JOIN participants p ON p.id = rp.participant_id
            WHERE rp.run_id = ? AND rp.score > 0
            ORDER BY rp.score DESC LIMIT 10`
        )
        .all(run.id)
        .map((r) => ({ alias: r.alias, score: r.score }))
    : [];

  return {
    run: {
      id: run.id,
      code: run.code,
      title: run.title,
      status: run.status,
      mode: run.mode,
      currentIndex: run.current_index,
      revealed: Boolean(run.revealed),
      createdAt: run.created_at,
      closedAt: run.closed_at,
      surveyId: run.survey_id,
    },
    definition: { title: definition.title, description: definition.description, settings: definition.settings },
    stats: {
      participants: joined,
      responses: rows.length,
      answeredCurrent: currentQuestion ? (byQuestion.get(currentQuestion.id) || []).length : 0,
      questionCount: definition.questions.length,
    },
    questions,
    labels,
    leaderboard,
  };
}

/** Cross-run view: which devices came back, and what labels they carry. */
export function participantsOverview({ limit = 500 } = {}) {
  const rows = db
    .prepare(
      `SELECT p.id, p.alias, p.created_at, p.last_seen_at,
              (SELECT COUNT(*) FROM run_participants rp WHERE rp.participant_id = p.id) AS runs,
              (SELECT COUNT(*) FROM responses r WHERE r.participant_id = p.id) AS responses
         FROM participants p
        ORDER BY runs DESC, p.last_seen_at DESC
        LIMIT ?`
    )
    .all(limit);

  const labelMap = labelsForParticipants(rows.map((r) => r.id));

  // Group label values the same way as word clouds, so "St. Gallen",
  // "st.gallen" and "St.Gallen" show up as one entry.
  const rawLabels = new Map();
  for (const row of db.prepare('SELECT key, value FROM participant_labels').all()) {
    if (!rawLabels.has(row.key)) rawLabels.set(row.key, []);
    rawLabels.get(row.key).push(row.value);
  }
  const labelCounts = new Map(
    [...rawLabels.entries()].map(([key, values]) => [
      key,
      tally(values).map((entry) => ({ value: entry.word, count: entry.count })),
    ])
  );

  return {
    participants: rows.map((row) => ({
      id: row.id,
      alias: row.alias,
      runs: row.runs,
      responses: row.responses,
      firstSeen: row.created_at,
      lastSeen: row.last_seen_at,
      labels: labelMap.get(row.id) || {},
    })),
    labelSummary: [...labelCounts.entries()].map(([key, values]) => ({
      key,
      values: values.sort((a, b) => b.count - a.count),
    })),
    totals: {
      participants: db.prepare('SELECT COUNT(*) AS c FROM participants').get().c,
      returning: db
        .prepare(
          'SELECT COUNT(*) AS c FROM (SELECT participant_id FROM run_participants GROUP BY participant_id HAVING COUNT(*) > 1)'
        )
        .get().c,
    },
  };
}

/** Flat CSV of every answer in a run — one row per participant per question. */
export function runToCsv(run) {
  const definition = parse(run.definition, { questions: [] });
  const questions = definition.questions;
  const rows = db.prepare('SELECT * FROM responses WHERE run_id = ?').all(run.id);
  const labelMap = labelsForParticipants([...new Set(rows.map((r) => r.participant_id))]);
  const labelKeys = [...new Set([...labelMap.values()].flatMap((l) => Object.keys(l)))].sort();

  const byParticipant = new Map();
  for (const row of rows) {
    if (!byParticipant.has(row.participant_id)) byParticipant.set(row.participant_id, new Map());
    byParticipant.get(row.participant_id).set(row.question_id, parse(row.value, {}));
  }

  const render = (question, value) => {
    if (!value) return '';
    switch (question.type) {
      case 'scale':
        return String(value.value ?? '');
      case 'text':
        return value.value ?? '';
      case 'wordcloud':
        return (value.words || []).join('; ');
      case 'choice':
      case 'quiz': {
        const cfg = question.type === 'quiz' ? question.quiz : question.choice;
        return (value.options || [])
          .map((id) => cfg.options.find((o) => o.id === id)?.label ?? id)
          .join('; ');
      }
      default:
        return '';
    }
  };

  const escape = (cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`;
  const header = ['teilnehmer', ...labelKeys.map((k) => `label_${k}`), ...questions.map((q) => q.title)];
  const lines = [header.map(escape).join(',')];

  let n = 1;
  for (const [participantId, answers] of byParticipant) {
    const labels = labelMap.get(participantId) || {};
    lines.push(
      [
        `TN-${String(n++).padStart(3, '0')}`,
        ...labelKeys.map((k) => labels[k] ?? ''),
        ...questions.map((q) => render(q, answers.get(q.id))),
      ]
        .map(escape)
        .join(',')
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
