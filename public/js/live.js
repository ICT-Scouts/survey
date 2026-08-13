/* Beamer-Ansicht.
   Selbstlauf: QR-Code gross, daneben der Fortschritt je Frage.
   Präsentation: die aktuelle Frage gross, QR nur bis zur ersten Antwort. */

import { $, el, clear, api, connectRun } from './common.js';
import { renderQuestionResult, renderLeaderboard } from './results.js';

const code = decodeURIComponent(location.pathname.split('/')[2] || '').toUpperCase();
const view = $('#view');
const foot = $('#foot');
const statusEl = $('#status');
const titleEl = $('#survey-title');
const qrBtn = $('#toggle-qr');
const allBtn = $('#toggle-all');

let state = null;
let showAll = false;
let override = null; // null = automatisch, sonst 'join' | 'results'
let qrMarkup = null;

const joinUrl = () => `${location.origin}/j/${code}`;

/**
 * Im Selbstlauf sitzt jede Person auf einer anderen Frage – eine einzelne
 * Frage auf der Leinwand sagt dort nichts aus. Deshalb bleibt dort der
 * QR-Code stehen, bis jemand bewusst umschaltet.
 */
function autoView() {
  if (state.run.status === 'closed') return 'results';
  if (state.run.mode === 'self') return 'join';
  return state.stats.responses === 0 ? 'join' : 'results';
}

const currentView = () => override ?? autoView();

async function loadQr() {
  if (qrMarkup !== null) return qrMarkup;
  const res = await fetch(`/api/qr/${encodeURIComponent(code)}`);
  qrMarkup = res.ok ? await res.text() : '';
  return qrMarkup;
}

function mountQr(selector) {
  loadQr().then((svg) => {
    const host = $(selector);
    if (host && svg) host.innerHTML = svg;
  });
}

/* ------------------------------------------------------------------ Ansichten */

function joinPanel() {
  return el(
    'div',
    { class: 'join-panel' },
    el('p', { class: 'lobby-kicker' }, 'Jetzt mitmachen'),
    el('div', { class: 'qr-box lobby-qr', id: 'lobby-qr' }),
    el(
      'div',
      { class: 'lobby-code' },
      el('span', { class: 'lobby-code-label' }, 'Code'),
      el('span', { class: 'joincode hero' }, state.run.code)
    ),
    el('p', { class: 'lobby-url mono' }, joinUrl().replace(/^https?:\/\//, ''))
  );
}

/** Ein Balken je Frage: wie viele der Anwesenden sie schon beantwortet haben. */
function progressPanel() {
  const total = state.stats.participants;
  const done = state.questions.filter((q) => q.responseCount >= total).length;

  return el(
    'div',
    { class: 'progress-panel' },
    el(
      'div',
      { class: 'progress-head' },
      el('h2', {}, 'Fortschritt'),
      el('span', { class: 'progress-people' }, `${total} ${total === 1 ? 'Gerät' : 'Geräte'} dabei`)
    ),
    el(
      'div',
      { class: 'progress-list' },
      state.questions.map((question) => {
        const share = total ? Math.round((question.responseCount / total) * 100) : 0;
        const complete = total > 0 && question.responseCount >= total;
        return el(
          'div',
          { class: `progress-item${complete ? ' complete' : ''}` },
          el(
            'div',
            { class: 'progress-label' },
            el('span', { class: 'progress-index mono' }, `${question.index + 1}`),
            el('span', { class: 'progress-title' }, question.title),
            el('span', { class: 'progress-count mono' }, `${question.responseCount}/${total}`)
          ),
          el(
            'div',
            { class: 'progress-track' },
            el('div', { class: 'progress-bar', style: { width: `${share}%` } })
          )
        );
      })
    ),
    el(
      'p',
      { class: 'progress-foot' },
      done === state.questions.length && total > 0
        ? 'Alle Fragen von allen beantwortet 🎉'
        : `${done} von ${state.questions.length} Fragen vollständig`
    )
  );
}

function renderJoin() {
  const waiting = state.stats.participants === 0;
  view.append(
    el(
      'div',
      { class: `join-stage${waiting ? ' waiting' : ''}` },
      joinPanel(),
      waiting
        ? el('p', { class: 'lobby-count' }, 'Warten auf die Ersten …')
        : progressPanel()
    )
  );
  mountQr('#lobby-qr');
}

function renderFocus() {
  const question = state.questions.find((q) => q.index === state.run.currentIndex) ?? state.questions[0];
  if (!question) {
    view.append(el('p', { class: 'empty' }, 'Keine Frage aktiv.'));
    return;
  }
  view.append(renderQuestionResult(question, { stage: true }));
}

function renderAll() {
  const list = el('div', { class: 'beamer-scroll' });
  for (const question of state.questions) list.append(renderQuestionResult(question, { stage: true }));
  const board = renderLeaderboard(state.leaderboard);
  if (board) list.append(board);
  view.append(list);
}

function renderFoot() {
  clear(foot);
  if (currentView() === 'join') return;

  const question = state.questions.find((q) => q.index === state.run.currentIndex);
  foot.append(
    el(
      'div',
      { class: 'foot-join' },
      el('div', { class: 'foot-qr', id: 'foot-qr' }),
      el('div', {}, el('div', { class: 'foot-label' }, 'Mitmachen'), el('div', { class: 'foot-code mono' }, state.run.code))
    ),
    el('div', { class: 'spacer' }),
    !showAll && question
      ? el('div', { class: 'foot-progress mono' }, `Frage ${question.index + 1} / ${state.stats.questionCount}`)
      : null,
    el(
      'div',
      { class: 'foot-count mono' },
      `${state.stats.participants} dabei · ${question && !showAll ? question.responseCount : state.stats.responses} Antworten`
    )
  );
  mountQr('#foot-qr');
}

/**
 * Kennzeichnet, was gerade auf der Leinwand steht. Ohne diesen Vergleich
 * würde jede eingehende Antwort das DOM neu aufbauen – Wortwolke und
 * Freitextkarten würden bei jedem Update neu einfliegen und flackern.
 */
function viewSignature() {
  if (!state) return '';
  const mode = currentView();
  if (mode === 'join') {
    return JSON.stringify([
      'join',
      state.run.code,
      state.stats.participants,
      state.questions.map((q) => q.responseCount),
    ]);
  }
  const shown = showAll
    ? state.questions
    : state.questions.find((q) => q.index === state.run.currentIndex) ?? state.questions[0];
  return JSON.stringify([mode, showAll, state.run.status, state.run.currentIndex, shown]);
}

let lastSignature = null;

function render() {
  if (!state) return;

  const mode = currentView();
  titleEl.textContent = state.definition.title || '';
  qrBtn.textContent = mode === 'join' ? 'Ergebnisse' : 'QR zeigen';
  allBtn.classList.toggle('hidden', mode === 'join');
  allBtn.textContent = showAll ? 'Nur aktuelle' : 'Alle Fragen';
  document.body.classList.toggle('is-join', mode === 'join');

  const signature = viewSignature();
  if (signature !== lastSignature) {
    lastSignature = signature;
    clear(view);
    if (mode === 'join') renderJoin();
    else if (showAll) renderAll();
    else renderFocus();

    if (state.run.status === 'closed' && mode !== 'join') {
      view.append(el('p', { class: 'beamer-closed' }, 'Umfrage abgeschlossen — danke fürs Mitmachen!'));
    }
  }

  renderFoot();
}

/* -------------------------------------------------------------------- Events */

qrBtn.addEventListener('click', () => {
  override = currentView() === 'join' ? 'results' : 'join';
  render();
});

allBtn.addEventListener('click', () => {
  showAll = !showAll;
  render();
});

$('#fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
});

connectRun(code, 'live', (message) => {
  state = message;
  render();
}, {
  onStatus(status, error) {
    if (status === 'online') {
      statusEl.className = 'badge live';
      statusEl.textContent = 'live';
      return;
    }
    if (status === 'error') {
      statusEl.className = 'badge';
      statusEl.textContent = error === 'results_hidden' ? 'ausgeblendet' : 'Fehler';
      clear(view).append(
        el(
          'h2',
          { class: 'stage-question' },
          error === 'results_hidden' ? 'Ergebnisse sind noch nicht freigegeben' : 'Umfrage nicht gefunden'
        )
      );
      clear(foot);
      return;
    }
    statusEl.className = 'badge';
    statusEl.textContent = 'offline';
  },
});

// Erster Aufbau, bevor der Socket seinen ersten Frame liefert.
api(`/api/live/${encodeURIComponent(code)}`)
  .then((payload) => {
    if (!state) {
      state = payload;
      render();
    }
  })
  .catch(() => {});
