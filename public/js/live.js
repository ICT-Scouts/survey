/* Beamer-Ansicht: eine Frage gross im Bild, davor der QR-Code zum Beitreten. */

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
let forceQr = null; // null = automatisch, true/false = vom Publikum erzwungen
let qrMarkup = null;

const joinUrl = () => `${location.origin}/j/${code}`;

/** Vor der ersten Antwort gehört der QR-Code auf die Leinwand. */
function lobbyActive() {
  if (forceQr !== null) return forceQr;
  return state.run.status !== 'closed' && state.stats.responses === 0;
}

async function loadQr() {
  if (qrMarkup) return qrMarkup;
  const res = await fetch(`/api/qr/${encodeURIComponent(code)}`);
  qrMarkup = res.ok ? await res.text() : '';
  return qrMarkup;
}

/* ------------------------------------------------------------------ Ansichten */

function renderLobby() {
  const joined = state.stats.participants;
  view.append(
    el(
      'div',
      { class: 'lobby' },
      el('p', { class: 'lobby-kicker' }, 'Jetzt mitmachen'),
      el('div', { class: 'qr-box lobby-qr', id: 'lobby-qr' }),
      el(
        'div',
        { class: 'lobby-code' },
        el('span', { class: 'lobby-code-label' }, 'Code'),
        el('span', { class: 'joincode hero' }, state.run.code)
      ),
      el('p', { class: 'lobby-url mono' }, joinUrl().replace(/^https?:\/\//, '')),
      el(
        'p',
        { class: 'lobby-count' },
        joined === 0
          ? 'Warten auf die Ersten …'
          : `${joined} ${joined === 1 ? 'ist' : 'sind'} schon dabei`
      )
    )
  );
  loadQr().then((svg) => {
    const host = $('#lobby-qr');
    if (host && svg) host.innerHTML = svg;
  });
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
  for (const question of state.questions) {
    list.append(renderQuestionResult(question, { stage: true }));
  }
  const board = renderLeaderboard(state.leaderboard);
  if (board) list.append(board);
  view.append(list);
}

function renderFoot() {
  clear(foot);
  if (lobbyActive()) return;

  const question = state.questions.find((q) => q.index === state.run.currentIndex);
  foot.append(
    el(
      'div',
      { class: 'foot-join' },
      el('div', { class: 'foot-qr', id: 'foot-qr' }),
      el(
        'div',
        {},
        el('div', { class: 'foot-label' }, 'Mitmachen'),
        el('div', { class: 'foot-code mono' }, state.run.code)
      )
    ),
    el('div', { class: 'spacer' }),
    !showAll && question
      ? el('div', { class: 'foot-progress mono' }, `Frage ${question.index + 1} / ${state.stats.questionCount}`)
      : null,
    el(
      'div',
      { class: 'foot-count mono' },
      `${state.stats.participants} dabei · ${question ? question.responseCount : state.stats.responses} Antworten`
    )
  );
  loadQr().then((svg) => {
    const host = $('#foot-qr');
    if (host && svg) host.innerHTML = svg;
  });
}

/**
 * Kennzeichnet, was gerade auf der Leinwand steht. Ohne diesen Vergleich
 * würde jede eingehende Antwort das DOM neu aufbauen – die Wortwolke und die
 * Freitextkarten würden dann bei jedem Update neu einfliegen und flackern.
 */
function viewSignature() {
  if (!state) return '';
  if (lobbyActive()) return `lobby|${state.run.code}|${state.stats.participants}`;
  const shown = showAll
    ? state.questions
    : state.questions.find((q) => q.index === state.run.currentIndex) ?? state.questions[0];
  return JSON.stringify([showAll, state.run.status, state.run.currentIndex, shown]);
}

let lastSignature = null;

function render() {
  if (!state) return;

  const signature = viewSignature();
  if (signature === lastSignature) {
    // Nur Zähler und Fortschritt haben sich bewegt.
    renderFoot();
    return;
  }
  lastSignature = signature;

  clear(view);

  titleEl.textContent = state.definition.title || '';
  qrBtn.textContent = lobbyActive() ? 'Ergebnisse' : 'QR zeigen';
  allBtn.textContent = showAll ? 'Nur aktuelle' : 'Alle Fragen';
  allBtn.classList.toggle('hidden', lobbyActive());
  document.body.classList.toggle('is-lobby', lobbyActive());

  if (lobbyActive()) renderLobby();
  else if (showAll) renderAll();
  else renderFocus();

  if (state.run.status === 'closed' && !lobbyActive()) {
    view.append(el('p', { class: 'beamer-closed' }, 'Umfrage abgeschlossen — danke fürs Mitmachen!'));
  }

  renderFoot();
}

/* -------------------------------------------------------------------- Events */

qrBtn.addEventListener('click', () => {
  forceQr = !lobbyActive();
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
  // Ohne manuelle Auswahl wechselt die Lobby von selbst zur ersten Antwort.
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
