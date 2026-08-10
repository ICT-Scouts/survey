import { $, el, clear, api, toast, download, copyText, formatDateTime } from './common.js';
import { confirmDialog } from './ui.js';
import { adminHeader, statusBadge, backLink } from './admin-common.js';

adminHeader('Umfragen');
backLink();

const surveyId = location.pathname.split('/')[3];
const formView = $('#form-view');
const jsonView = $('#json-view');
const jsonArea = $('#json');
const errorBox = $('#error');

const TYPE_LABELS = {
  scale: 'Skala',
  text: 'Freitext',
  wordcloud: 'Wortwolke',
  choice: 'Auswahl',
  quiz: 'Quiz',
};

const DEFAULTS = {
  scale: { min: 1, max: 5, style: 'number', minLabel: '', maxLabel: '' },
  text: { multiline: true, maxLength: 500, placeholder: '' },
  wordcloud: { maxWords: 3, maxLength: 40, placeholder: '' },
  choice: { multiple: false, options: [{ id: 'a', label: 'Antwort A' }, { id: 'b', label: 'Antwort B' }] },
  quiz: {
    multiple: false,
    points: 1000,
    speedBonus: true,
    timeLimit: 30,
    options: [
      { id: 'a', label: 'Antwort A', correct: true },
      { id: 'b', label: 'Antwort B', correct: false },
    ],
  },
};

let definition = null;
let survey = null;
let tab = 'form';

/* -------------------------------------------------------------- small parts */

function field(label, control, hint) {
  return el('div', {}, el('label', { class: 'field' }, label), control, hint ? el('p', { class: 'hint' }, hint) : null);
}

function textField(label, value, onInput, { placeholder = '', hint = '' } = {}) {
  const input = el('input', { type: 'text', value: value ?? '', placeholder });
  input.addEventListener('input', () => onInput(input.value));
  return field(label, input, hint);
}

function numberField(label, value, onInput, { min, max } = {}) {
  const input = el('input', { type: 'number', value: String(value ?? 0), min, max });
  input.addEventListener('input', () => onInput(Number.parseInt(input.value, 10)));
  return field(label, input);
}

function checkboxField(label, checked, onChange) {
  const input = el('input', { type: 'checkbox', checked, style: { width: 'auto' } });
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'row', style: { fontWeight: '600', cursor: 'pointer' } }, input, el('span', {}, label));
}

function selectField(label, value, options, onChange) {
  const select = el(
    'select',
    {},
    options.map(([val, text]) => el('option', { value: val, selected: val === value }, text))
  );
  select.addEventListener('change', () => onChange(select.value));
  return field(label, select);
}

/* ---------------------------------------------------------------- rendering */

function renderMeta() {
  $('#title').textContent = definition.title || 'Umfrage';
  $('#meta').textContent = `${definition.questions.length} Fragen · zuletzt geändert ${formatDateTime(survey.updatedAt)}`;
  $('#export').href = `/api/surveys/${surveyId}/export`;
}

function renderForm() {
  clear(formView);
  renderMeta();

  formView.append(
    el(
      'div',
      { class: 'card stack' },
      textField('Titel', definition.title, (v) => {
        definition.title = v;
        $('#title').textContent = v;
      }),
      field(
        'Beschreibung',
        (() => {
          const area = el('textarea', { style: { minHeight: '70px' } }, definition.description || '');
          area.addEventListener('input', () => {
            definition.description = area.value;
          });
          return area;
        })()
      ),
      el(
        'div',
        { class: 'row' },
        checkboxField('Ergebnisse für Teilnehmende sichtbar', definition.settings.showResultsToParticipants, (v) => {
          definition.settings.showResultsToParticipants = v;
        }),
        checkboxField('Quiz automatisch auflösen, wenn alle geantwortet haben', definition.settings.autoReveal, (v) => {
          definition.settings.autoReveal = v;
        }),
        checkboxField('Antworten dürfen geändert werden', definition.settings.allowChangeAnswer, (v) => {
          definition.settings.allowChangeAnswer = v;
        })
      ),
      selectField(
        'Standardmodus',
        definition.settings.defaultMode,
        [
          ['self', 'Selbstlauf – alle klicken sich selbst durch'],
          ['presenter', 'Präsentation – alle sehen dieselbe Frage'],
        ],
        (v) => {
          definition.settings.defaultMode = v;
        }
      )
    )
  );

  definition.questions.forEach((question, index) => formView.append(questionCard(question, index)));

  formView.append(
    el(
      'div',
      { class: 'row' },
      Object.entries(TYPE_LABELS).map(([type, label]) =>
        el(
          'button',
          {
            class: 'btn ghost',
            onclick: () => {
              definition.questions.push({
                id: `q${definition.questions.length + 1}`,
                type,
                title: `Neue Frage (${label})`,
                help: '',
                required: false,
                [type]: structuredClone(DEFAULTS[type]),
              });
              renderForm();
            },
          },
          `+ ${label}`
        )
      )
    )
  );
}

function questionCard(question, index) {
  const move = (delta) => {
    const target = index + delta;
    if (target < 0 || target >= definition.questions.length) return;
    const [item] = definition.questions.splice(index, 1);
    definition.questions.splice(target, 0, item);
    renderForm();
  };

  const body = el('div', { class: 'stack', style: { marginTop: '12px' } });

  body.append(
    textField('Frage', question.title, (v) => {
      question.title = v;
    }),
    textField('Hilfetext (optional)', question.help, (v) => {
      question.help = v;
    }),
    el(
      'div',
      { class: 'row' },
      checkboxField('Pflichtfrage', question.required, (v) => {
        question.required = v;
      })
    ),
    textField('Label-Schlüssel (optional)', question.labelKey || '', (v) => {
      if (v.trim()) question.labelKey = v.trim();
      else delete question.labelKey;
    }, { placeholder: 'z.B. ort', hint: 'Die Antwort wird als Label am Gerät gespeichert und taucht bei "Teilnehmende" auf.' })
  );

  body.append(typeEditor(question));

  return el(
    'div',
    { class: 'card' },
    el(
      'div',
      { class: 'row between' },
      el(
        'div',
        { class: 'row' },
        el('span', { class: 'badge lavender' }, `${index + 1}`),
        el('span', { class: 'badge' }, TYPE_LABELS[question.type] || question.type),
        el('span', { class: 'muted mono' }, question.id)
      ),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'btn ghost small', onclick: () => move(-1), disabled: index === 0 }, '↑'),
        el(
          'button',
          { class: 'btn ghost small', onclick: () => move(1), disabled: index === definition.questions.length - 1 },
          '↓'
        ),
        el(
          'button',
          {
            class: 'btn danger small',
            onclick: async () => {
              const ok = await confirmDialog(`Frage ${index + 1} entfernen?`, { confirmLabel: 'Entfernen' });
              if (!ok) return;
              definition.questions.splice(index, 1);
              renderForm();
            },
          },
          'Entfernen'
        )
      )
    ),
    body
  );
}

function typeEditor(question) {
  switch (question.type) {
    case 'scale': {
      const cfg = (question.scale ??= structuredClone(DEFAULTS.scale));
      return el(
        'div',
        { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' } },
        numberField('Von', cfg.min, (v) => {
          cfg.min = v;
        }, { min: 0, max: 9 }),
        numberField('Bis', cfg.max, (v) => {
          cfg.max = v;
        }, { min: 1, max: 10 }),
        selectField('Darstellung', cfg.style, [
          ['number', 'Zahlen'],
          ['smiley', 'Smileys'],
          ['stars', 'Sterne'],
        ], (v) => {
          cfg.style = v;
        }),
        textField('Label links', cfg.minLabel, (v) => {
          cfg.minLabel = v;
        }),
        textField('Label rechts', cfg.maxLabel, (v) => {
          cfg.maxLabel = v;
        })
      );
    }
    case 'text': {
      const cfg = (question.text ??= structuredClone(DEFAULTS.text));
      return el(
        'div',
        { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' } },
        checkboxField('Mehrzeilig', cfg.multiline, (v) => {
          cfg.multiline = v;
        }),
        numberField('Max. Zeichen', cfg.maxLength, (v) => {
          cfg.maxLength = v;
        }, { min: 10, max: 2000 }),
        textField('Platzhalter', cfg.placeholder, (v) => {
          cfg.placeholder = v;
        })
      );
    }
    case 'wordcloud': {
      const cfg = (question.wordcloud ??= structuredClone(DEFAULTS.wordcloud));
      return el(
        'div',
        { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' } },
        numberField('Max. Stichworte', cfg.maxWords, (v) => {
          cfg.maxWords = v;
        }, { min: 1, max: 10 }),
        numberField('Max. Zeichen pro Wort', cfg.maxLength, (v) => {
          cfg.maxLength = v;
        }, { min: 3, max: 120 }),
        textField('Platzhalter', cfg.placeholder, (v) => {
          cfg.placeholder = v;
        })
      );
    }
    case 'choice':
    case 'quiz': {
      const isQuiz = question.type === 'quiz';
      const cfg = isQuiz
        ? (question.quiz ??= structuredClone(DEFAULTS.quiz))
        : (question.choice ??= structuredClone(DEFAULTS.choice));

      const optionRows = el('div', { class: 'stack' });
      const paint = () => {
        clear(optionRows);
        cfg.options.forEach((option, i) => {
          const label = el('input', { type: 'text', value: option.label });
          label.addEventListener('input', () => {
            option.label = label.value;
          });
          const emoji = el('input', { type: 'text', value: option.emoji || '', placeholder: '🙂', style: { width: '5em' } });
          emoji.addEventListener('input', () => {
            if (emoji.value.trim()) option.emoji = emoji.value.trim();
            else delete option.emoji;
          });
          optionRows.append(
            el(
              'div',
              { class: 'row' },
              el('span', { class: 'badge mono' }, option.id),
              el('div', { style: { flex: '1 1 200px' } }, label),
              emoji,
              isQuiz
                ? checkboxField('richtig', Boolean(option.correct), (v) => {
                    option.correct = v;
                  })
                : null,
              el(
                'button',
                {
                  class: 'btn danger small',
                  onclick: () => {
                    cfg.options.splice(i, 1);
                    paint();
                  },
                  disabled: cfg.options.length <= 1,
                },
                '×'
              )
            )
          );
        });
        optionRows.append(
          el(
            'button',
            {
              class: 'btn ghost small',
              onclick: () => {
                const next = String.fromCharCode(97 + cfg.options.length);
                cfg.options.push({ id: next, label: `Antwort ${next.toUpperCase()}`, ...(isQuiz ? { correct: false } : {}) });
                paint();
              },
            },
            '+ Option'
          )
        );
      };
      paint();

      return el(
        'div',
        { class: 'stack' },
        el(
          'div',
          { class: 'row' },
          checkboxField('Mehrfachauswahl', cfg.multiple, (v) => {
            cfg.multiple = v;
          }),
          isQuiz
            ? checkboxField('Schnelligkeitsbonus', cfg.speedBonus, (v) => {
                cfg.speedBonus = v;
              })
            : null
        ),
        isQuiz
          ? el(
              'div',
              { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' } },
              numberField('Punkte', cfg.points, (v) => {
                cfg.points = v;
              }, { min: 0, max: 10000 }),
              numberField('Zeitlimit (Sekunden, 0 = keins)', cfg.timeLimit, (v) => {
                cfg.timeLimit = v;
              }, { min: 0, max: 600 })
            )
          : null,
        el('label', { class: 'field' }, 'Antwortoptionen'),
        optionRows
      );
    }
    default:
      return el('p', { class: 'muted' }, 'Kein Editor für diesen Typ.');
  }
}

function renderRuns() {
  const host = $('#runs');
  clear(host);
  if (!survey.runs?.length) return;
  host.append(
    el('h2', {}, 'Durchläufe'),
    el(
      'div',
      { class: 'grid' },
      survey.runs.map((run) =>
        el(
          'div',
          { class: 'card stack' },
          el('div', { class: 'row between' }, el('strong', {}, run.title || run.code), statusBadge(run.status)),
          el('div', { class: 'joincode', style: { fontSize: '1.8rem' } }, run.code),
          el('p', { class: 'muted', style: { margin: 0 } }, `${run.participants} Teilnehmende · ${formatDateTime(run.createdAt)}`),
          el(
            'div',
            { class: 'row' },
            el('a', { class: 'btn ghost small', href: `/admin/runs/${run.id}` }, 'Steuerung'),
            el('a', { class: 'btn ghost small', href: `/admin/runs/${run.id}/summary` }, 'Auswertung')
          )
        )
      )
    )
  );
}

/* ------------------------------------------------------------------- tabs */

function setTab(next) {
  tab = next;
  formView.classList.toggle('hidden', tab !== 'form');
  jsonView.classList.toggle('hidden', tab !== 'json');
  $('#tab-form').classList.toggle('primary', tab === 'form');
  $('#tab-json').classList.toggle('primary', tab === 'json');
  if (tab === 'json') jsonArea.value = JSON.stringify(definition, null, 2);
}

$('#tab-form').addEventListener('click', () => {
  if (tab === 'json') applyJson({ silent: true });
  setTab('form');
});
$('#tab-json').addEventListener('click', () => setTab('json'));

function applyJson({ silent = false } = {}) {
  try {
    definition = JSON.parse(jsonArea.value);
    renderForm();
    if (!silent) toast('Übernommen');
    return true;
  } catch (err) {
    showError(`JSON ungültig: ${err.message}`);
    return false;
  }
}

$('#json-apply').addEventListener('click', () => {
  if (applyJson()) setTab('form');
});
$('#json-copy').addEventListener('click', () => copyText(jsonArea.value));

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.remove('hidden');
}

/* ------------------------------------------------------------------- save */

$('#save').addEventListener('click', async () => {
  errorBox.classList.add('hidden');
  if (tab === 'json' && !applyJson({ silent: true })) return;
  try {
    const result = await api(`/api/surveys/${surveyId}`, { method: 'PUT', body: { definition } });
    definition = result.definition;
    survey.updatedAt = new Date().toISOString();
    renderForm();
    if (tab === 'json') jsonArea.value = JSON.stringify(definition, null, 2);
    toast('Gespeichert');
  } catch (err) {
    showError(err.path ? `${err.path}: ${err.message}` : err.message);
  }
});

document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 's') {
    event.preventDefault();
    $('#save').click();
  }
});

/* ------------------------------------------------------------------- boot */

api(`/api/surveys/${surveyId}`)
  .then((data) => {
    survey = data;
    definition = data.definition;
    setTab('form');
    renderForm();
    renderRuns();
  })
  .catch((err) => showError(err.message));

// Fallback download in case the browser blocks the direct link.
$('#export').addEventListener('click', (event) => {
  if (!definition) return;
  event.preventDefault();
  download(`${(definition.title || 'umfrage').replace(/[^\w-]+/g, '-').toLowerCase()}.json`, JSON.stringify(definition, null, 2));
});
