import { $, el, clear, api, toast, copyText, connectRun } from './common.js';
import { confirmDialog } from './ui.js';
import { adminHeader, statusBadge, backLink } from './admin-common.js';
import { renderQuestionResult, renderLeaderboard, renderStats } from './results.js';

adminHeader('Umfragen');
backLink();

const runId = location.pathname.split('/')[3];
let state = null;
let socket = null;

const resultsHost = $('#results');

function joinUrl(code) {
  return `${location.origin}/j/${code}`;
}

async function control(action, extra = {}) {
  try {
    state = await api(`/api/runs/${runId}/control`, { method: 'POST', body: { action, ...extra } });
    render();
  } catch (err) {
    toast(err.message, { type: 'error' });
  }
}

function renderControls() {
  const { run, stats, questions } = state;
  const current = questions[run.currentIndex];

  $('#current').textContent = current
    ? `Frage ${run.currentIndex + 1} von ${stats.questionCount}: ${current.title} — ${stats.answeredCurrent}/${stats.participants} geantwortet`
    : 'Keine Frage aktiv';

  $('#prev').disabled = run.currentIndex === 0 || run.status === 'closed';
  $('#next').disabled = run.status === 'closed';
  $('#reveal').textContent = run.revealed ? 'Verbergen' : 'Auflösen';
  $('#reveal').disabled = run.status === 'closed';
  $('#close').textContent = run.status === 'closed' ? 'Wieder öffnen' : 'Abschliessen';

  const badge = statusBadge(run.status);
  clear($('#run-status')).replaceWith(badge);
  badge.id = 'run-status';

  const modeRow = clear($('#mode-row'));
  modeRow.append(
    el(
      'button',
      {
        class: `btn small ${run.mode === 'self' ? 'primary' : 'ghost'}`,
        onclick: () => control('mode', { mode: 'self' }),
      },
      'Selbstlauf'
    ),
    el(
      'button',
      {
        class: `btn small ${run.mode === 'presenter' ? 'primary' : 'ghost'}`,
        onclick: () => control('mode', { mode: 'presenter' }),
      },
      'Präsentation'
    )
  );

  const jump = clear($('#jump'));
  questions.forEach((question, index) => {
    jump.append(
      el(
        'button',
        {
          class: `btn small ${index === run.currentIndex ? 'primary' : 'ghost'}`,
          title: question.title,
          onclick: () => control('goto', { index }),
        },
        String(index + 1)
      )
    );
  });
}

function render() {
  if (!state) return;
  const { run, definition, stats, questions } = state;

  $('#title').textContent = definition.title;
  $('#subtitle').textContent = `${run.title} · Code ${run.code} · ${run.mode === 'presenter' ? 'Präsentationsmodus' : 'Selbstlauf'}`;
  $('#code').textContent = run.code;
  $('#join-url').textContent = joinUrl(run.code);
  $('#live-link').href = `/live/${run.code}`;
  $('#poster-link').href = `/admin/runs/${runId}/poster`;
  $('#summary-link').href = `/admin/runs/${runId}/summary`;
  $('#csv').href = `/api/runs/${runId}/export.csv`;
  $('#json').href = `/api/runs/${runId}/export.json`;

  renderControls();

  clear(resultsHost);
  resultsHost.append(el('div', { class: 'card' }, renderStats(stats)));
  for (const question of questions) {
    resultsHost.append(
      renderQuestionResult(question, {
        showAlias: true,
        badge:
          question.index === run.currentIndex
            ? el('span', { class: 'badge live' }, el('span', { class: 'dot pulse' }), 'aktiv')
            : null,
      })
    );
  }
  const board = renderLeaderboard(state.leaderboard);
  if (board) resultsHost.append(board);
}

/* ------------------------------------------------------------------ events */

$('#prev').addEventListener('click', () => control('prev'));
$('#next').addEventListener('click', () => control('next'));
$('#reveal').addEventListener('click', () => control(state?.run.revealed ? 'hide' : 'reveal'));
$('#close').addEventListener('click', () => control(state?.run.status === 'closed' ? 'reopen' : 'close'));
$('#copy-link').addEventListener('click', () => copyText(joinUrl(state.run.code)));

$('#reset').addEventListener('click', async () => {
  const ok = await confirmDialog('Alle Antworten dieses Durchlaufs löschen? Das lässt sich nicht rückgängig machen.', {
    confirmLabel: 'Zurücksetzen',
  });
  if (!ok) return;
  await api(`/api/runs/${runId}/reset`, { method: 'POST' });
  state = await api(`/api/runs/${runId}`);
  render();
  toast('Antworten zurückgesetzt');
});

document.addEventListener('keydown', (event) => {
  if (event.target.matches('input, textarea, select')) return;
  if (event.key === 'ArrowRight' || event.key === ' ') {
    event.preventDefault();
    control('next');
  }
  if (event.key === 'ArrowLeft') control('prev');
});

/* -------------------------------------------------------------------- boot */

api(`/api/runs/${runId}`)
  .then(async (payload) => {
    state = payload;
    render();

    const svg = await fetch(`/api/runs/${runId}/qr.svg`).then((r) => r.text());
    $('#qr').innerHTML = svg;

    socket = connectRun(payload.run.code, 'admin', (message) => {
      state = message;
      render();
    }, {
      onStatus(status) {
        const badge = $('#status');
        badge.className = `badge ${status === 'online' ? 'live' : ''}`;
        badge.textContent = status === 'online' ? 'live' : 'offline';
      },
    });
  })
  .catch((err) => toast(err.message, { type: 'error' }));

window.addEventListener('beforeunload', () => socket?.close());
