import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dataDir = resolve(process.env.DATA_DIR || './data');
mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(join(dataDir, 'umfragentool.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS surveys (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  definition  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id            TEXT PRIMARY KEY,
  survey_id     TEXT REFERENCES surveys(id) ON DELETE SET NULL,
  code          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL DEFAULT '',
  definition    TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'live',
  mode          TEXT NOT NULL DEFAULT 'self',
  current_index INTEGER NOT NULL DEFAULT 0,
  revealed      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  closed_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_survey ON runs(survey_id);

CREATE TABLE IF NOT EXISTS participants (
  id           TEXT PRIMARY KEY,
  token        TEXT NOT NULL UNIQUE,
  alias        TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS participant_labels (
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  key            TEXT NOT NULL,
  value          TEXT NOT NULL,
  run_id         TEXT,
  updated_at     TEXT NOT NULL,
  PRIMARY KEY (participant_id, key)
);

CREATE TABLE IF NOT EXISTS run_participants (
  run_id         TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  joined_at      TEXT NOT NULL,
  score          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, participant_id)
);

CREATE TABLE IF NOT EXISTS responses (
  id             TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  question_id    TEXT NOT NULL,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  value          TEXT NOT NULL,
  points         INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  UNIQUE (run_id, question_id, participant_id)
);
CREATE INDEX IF NOT EXISTS idx_responses_run ON responses(run_id, question_id);
CREATE INDEX IF NOT EXISTS idx_responses_participant ON responses(participant_id);

-- Reserved for the later Google OAuth migration. The shared-password login
-- creates no rows here; see server/auth.js for the seam.
CREATE TABLE IF NOT EXISTS admin_users (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL DEFAULT '',
  provider   TEXT NOT NULL DEFAULT 'google',
  role       TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL,
  last_login TEXT
);
`);

export const now = () => new Date().toISOString();

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
