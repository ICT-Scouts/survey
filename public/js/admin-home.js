import { $, el, clear, api, toast, formatDateTime } from './common.js';
import { askText, confirmDialog } from './ui.js';
import { adminHeader, statusBadge } from './admin-common.js';

adminHeader('Umfragen');

const surveysHost = $('#surveys');
const runsHost = $('#runs');
const activeHost = $('#active');

async function refresh() {
  const [{ surveys }, { runs }] = await Promise.all([api('/api/surveys'), api('/api/runs')]);
  renderActive(runs.filter((r) => r.status === 'live'));
  renderSurveys(surveys);
  renderRuns(runs);
}

function renderActive(runs) {
  clear(activeHost);
  if (!runs.length) return;
  activeHost.append(
    el('h2', {}, 'Läuft gerade'),
    el(
      'div',
      { class: 'grid' },
      runs.map((run) =>
        el(
          'a',
          { class: 'card lavender', href: `/admin/runs/${run.id}` },
          el('div', { class: 'row between' }, el('strong', {}, run.surveyTitle || 'Umfrage'), statusBadge(run.status)),
          el('div', { class: 'joincode', style: { fontSize: '2.4rem', margin: '10px 0' } }, run.code),
          el('div', { class: 'muted' }, `${run.title} · ${run.participants} Teilnehmende · ${run.responses} Antworten`)
        )
      )
    )
  );
}

function renderSurveys(surveys) {
  clear(surveysHost);
  if (!surveys.length) {
    surveysHost.append(el('p', { class: 'empty' }, 'Noch keine Umfrage. Leg eine an oder importiere JSON.'));
    return;
  }
  for (const survey of surveys) {
    surveysHost.append(
      el(
        'div',
        { class: 'card stack' },
        el('h3', { style: { marginBottom: '2px' } }, survey.title),
        el('p', { class: 'muted', style: { margin: 0 } }, survey.description || '—'),
        el(
          'div',
          { class: 'row' },
          el('span', { class: 'badge' }, `${survey.questionCount} Fragen`),
          el('span', { class: 'badge' }, `${survey.runCount} Durchläufe`)
        ),
        el(
          'div',
          { class: 'row' },
          el('button', { class: 'btn primary small', onclick: () => startRun(survey) }, 'Starten'),
          el('a', { class: 'btn ghost small', href: `/admin/surveys/${survey.id}` }, 'Bearbeiten'),
          el(
            'a',
            { class: 'btn ghost small', href: `/api/surveys/${survey.id}/export` },
            'Export'
          ),
          el(
            'button',
            {
              class: 'btn ghost small',
              onclick: async () => {
                await api(`/api/surveys/${survey.id}/duplicate`, { method: 'POST' });
                toast('Kopie erstellt');
                refresh();
              },
            },
            'Kopieren'
          ),
          el(
            'button',
            {
              class: 'btn danger small',
              onclick: async () => {
                const ok = await confirmDialog(`"${survey.title}" wirklich löschen? Bereits gestartete Durchläufe bleiben erhalten.`);
                if (!ok) return;
                await api(`/api/surveys/${survey.id}`, { method: 'DELETE' });
                refresh();
              },
            },
            'Löschen'
          )
        )
      )
    );
  }
}

function renderRuns(runs) {
  clear(runsHost);
  if (!runs.length) {
    runsHost.append(el('tr', {}, el('td', { colspan: '8', class: 'muted' }, 'Noch keine Durchläufe.')));
    return;
  }
  for (const run of runs) {
    runsHost.append(
      el(
        'tr',
        {},
        el('td', {}, el('a', { href: `/admin/runs/${run.id}` }, run.title || '–')),
        el('td', {}, run.surveyTitle || '—'),
        el('td', { class: 'mono' }, run.code),
        el('td', {}, statusBadge(run.status)),
        el('td', { class: 'mono' }, String(run.participants)),
        el('td', { class: 'mono' }, String(run.responses)),
        el('td', { class: 'muted' }, formatDateTime(run.createdAt)),
        el(
          'td',
          {},
          el(
            'div',
            { class: 'row end' },
            el('a', { class: 'btn ghost small', href: `/admin/runs/${run.id}/summary` }, 'Auswertung'),
            el(
              'button',
              {
                class: 'btn danger small',
                onclick: async () => {
                  const ok = await confirmDialog('Durchlauf inklusive aller Antworten löschen?');
                  if (!ok) return;
                  await api(`/api/runs/${run.id}`, { method: 'DELETE' });
                  refresh();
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

async function startRun(survey) {
  const title = await askText(`"${survey.title}" starten`, {
    label: 'Titel für diesen Durchlauf',
    value: new Date().toLocaleDateString('de-CH'),
    confirmLabel: 'Starten',
  });
  if (title === null) return;
  const { id } = await api(`/api/surveys/${survey.id}/runs`, { method: 'POST', body: { title } });
  location.href = `/admin/runs/${id}`;
}

$('#create').addEventListener('click', async () => {
  const title = await askText('Neue Umfrage', { label: 'Titel', placeholder: 'z.B. Tagesfeedback', confirmLabel: 'Anlegen' });
  if (!title) return;
  const { id } = await api('/api/surveys', { method: 'POST', body: { title } });
  location.href = `/admin/surveys/${id}`;
});

$('#import').addEventListener('click', () => $('#file').click());

$('#file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const definition = JSON.parse(await file.text());
    const { id } = await api('/api/surveys/import', { method: 'POST', body: { definition } });
    toast('Importiert');
    location.href = `/admin/surveys/${id}`;
  } catch (err) {
    toast(err.message || 'Import fehlgeschlagen', { type: 'error' });
  } finally {
    event.target.value = '';
  }
});

refresh().catch((err) => toast(err.message, { type: 'error' }));
