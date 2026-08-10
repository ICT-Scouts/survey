/**
 * Konsistenter Snapshot der Datenbank, auch während das Tool läuft.
 *
 *   node server/backup.js [zieldatei]
 *
 * Ein blosses Kopieren von umfragentool.db reicht nicht: im WAL-Modus stehen
 * die letzten Schreibvorgänge in der -wal-Datei daneben. VACUUM INTO schreibt
 * eine einzelne, in sich geschlossene Datei.
 */
import { DatabaseSync } from 'node:sqlite';
import { join, resolve, isAbsolute } from 'node:path';
import { statSync } from 'node:fs';

const dataDir = resolve(process.env.DATA_DIR || './data');
const source = join(dataDir, 'umfragentool.db');

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const arg = process.argv[2];
const target = arg
  ? (isAbsolute(arg) ? arg : resolve(arg))
  : join(dataDir, `backup-${stamp}.db`);

const db = new DatabaseSync(source, { readOnly: true });
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);

const counts = Object.fromEntries(
  ['surveys', 'runs', 'responses', 'participants', 'participant_labels'].map((table) => [
    table,
    db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c,
  ])
);
db.close();

console.log(`Backup: ${target} (${(statSync(target).size / 1024).toFixed(0)} KB)`);
console.log(
  `Umfragen ${counts.surveys} · Durchläufe ${counts.runs} · Antworten ${counts.responses} · ` +
    `Geräte ${counts.participants} · Labels ${counts.participant_labels}`
);
