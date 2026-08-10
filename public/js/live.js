/* Participant-facing live results. Auto-updates over websocket. */

import { $, el, clear, api, connectRun, mountHeader } from './common.js';
import { renderQuestionResult, renderLeaderboard, renderStats } from './results.js';

const code = decodeURIComponent(location.pathname.split('/')[2] || '').toUpperCase();
const view = $('#view');
const statusEl = $('#status');
const titleEl = $('#title');
const subtitleEl = $('#subtitle');
const toggleBtn = $('#toggle-all');
const fullscreenBtn = $('#fullscreen');

let state = null;
let showAll = null; // null = follow the run mode

mountHeader({ stage: true });

function effectiveShowAll() {
  if (showAll !== null) return showAll;
  return state?.run.mode !== 'presenter';
}

function render() {
  if (!state) return;
  clear(view);

  titleEl.textContent = state.definition.title || 'Live-Ergebnisse';
  subtitleEl.textContent = [state.run.title, `Code ${state.run.code}`].filter(Boolean).join(' · ');
  toggleBtn.textContent = effectiveShowAll() ? 'Nur aktuelle Frage' : 'Alle Fragen';

  view.append(
    el(
      'div',
      { class: 'card' },
      el(
        'div',
        { class: 'row between' },
        renderStats(state.stats),
        el(
          'div',
          { class: 'center' },
          el('div', { class: 'muted', style: { fontSize: '0.85rem' } }, 'Mitmachen:'),
          el('div', { class: 'joincode', style: { fontSize: '2rem' } }, state.run.code)
        )
      )
    )
  );

  if (state.run.status === 'closed') {
    view.append(el('div', { class: 'notice info center' }, 'Diese Umfrage ist abgeschlossen.'));
  }

  const list = effectiveShowAll()
    ? state.questions
    : state.questions.filter((q) => q.index === state.run.currentIndex);

  if (!list.length) {
    view.append(el('div', { class: 'empty' }, 'Noch keine Frage aktiv.'));
  } else {
    for (const question of list) {
      view.append(
        renderQuestionResult(question, {
          badge:
            question.index === state.run.currentIndex && state.run.status !== 'closed'
              ? el('span', { class: 'badge live' }, el('span', { class: 'dot pulse' }), 'aktiv')
              : null,
        })
      );
    }
  }

  const board = renderLeaderboard(state.leaderboard);
  if (board) view.append(board);
}

toggleBtn.addEventListener('click', () => {
  showAll = !effectiveShowAll();
  render();
});

fullscreenBtn.addEventListener('click', () => {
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
    } else if (status === 'error') {
      statusEl.className = 'badge';
      statusEl.textContent = error === 'results_hidden' ? 'Ergebnisse ausgeblendet' : 'Fehler';
      clear(view).append(
        el(
          'div',
          { class: 'card center' },
          el('h2', {}, error === 'results_hidden' ? 'Ergebnisse sind noch nicht freigegeben' : 'Umfrage nicht gefunden')
        )
      );
    } else {
      statusEl.className = 'badge';
      statusEl.textContent = 'offline';
    }
  },
});

// Initial paint before the socket delivers its first frame.
api(`/api/live/${encodeURIComponent(code)}`)
  .then((payload) => {
    if (!state) {
      state = payload;
      render();
    }
  })
  .catch(() => {});
