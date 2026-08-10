import crypto from 'node:crypto';

export const QUESTION_TYPES = ['scale', 'text', 'wordcloud', 'choice', 'quiz'];
export const SCALE_STYLES = ['number', 'smiley', 'stars'];

export class ValidationError extends Error {
  constructor(message, path) {
    super(message);
    this.name = 'ValidationError';
    this.path = path;
  }
}

const fail = (path, message) => {
  throw new ValidationError(message, path);
};

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback);
const bool = (value, fallback = false) => (typeof value === 'boolean' ? value : fallback);

function int(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function slugId(raw, used, prefix) {
  let candidate = str(raw)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (!candidate) candidate = `${prefix}${used.size + 1}`;
  let unique = candidate;
  let n = 2;
  while (used.has(unique)) unique = `${candidate}-${n++}`;
  used.add(unique);
  return unique;
}

function normalizeOptions(raw, path, { withCorrect = false } = {}) {
  if (!Array.isArray(raw) || raw.length === 0) fail(path, 'braucht mindestens eine Antwortoption');
  if (raw.length > 12) fail(path, 'maximal 12 Antwortoptionen');
  const used = new Set();
  const options = raw.map((item, index) => {
    const source = typeof item === 'string' ? { label: item } : item ?? {};
    const label = str(source.label ?? source.text ?? source.title);
    if (!label) fail(`${path}[${index}]`, 'Antwortoption braucht einen Text');
    const option = {
      id: slugId(source.id ?? label, used, 'o'),
      label: label.slice(0, 200),
    };
    if (str(source.emoji)) option.emoji = str(source.emoji).slice(0, 8);
    if (withCorrect) option.correct = bool(source.correct);
    return option;
  });
  if (withCorrect && !options.some((o) => o.correct)) {
    fail(path, 'Quizfrage braucht mindestens eine richtige Antwort');
  }
  return options;
}

function normalizeQuestion(raw, index, usedIds) {
  const path = `questions[${index}]`;
  if (!raw || typeof raw !== 'object') fail(path, 'Frage muss ein Objekt sein');

  const type = str(raw.type, 'text');
  if (!QUESTION_TYPES.includes(type)) {
    fail(path, `unbekannter Fragetyp "${type}" (erlaubt: ${QUESTION_TYPES.join(', ')})`);
  }
  const title = str(raw.title ?? raw.text ?? raw.question);
  if (!title) fail(path, 'Frage braucht einen Titel');

  const question = {
    id: slugId(raw.id ?? `q${index + 1}`, usedIds, 'q'),
    type,
    title: title.slice(0, 400),
    help: str(raw.help ?? raw.description).slice(0, 400),
    required: bool(raw.required),
  };

  // Any question can feed a participant label, e.g. "Woher kommst du?" -> ort.
  const labelKey = str(raw.labelKey).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (labelKey) question.labelKey = labelKey.slice(0, 32);

  switch (type) {
    case 'scale': {
      const cfg = raw.scale ?? {};
      const min = int(cfg.min, 1, { min: 0, max: 9 });
      const max = int(cfg.max, 5, { min: min + 1, max: min + 10 });
      const style = SCALE_STYLES.includes(str(cfg.style)) ? str(cfg.style) : 'number';
      question.scale = {
        min,
        max,
        style,
        minLabel: str(cfg.minLabel).slice(0, 60),
        maxLabel: str(cfg.maxLabel).slice(0, 60),
      };
      break;
    }
    case 'text': {
      const cfg = raw.text ?? {};
      question.text = {
        multiline: bool(cfg.multiline, true),
        maxLength: int(cfg.maxLength, 500, { min: 10, max: 2000 }),
        placeholder: str(cfg.placeholder).slice(0, 120),
      };
      break;
    }
    case 'wordcloud': {
      const cfg = raw.wordcloud ?? {};
      question.wordcloud = {
        maxWords: int(cfg.maxWords, 3, { min: 1, max: 10 }),
        maxLength: int(cfg.maxLength, 40, { min: 3, max: 120 }),
        placeholder: str(cfg.placeholder).slice(0, 120),
      };
      break;
    }
    case 'choice': {
      const cfg = raw.choice ?? {};
      question.choice = {
        multiple: bool(cfg.multiple),
        options: normalizeOptions(cfg.options, `${path}.choice.options`),
      };
      break;
    }
    case 'quiz': {
      const cfg = raw.quiz ?? {};
      question.quiz = {
        multiple: bool(cfg.multiple),
        options: normalizeOptions(cfg.options, `${path}.quiz.options`, { withCorrect: true }),
        points: int(cfg.points, 1000, { min: 0, max: 10000 }),
        speedBonus: bool(cfg.speedBonus, true),
        timeLimit: int(cfg.timeLimit, 0, { min: 0, max: 600 }),
      };
      break;
    }
  }

  return question;
}

/**
 * Accepts hand-written or exported JSON and returns a canonical definition.
 * Throws ValidationError with a human-readable German message on bad input.
 */
export function normalizeDefinition(raw) {
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (err) {
      fail('$', `kein gültiges JSON: ${err.message}`);
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('$', 'Umfrage muss ein JSON-Objekt sein');

  const title = str(raw.title);
  if (!title) fail('title', 'Umfrage braucht einen Titel');

  const questions = raw.questions;
  if (!Array.isArray(questions) || questions.length === 0) fail('questions', 'Umfrage braucht mindestens eine Frage');
  if (questions.length > 100) fail('questions', 'maximal 100 Fragen');

  const usedIds = new Set();
  const settings = raw.settings ?? {};

  return {
    version: 1,
    title: title.slice(0, 200),
    description: str(raw.description).slice(0, 1000),
    settings: {
      // Participants may watch the live results page while answering.
      showResultsToParticipants: bool(settings.showResultsToParticipants, true),
      // Quiz/presenter: reveal automatically once everyone has answered.
      autoReveal: bool(settings.autoReveal, true),
      // Presenter mode walks everybody through the questions together;
      // self mode lets each participant go at their own pace.
      defaultMode: settings.defaultMode === 'presenter' ? 'presenter' : 'self',
      allowChangeAnswer: bool(settings.allowChangeAnswer, false),
    },
    questions: questions.map((q, i) => normalizeQuestion(q, i, usedIds)),
  };
}

/** Validates one submitted answer against its question. Returns the stored value. */
export function normalizeAnswer(question, raw) {
  switch (question.type) {
    case 'scale': {
      const value = Number.parseInt(raw?.value ?? raw, 10);
      if (!Number.isFinite(value) || value < question.scale.min || value > question.scale.max) {
        fail('value', 'Wert liegt ausserhalb der Skala');
      }
      return { value };
    }
    case 'text': {
      const value = str(raw?.value ?? raw);
      if (!value) fail('value', 'Antwort ist leer');
      return { value: value.slice(0, question.text.maxLength) };
    }
    case 'wordcloud': {
      const list = Array.isArray(raw?.words ?? raw) ? (raw.words ?? raw) : String(raw?.value ?? raw ?? '').split(',');
      const words = list
        .map((w) => str(w).slice(0, question.wordcloud.maxLength))
        .filter(Boolean)
        .slice(0, question.wordcloud.maxWords);
      if (words.length === 0) fail('words', 'Antwort ist leer');
      return { words };
    }
    case 'choice':
    case 'quiz': {
      const cfg = question.type === 'quiz' ? question.quiz : question.choice;
      const valid = new Set(cfg.options.map((o) => o.id));
      const raws = Array.isArray(raw?.options ?? raw) ? (raw.options ?? raw) : [raw?.value ?? raw];
      const options = [...new Set(raws.map((o) => str(o)).filter((o) => valid.has(o)))];
      if (options.length === 0) fail('options', 'Keine gültige Antwortoption gewählt');
      if (!cfg.multiple && options.length > 1) fail('options', 'Nur eine Antwort erlaubt');
      return { options };
    }
    default:
      fail('type', 'unbekannter Fragetyp');
  }
}

/** Turns an answer into the label value stored on the participant, if any. */
export function answerToLabel(question, value) {
  if (!question.labelKey) return null;
  switch (question.type) {
    case 'text':
      return value.value.slice(0, 60);
    case 'wordcloud':
      return value.words.join(', ').slice(0, 60);
    case 'scale':
      return String(value.value);
    case 'choice':
    case 'quiz': {
      const cfg = question.type === 'quiz' ? question.quiz : question.choice;
      return value.options
        .map((id) => cfg.options.find((o) => o.id === id)?.label)
        .filter(Boolean)
        .join(', ')
        .slice(0, 60);
    }
    default:
      return null;
  }
}

export function scoreAnswer(question, value, { elapsedMs = 0 } = {}) {
  if (question.type !== 'quiz') return 0;
  const correctIds = new Set(question.quiz.options.filter((o) => o.correct).map((o) => o.id));
  const chosen = new Set(value.options);
  const allCorrect =
    chosen.size === correctIds.size && [...chosen].every((id) => correctIds.has(id));
  if (!allCorrect) return 0;

  const base = question.quiz.points;
  if (!question.quiz.speedBonus || !question.quiz.timeLimit) return base;
  const ratio = Math.max(0, 1 - elapsedMs / (question.quiz.timeLimit * 1000));
  return Math.round(base * (0.5 + 0.5 * ratio));
}

export const newId = () => crypto.randomUUID();

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newCode(length = 6) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return out;
}
