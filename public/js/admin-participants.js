import { $, el, clear, api, toast, formatDateTime } from './common.js';
import { confirmDialog } from './ui.js';
import { adminHeader } from './admin-common.js';

adminHeader('Teilnehmende');

const rowsHost = $('#rows');
let data = null;

function renderStats() {
  const rate = data.totals.participants
    ? `${Math.round((data.totals.returning / data.totals.participants) * 100)}%`
    : '–';
  clear($('#stats')).append(
    el(
      'div',
      { class: 'stat-grid' },
      el('div', { class: 'stat' }, el('div', { class: 'value mono' }, data.totals.participants), el('div', { class: 'label' }, 'Geräte gesamt')),
      el('div', { class: 'stat' }, el('div', { class: 'value mono' }, data.totals.returning), el('div', { class: 'label' }, 'mehrfach dabei')),
      el('div', { class: 'stat' }, el('div', { class: 'value mono' }, rate), el('div', { class: 'label' }, 'Wiederkehrquote'))
    )
  );
}

function renderLabelSummary() {
  const host = clear($('#labels'));
  if (!data.labelSummary.length) return;
  host.append(
    el(
      'div',
      { class: 'card stack' },
      el('h3', { style: { margin: 0 } }, 'Labels'),
      data.labelSummary.map((entry) =>
        el(
          'div',
          {},
          el('strong', {}, entry.key),
          el(
            'div',
            { class: 'chips', style: { marginTop: '6px' } },
            entry.values.slice(0, 40).map((v) => el('span', { class: 'chip soft' }, `${v.value} · ${v.count}`))
          )
        )
      )
    )
  );
}

function renderRows(filter = '') {
  const needle = filter.trim().toLowerCase();
  const list = data.participants.filter((p) => {
    if (!needle) return true;
    return [p.alias, ...Object.entries(p.labels).flat()].join(' ').toLowerCase().includes(needle);
  });

  $('#count').textContent = `${list.length} von ${data.participants.length}`;
  clear(rowsHost);
  if (!list.length) {
    rowsHost.append(el('tr', {}, el('td', { colspan: '6', class: 'muted' }, 'Nichts gefunden.')));
    return;
  }

  for (const participant of list) {
    rowsHost.append(
      el(
        'tr',
        {},
        el('td', {}, el('strong', {}, participant.alias)),
        el(
          'td',
          {},
          el(
            'div',
            { class: 'chips' },
            Object.entries(participant.labels).map(([key, value]) => el('span', { class: 'chip soft' }, `${key}: ${value}`))
          )
        ),
        el('td', { class: 'mono' }, String(participant.runs)),
        el('td', { class: 'mono' }, String(participant.responses)),
        el('td', { class: 'muted' }, formatDateTime(participant.lastSeen)),
        el(
          'td',
          {},
          el(
            'div',
            { class: 'row end' },
            el('button', { class: 'btn ghost small', onclick: () => showDetail(participant.id) }, 'Details'),
            el(
              'button',
              {
                class: 'btn danger small',
                onclick: async () => {
                  const ok = await confirmDialog('Gerät und alle zugehörigen Antworten löschen?');
                  if (!ok) return;
                  await api(`/api/participants/${participant.id}`, { method: 'DELETE' });
                  await load();
                },
              },
              'Löschen'
            )
          )
        )
      )
    );
  }
}

async function showDetail(id) {
  const detail = await api(`/api/participants/${id}`);
  clear($('#detail-body')).append(
    el('h2', {}, detail.alias),
    el('p', { class: 'muted' }, `Erstmals ${formatDateTime(detail.firstSeen)} · zuletzt ${formatDateTime(detail.lastSeen)}`),
    el(
      'div',
      { class: 'chips', style: { marginBottom: '16px' } },
      Object.entries(detail.labels).map(([key, value]) => el('span', { class: 'chip' }, `${key}: ${value}`))
    ),
    el('h3', {}, 'Teilnahmen'),
    detail.runs.length
      ? el(
          'div',
          { class: 'stack' },
          detail.runs.map((run) =>
            el(
              'div',
              { class: 'row between' },
              el('a', { href: `/admin/runs/${run.id}/summary` }, `${run.surveyTitle || 'Umfrage'} – ${run.title}`),
              el('span', { class: 'muted mono' }, formatDateTime(run.createdAt))
            )
          )
        )
      : el('p', { class: 'muted' }, 'Keine.'),
    el(
      'div',
      { class: 'row end', style: { marginTop: '20px' } },
      el('button', { class: 'btn ghost', onclick: () => $('#detail').close() }, 'Schliessen')
    )
  );
  $('#detail').showModal();
}

async function load() {
  data = await api('/api/participants');
  renderStats();
  renderLabelSummary();
  renderRows($('#search').value);
}

$('#search').addEventListener('input', (event) => renderRows(event.target.value));
$('#detail').addEventListener('click', (event) => {
  if (event.target.id === 'detail') $('#detail').close();
});

load().catch((err) => toast(err.message, { type: 'error' }));
