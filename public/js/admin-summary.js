import { $, el, clear, api, toast, formatDateTime } from './common.js';
import { adminHeader, statusBadge, backLink } from './admin-common.js';
import { renderQuestionResult, renderLeaderboard } from './results.js';

adminHeader('Umfragen');
backLink();

const runId = location.pathname.split('/')[3];
$('#control').href = `/admin/runs/${runId}`;
$('#csv').href = `/api/runs/${runId}/export.csv`;
$('#json').href = `/api/runs/${runId}/export.json`;
$('#print').addEventListener('click', () => window.print());

function renderStats(data) {
  const { run, stats, questions } = data;
  const answeredAll = questions.reduce((sum, q) => sum + q.responseCount, 0);
  const quota = stats.participants
    ? `${Math.round((answeredAll / (stats.participants * stats.questionCount)) * 100)}%`
    : '–';

  clear($('#stats')).append(
    el(
      'div',
      { class: 'row between' },
      el(
        'div',
        { class: 'stat-grid', style: { flex: '1 1 auto' } },
        el('div', { class: 'stat' }, el('div', { class: 'value mono' }, stats.participants), el('div', { class: 'label' }, 'Teilnehmende')),
        el('div', { class: 'stat' }, el('div', { class: 'value mono' }, answeredAll), el('div', { class: 'label' }, 'Antworten gesamt')),
        el('div', { class: 'stat' }, el('div', { class: 'value mono' }, stats.questionCount), el('div', { class: 'label' }, 'Fragen')),
        el('div', { class: 'stat' }, el('div', { class: 'value mono' }, quota), el('div', { class: 'label' }, 'Ausfüllquote'))
      ),
      statusBadge(run.status)
    )
  );
}

/** Labels of everyone in this run, e.g. the answers to "Woher kommst du?". */
function renderLabels(labels) {
  if (!labels?.length) return;
  $('#labels').append(
    el(
      'div',
      { class: 'card stack' },
      el('h3', { style: { margin: 0 } }, 'Labels der Teilnehmenden'),
      labels.map((entry) =>
        el(
          'div',
          {},
          el('strong', {}, entry.key),
          el(
            'div',
            { class: 'chips', style: { marginTop: '6px' } },
            entry.values.map((v) => el('span', { class: 'chip soft' }, `${v.value} · ${v.count}`))
          )
        )
      )
    )
  );
}

try {
  const data = await api(`/api/runs/${runId}`);
  $('#title').textContent = data.definition.title;
  $('#subtitle').textContent = `${data.run.title} · Code ${data.run.code} · gestartet ${formatDateTime(data.run.createdAt)}`;

  renderStats(data);
  renderLabels(data.labels);

  const host = $('#results');
  for (const question of data.questions) host.append(renderQuestionResult(question, { limit: 1000 }));
  const board = renderLeaderboard(data.leaderboard);
  if (board) host.append(board);
} catch (err) {
  toast(err.message, { type: 'error' });
}
