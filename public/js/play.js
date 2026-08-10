/* Participant survey flow: self-paced or presenter-driven. */

import { $, el, clear, mount, api, toast, connectRun, mountHeader } from './common.js';

const code = decodeURIComponent(location.pathname.split('/')[2] || '').toUpperCase();
const view = $('#view');
const statusDot = $('#status');

const SMILEYS = ['😖', '🙁', '😐', '🙂', '😄'];

let data = null;
let index = 0;
let shownAt = Date.now();
let draft = null;
let timerHandle = null;
let expired = false;
let lastSignature = '';
let feedback = null; // self-paced quiz: right/wrong screen before moving on
let commitDraft = null; // lets an input flush pending text before submitting
const skipped = new Set(); // questions waved through — they must not come back

mountHeader();

/* ------------------------------------------------------------------- state */

const isPresenter = () => data?.run.mode === 'presenter';
const questions = () => data?.questions ?? [];
const answered = (question) => Boolean(data?.answers?.[question?.id]);

function signature(run) {
  return `${run.status}|${run.currentIndex}|${run.revealed}|${run.mode}`;
}

async function load() {
  try {
    data = await api(`/api/join/${encodeURIComponent(code)}`);
  } catch (err) {
    renderFatal(err.code === 'run_not_found' ? 'Diesen Code kennen wir nicht.' : 'Verbindung fehlgeschlagen.');
    return;
  }
  lastSignature = signature(data.run);
  if (isPresenter()) index = data.run.currentIndex;
  else index = firstUnanswered();
  resetQuestionState();
  render();
}

function firstUnanswered() {
  const list = questions();
  for (let i = 0; i < list.length; i += 1) {
    if (!answered(list[i]) && !skipped.has(list[i].id)) return i;
  }
  return list.length;
}

function resetQuestionState() {
  shownAt = Date.now();
  expired = false;
  draft = null;
  commitDraft = null;
  clearInterval(timerHandle);
  timerHandle = null;
}

/* ---------------------------------------------------------------- rendering */

function renderFatal(message) {
  clear(view).append(
    el(
      'div',
      { class: 'card stack center' },
      el('h1', {}, 'Ups'),
      el('p', { class: 'muted' }, message),
      el('a', { class: 'btn primary', href: '/' }, 'Zur Startseite')
    )
  );
}

function header() {
  const total = questions().length;
  const position = Math.min(index + 1, total);
  return el(
    'div',
    { class: 'stack', style: { marginBottom: '20px' } },
    el(
      'div',
      { class: 'row between' },
      el('span', { class: 'badge lavender' }, data.survey.title),
      el('span', { class: 'muted mono' }, `${position} / ${total}`)
    ),
    el('div', { class: 'progress-track' }, el('div', { class: 'progress-bar', style: { width: `${(position / total) * 100}%` } }))
  );
}

function render() {
  if (!data) return;
  clear(view);

  if (data.run.status === 'closed') return renderClosed();
  if (feedback) return renderFeedback();

  if (isPresenter()) index = data.run.currentIndex;
  const list = questions();

  if (!isPresenter() && index >= list.length) return renderDone();

  const question = list[index];
  if (!question) return renderWaiting('Gleich geht es los …');

  if (answered(question)) {
    if (isPresenter()) return renderAnswered(question);
    index = firstUnanswered();
    return render();
  }

  view.append(header(), questionCard(question));
}

function renderClosed() {
  view.append(
    el(
      'div',
      { class: 'card stack center' },
      el('h1', {}, 'Danke! 🎉'),
      el('p', { class: 'muted' }, 'Die Umfrage ist beendet.'),
      data.survey.settings?.showResultsToParticipants
        ? el('a', { class: 'btn primary', href: `/live/${code}` }, 'Ergebnisse ansehen')
        : null,
      data.me.score ? el('p', {}, el('span', { class: 'badge mint' }, `Dein Punktestand: ${data.me.score}`)) : null
    )
  );
}

function renderDone() {
  view.append(
    el(
      'div',
      { class: 'card stack center' },
      el('h1', {}, 'Danke fürs Mitmachen! 🙌'),
      el('p', { class: 'muted' }, 'Deine Antworten sind gespeichert – anonym.'),
      data.me.score ? el('p', {}, el('span', { class: 'badge mint' }, `Punkte: ${data.me.score}`)) : null,
      Object.keys(data.me.labels || {}).length
        ? el(
            'div',
            { class: 'chips', style: { justifyContent: 'center' } },
            Object.entries(data.me.labels).map(([key, value]) => el('span', { class: 'chip soft' }, `${key}: ${value}`))
          )
        : null,
      data.survey.settings?.showResultsToParticipants
        ? el('a', { class: 'btn primary', href: `/live/${code}` }, 'Live-Ergebnisse ansehen')
        : null
    )
  );
}

function renderFeedback() {
  const { question, points, correctOptions } = feedback;
  const correctLabels = question.quiz.options
    .filter((o) => correctOptions.includes(o.id))
    .map((o) => o.label)
    .join(', ');

  view.append(
    header(),
    el(
      'div',
      { class: 'card stack center' },
      el('div', { style: { fontSize: '3.4rem' } }, points > 0 ? '✅' : '❌'),
      el('h2', {}, points > 0 ? 'Richtig!' : 'Leider falsch'),
      points > 0
        ? el('span', { class: 'badge mint' }, `+${points} Punkte`)
        : el('p', { class: 'muted' }, `Richtig wäre: ${correctLabels}`),
      el(
        'button',
        {
          class: 'btn primary big',
          onclick: () => {
            feedback = null;
            index = firstUnanswered();
            resetQuestionState();
            render();
          },
        },
        'Weiter'
      )
    )
  );
}

function renderWaiting(message) {
  view.append(
    el(
      'div',
      { class: 'card stack center' },
      el('div', { style: { fontSize: '3rem' } }, '⏳'),
      el('h2', {}, message),
      el('p', { class: 'muted' }, `Teilnehmende: ${data.stats?.participants ?? '–'}`)
    )
  );
}

function renderAnswered(question) {
  const answer = data.answers[question.id];
  const revealed = data.run.revealed;
  const isQuiz = question.type === 'quiz';
  const correctIds = isQuiz ? question.quiz.options.filter((o) => o.correct).map((o) => o.id) : [];

  view.append(
    header(),
    el(
      'div',
      { class: 'card stack center' },
      isQuiz && revealed
        ? el(
            'div',
            { class: 'stack' },
            el('div', { style: { fontSize: '3rem' } }, answer.points > 0 ? '✅' : '❌'),
            el('h2', {}, answer.points > 0 ? 'Richtig!' : 'Leider falsch'),
            correctIds.length
              ? el(
                  'p',
                  { class: 'muted' },
                  `Richtig wäre: ${question.quiz.options
                    .filter((o) => correctIds.includes(o.id))
                    .map((o) => o.label)
                    .join(', ')}`
                )
              : null,
            answer.points > 0 ? el('span', { class: 'badge mint' }, `+${answer.points} Punkte`) : null
          )
        : el(
            'div',
            { class: 'stack' },
            el('div', { style: { fontSize: '3rem' } }, '✔️'),
            el('h2', {}, 'Antwort gespeichert'),
            el('p', { class: 'muted' }, 'Warte auf die nächste Frage …')
          )
    )
  );
}

/* ------------------------------------------------------------- question UI */

function questionCard(question) {
  const card = el('div', { class: 'card stack' });
  mount(
    card,
    el('div', { class: 'question-title' }, question.title),
    question.help ? el('p', { class: 'question-help' }, question.help) : null
  );

  const footer = el('div', { class: 'row end', style: { marginTop: '8px' } });
  const submitBtn = el('button', { class: 'btn primary big', disabled: true, onclick: () => submit(question) }, 'Weiter');
  const skipBtn = question.required
    ? null
    : el('button', { class: 'btn ghost', onclick: () => skip() }, 'Überspringen');

  const setReady = (ready) => {
    submitBtn.disabled = !ready || expired;
  };

  card.append(buildInput(question, { setReady, submit: () => submit(question) }));

  if (question.type === 'quiz' && question.quiz.timeLimit > 0) {
    card.append(timerBar(question, submitBtn));
  }

  mount(footer, skipBtn, submitBtn);
  card.append(footer);
  return card;
}

function timerBar(question, submitBtn) {
  const track = el('div', { class: 'progress-track' });
  const bar = el('div', { class: 'progress-bar', style: { width: '100%' } });
  const label = el('p', { class: 'hint mono' }, `${question.quiz.timeLimit}s`);
  track.append(bar);

  const total = question.quiz.timeLimit * 1000;
  timerHandle = setInterval(() => {
    const left = Math.max(0, total - (Date.now() - shownAt));
    bar.style.width = `${(left / total) * 100}%`;
    label.textContent = `${Math.ceil(left / 1000)}s`;
    if (left <= 0) {
      clearInterval(timerHandle);
      expired = true;
      submitBtn.disabled = true;
      label.textContent = 'Zeit abgelaufen';
    }
  }, 100);

  return el('div', { class: 'stack' }, track, label);
}

function buildInput(question, { setReady, submit: submitNow }) {
  switch (question.type) {
    case 'scale':
      return scaleInput(question, setReady);
    case 'text':
      return textInput(question, setReady);
    case 'wordcloud':
      return wordcloudInput(question, setReady);
    case 'choice':
      return choiceInput(question, question.choice, setReady);
    case 'quiz':
      return choiceInput(question, question.quiz, setReady, { instant: !question.quiz.multiple, submitNow });
    default:
      return el('p', { class: 'muted' }, 'Diesen Fragetyp kennen wir nicht.');
  }
}

function scaleInput(question, setReady) {
  const { min, max, style, minLabel, maxLabel } = question.scale;
  const row = el('div', { class: 'scale-row' });
  const buttons = [];

  for (let value = min; value <= max; value += 1) {
    const face =
      style === 'smiley'
        ? SMILEYS[Math.min(SMILEYS.length - 1, Math.round(((value - min) / Math.max(1, max - min)) * (SMILEYS.length - 1)))]
        : style === 'stars'
          ? '★'
          : String(value);
    const button = el(
      'button',
      {
        type: 'button',
        class: `scale-btn${style === 'stars' ? ' star' : ''}`,
        'aria-label': String(value),
        onclick: () => {
          draft = { value };
          buttons.forEach((btn, i) => {
            const btnValue = min + i;
            btn.classList.toggle('selected', style === 'stars' ? btnValue <= value : btnValue === value);
            btn.classList.toggle('filled', style === 'stars' && btnValue <= value);
          });
          setReady(true);
        },
      },
      face
    );
    buttons.push(button);
    row.append(button);
  }

  return el(
    'div',
    {},
    row,
    minLabel || maxLabel
      ? el('div', { class: 'scale-labels' }, el('span', {}, minLabel), el('span', {}, maxLabel))
      : null
  );
}

function textInput(question, setReady) {
  const cfg = question.text;
  const field = cfg.multiline
    ? el('textarea', { maxlength: cfg.maxLength, placeholder: cfg.placeholder || '' })
    : el('input', { type: 'text', maxlength: cfg.maxLength, placeholder: cfg.placeholder || '' });
  const counter = el('p', { class: 'hint mono' }, `0 / ${cfg.maxLength}`);

  field.addEventListener('input', () => {
    const value = field.value.trim();
    draft = value ? { value } : null;
    counter.textContent = `${field.value.length} / ${cfg.maxLength}`;
    setReady(Boolean(value));
  });

  setTimeout(() => field.focus(), 50);
  return el('div', {}, field, counter);
}

function wordcloudInput(question, setReady) {
  const cfg = question.wordcloud;
  const words = [];
  const chips = el('div', { class: 'chips' });
  const field = el('input', {
    type: 'text',
    maxlength: cfg.maxLength,
    placeholder: cfg.placeholder || 'Stichwort eingeben',
  });
  const addBtn = el('button', { type: 'button', class: 'btn ghost' }, 'Hinzufügen');
  const hint = el('p', { class: 'hint' }, `Bis zu ${cfg.maxWords} Stichworte. Enter zum Hinzufügen.`);

  const sync = () => {
    clear(chips);
    words.forEach((word, i) => {
      chips.append(
        el(
          'span',
          { class: 'chip' },
          word,
          el(
            'button',
            {
              type: 'button',
              'aria-label': `${word} entfernen`,
              onclick: () => {
                words.splice(i, 1);
                sync();
              },
            },
            '×'
          )
        )
      );
    });
    draft = words.length ? { words: [...words] } : null;
    setReady(words.length > 0);
    field.disabled = words.length >= cfg.maxWords;
    addBtn.disabled = field.disabled;
  };

  const add = () => {
    const value = field.value.trim();
    if (!value || words.length >= cfg.maxWords) return;
    if (!words.some((w) => w.toLowerCase() === value.toLowerCase())) words.push(value);
    field.value = '';
    sync();
    field.focus();
  };

  addBtn.addEventListener('click', add);
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    }
  });
  // Typing alone already enables "Weiter"; the word is committed on submit.
  field.addEventListener('input', () => setReady(words.length > 0 || field.value.trim().length > 0));
  commitDraft = add;

  setTimeout(() => field.focus(), 50);
  sync();
  return el('div', { class: 'stack' }, chips, el('div', { class: 'row' }, el('div', { style: { flex: '1 1 200px' } }, field), addBtn), hint);
}

function choiceInput(question, cfg, setReady, { instant = false, submitNow } = {}) {
  const selected = new Set();
  const buttons = new Map();

  const sync = () => {
    for (const [id, button] of buttons) button.classList.toggle('selected', selected.has(id));
    draft = selected.size ? { options: [...selected] } : null;
    setReady(selected.size > 0);
  };

  const wrap = el('div', { class: `options${cfg.options.length > 3 ? ' two' : ''}` });
  for (const option of cfg.options) {
    const button = el(
      'button',
      {
        type: 'button',
        class: 'option',
        onclick: () => {
          if (expired) return;
          if (cfg.multiple) {
            if (selected.has(option.id)) selected.delete(option.id);
            else selected.add(option.id);
          } else {
            selected.clear();
            selected.add(option.id);
          }
          sync();
          if (instant && !cfg.multiple) submitNow?.();
        },
      },
      option.emoji ? el('span', { class: 'emoji' }, option.emoji) : null,
      el('span', {}, option.label)
    );
    buttons.set(option.id, button);
    wrap.append(button);
  }

  if (cfg.multiple) wrap.append(el('p', { class: 'hint' }, 'Mehrere Antworten möglich.'));
  return wrap;
}

/* ------------------------------------------------------------------ actions */

function skip() {
  if (isPresenter()) return;
  const question = questions()[index];
  if (question) skipped.add(question.id);
  index = firstUnanswered();
  resetQuestionState();
  render();
}

async function submit(question) {
  // A word typed but not yet added with Enter should still count.
  commitDraft?.();
  if (!draft) return;
  const payload = draft;
  const elapsedMs = Date.now() - shownAt;
  draft = null;
  clearInterval(timerHandle);

  try {
    const result = await api(`/api/join/${encodeURIComponent(code)}/answer`, {
      method: 'POST',
      body: { questionId: question.id, value: payload, elapsedMs },
    });
    data.answers[question.id] = { ...payload, points: result.points ?? 0 };
    if (result.points) data.me.score = (data.me.score || 0) + result.points;
    if (!isPresenter()) index = firstUnanswered();
    resetQuestionState();

    if (!isPresenter() && question.type === 'quiz' && result.correctOptions) {
      feedback = { question, points: result.points ?? 0, correctOptions: result.correctOptions };
      render();
      return;
    }
    // The reveal may flip on this very answer — refetch so the correct options arrive.
    if (result.revealed && question.type === 'quiz') await refresh();
    else render();
  } catch (err) {
    if (err.code === 'already_answered') {
      await refresh();
      return;
    }
    if (err.code === 'run_closed') {
      await refresh();
      return;
    }
    if (err.code === 'question_not_active') {
      await refresh();
      return;
    }
    toast(err.message || 'Antwort konnte nicht gespeichert werden', { type: 'error' });
    draft = payload;
    render();
  }
}

async function refresh() {
  const previous = index;
  try {
    data = await api(`/api/join/${encodeURIComponent(code)}`);
  } catch {
    return;
  }
  lastSignature = signature(data.run);
  if (isPresenter()) index = data.run.currentIndex;
  else index = Math.max(previous, firstUnanswered());
  resetQuestionState();
  render();
}

/* --------------------------------------------------------------- websocket */

connectRun(code, 'participant', (message) => {
  if (!data) return;
  data.stats = message.stats;
  const next = signature(message.run);
  data.run = { ...data.run, ...message.run };
  if (next !== lastSignature) {
    lastSignature = next;
    refresh();
  }
}, {
  onStatus(state) {
    statusDot.className = `badge ${state === 'online' ? 'live' : ''}`;
    statusDot.textContent = state === 'online' ? 'verbunden' : 'offline';
  },
});

load();
