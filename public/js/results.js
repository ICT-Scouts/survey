/* Renders one aggregated question into DOM. Shared by live, presenter, summary. */

import { el, percent } from './common.js';

// Farben kommen aus dem CSS (.wc-0 … .wc-6), damit die dunkle Beamer-Ansicht
// eigene Werte setzen kann – sonst verschwinden Wörter im Hintergrund.
const CLOUD_SLOTS = 7;
const SMILEYS = ['😖', '🙁', '😐', '🙂', '😄'];

function smileyFor(value, min, max) {
  const span = Math.max(1, max - min);
  const idx = Math.round(((value - min) / span) * (SMILEYS.length - 1));
  return SMILEYS[Math.min(SMILEYS.length - 1, Math.max(0, idx))];
}

function barRow(label, count, total, { correct = null, muted = false } = {}) {
  const share = percent(count, total);
  return el(
    'div',
    { class: 'bar-row' },
    el('div', { class: 'bar-label' }, label, correct === true ? ' ✔' : ''),
    el(
      'div',
      { class: 'bar-track' },
      el('div', {
        class: `bar-fill${correct === true ? ' correct' : ''}${muted || correct === false ? ' muted' : ''}`,
        // A single vote should still be visible; zero must stay empty.
        style: { width: count > 0 ? `${Math.max(share, 2)}%` : '0%' },
      })
    ),
    el('div', { class: 'bar-value mono' }, `${count}`, el('span', { class: 'muted' }, ` (${share}%)`))
  );
}

export function renderWordcloud(words, { max = 60, scale = 1 } = {}) {
  if (!words?.length) return el('p', { class: 'empty' }, 'Noch keine Antworten.');
  const top = words.slice(0, max);
  const peak = top[0].count;
  const low = top[top.length - 1].count;
  const span = Math.max(1, peak - low);
  return el(
    'div',
    { class: 'wordcloud' },
    top.map((entry, index) => {
      const weight = (entry.count - low) / span;
      const size = (1 + weight * 2.2) * scale;
      return el(
        'span',
        {
          class: `wc-${index % CLOUD_SLOTS}`,
          style: { fontSize: `${size.toFixed(2)}rem` },
          title: `${entry.count}×`,
        },
        entry.word,
        entry.count > 1 ? el('sup', { class: 'muted', style: { fontSize: '0.5em' } }, ` ${entry.count}`) : null
      );
    })
  );
}

function renderScale(question) {
  const total = question.responseCount;
  const style = question.scale?.style || 'number';
  const rows = (question.distribution || []).map((bucket) => {
    let label = String(bucket.value);
    if (style === 'smiley') label = `${smileyFor(bucket.value, question.scale.min, question.scale.max)} ${bucket.value}`;
    if (style === 'stars') label = `${'★'.repeat(bucket.value)}`;
    return barRow(label, bucket.count, total);
  });
  return el(
    'div',
    {},
    question.average !== null && question.average !== undefined
      ? el(
          'div',
          { class: 'row', style: { marginBottom: '14px' } },
          el('span', { class: 'badge lavender' }, `Ø ${question.average.toFixed(2)}`),
          question.scale?.minLabel ? el('span', { class: 'muted' }, `${question.scale.minLabel} → ${question.scale.maxLabel}`) : null
        )
      : null,
    el('div', { class: 'bar-list' }, rows)
  );
}

function renderChoice(question) {
  const total = question.responseCount || 0;
  const anyCorrect = question.options?.some((o) => o.correct !== undefined);
  return el(
    'div',
    { class: 'bar-list' },
    (question.options || []).map((option) =>
      barRow(
        `${option.emoji ? `${option.emoji} ` : ''}${option.label}`,
        option.count,
        total,
        anyCorrect ? { correct: Boolean(option.correct) } : {}
      )
    )
  );
}

function renderText(question, { showAlias = false, limit = 200 } = {}) {
  if (!question.answers?.length) return el('p', { class: 'empty' }, 'Noch keine Antworten.');
  return el(
    'div',
    { class: 'answer-list' },
    question.answers.slice(0, limit).map((answer) =>
      el(
        'div',
        { class: 'answer-card' },
        el('div', {}, answer.text),
        Object.keys(answer.labels || {}).length || (showAlias && answer.alias)
          ? el(
              'div',
              { class: 'meta' },
              showAlias && answer.alias ? el('span', { class: 'chip soft' }, answer.alias) : null,
              Object.entries(answer.labels || {}).map(([key, value]) =>
                el('span', { class: 'chip soft' }, `${key}: ${value}`)
              )
            )
          : null
      )
    )
  );
}

/**
 * One result block: heading, response count, and the type-specific body.
 * `stage: true` drops the card chrome and scales everything up for the beamer.
 */
export function renderQuestionResult(question, options = {}) {
  const { stage = false } = options;

  const body = (() => {
    if (question.revealed === false) {
      return el(
        'div',
        { class: `notice info center${stage ? ' stage-locked' : ''}` },
        `🔒 Auflösung folgt – ${question.responseCount} Antwort${question.responseCount === 1 ? '' : 'en'} bisher`
      );
    }
    switch (question.type) {
      case 'scale':
        return renderScale(question);
      case 'choice':
      case 'quiz':
        return renderChoice(question);
      case 'wordcloud':
        return renderWordcloud(question.words, stage ? { scale: 1.9, max: 40 } : {});
      case 'text':
        return renderText(question, options);
      default:
        return el('p', { class: 'muted' }, 'Unbekannter Fragetyp.');
    }
  })();

  if (stage) {
    return el(
      'section',
      { class: 'result-block stage-block' },
      el('h2', { class: 'stage-question' }, question.title),
      question.help ? el('p', { class: 'stage-help' }, question.help) : null,
      el('div', { class: 'stage-body' }, body)
    );
  }

  return el(
    'section',
    { class: 'result-block card' },
    el(
      'div',
      { class: 'result-head' },
      el('h3', {}, `${question.index + 1}. ${question.title}`),
      el('span', { class: 'count mono' }, `${question.responseCount} Antworten`),
      options.badge ?? null
    ),
    question.help ? el('p', { class: 'muted' }, question.help) : null,
    body
  );
}

export function renderLeaderboard(entries) {
  if (!entries?.length) return null;
  return el(
    'section',
    { class: 'card' },
    el('h3', {}, '🏆 Rangliste'),
    el(
      'div',
      { class: 'leaderboard' },
      entries.map((entry, index) =>
        el(
          'div',
          { class: 'lb-row' },
          el('span', { class: 'rank' }, `${index + 1}.`),
          el('span', {}, entry.alias),
          el('span', { class: 'mono' }, `${entry.score}`)
        )
      )
    )
  );
}

export function renderStats(stats) {
  return el(
    'div',
    { class: 'stat-grid' },
    el('div', { class: 'stat' }, el('div', { class: 'value mono' }, stats.participants), el('div', { class: 'label' }, 'Teilnehmende')),
    el('div', { class: 'stat' }, el('div', { class: 'value mono' }, stats.responses), el('div', { class: 'label' }, 'Antworten')),
    el(
      'div',
      { class: 'stat' },
      el('div', { class: 'value mono' }, `${stats.answeredCurrent}/${stats.participants}`),
      el('div', { class: 'label' }, 'aktuelle Frage')
    )
  );
}
