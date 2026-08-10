import crypto from 'node:crypto';
import { db, now } from './db.js';

const SECRET = process.env.SESSION_SECRET || 'insecure-development-secret';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ictscouts';
const ADMIN_COOKIE = 'ut_admin';
const PARTICIPANT_COOKIE = 'ut_pid';
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000;
const PARTICIPANT_TTL_S = 400 * 24 * 60 * 60;

if (!process.env.SESSION_SECRET) {
  console.warn('[auth] SESSION_SECRET is not set — using a development fallback. Set it in production.');
}
if (!process.env.ADMIN_PASSWORD) {
  console.warn('[auth] ADMIN_PASSWORD is not set — falling back to "ictscouts". Set it in production.');
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sign = (payload) => crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/* ------------------------------------------------------------------ cookies */

export function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isSecureRequest(req) {
  if (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto']) {
    return String(req.headers['x-forwarded-proto']).split(',')[0].trim() === 'https';
  }
  return Boolean(req.secure);
}

function setCookie(req, res, name, value, maxAgeSeconds) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  const existing = res.getHeader('Set-Cookie');
  const list = existing ? (Array.isArray(existing) ? existing : [existing]) : [];
  res.setHeader('Set-Cookie', [...list, parts.join('; ')]);
}

function clearCookie(req, res, name) {
  setCookie(req, res, name, '', 0);
}

/* ------------------------------------------------------------- admin session */

// The token carries the identity so swapping the shared password for Google
// OAuth later only means calling issueAdminSession() with a real user.
function issueAdminSession(req, res, user) {
  const body = b64url(JSON.stringify({ ...user, exp: Date.now() + ADMIN_TTL_MS }));
  const token = `${body}.${sign(body)}`;
  setCookie(req, res, ADMIN_COOKIE, token, Math.floor(ADMIN_TTL_MS / 1000));
}

export function readAdminSession(req) {
  const raw = parseCookies(req)[ADMIN_COOKIE];
  if (!raw) return null;
  const [body, signature] = raw.split('.');
  if (!body || !signature) return null;
  if (!timingSafeEqual(signature, sign(body))) return null;
  try {
    const session = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!session.exp || session.exp < Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

export function loginWithSharedPassword(req, res, password) {
  if (!timingSafeEqual(password ?? '', ADMIN_PASSWORD)) return false;
  issueAdminSession(req, res, { sub: 'shared', name: 'Admin', provider: 'password', role: 'admin' });
  return true;
}

// Seam for the Google OAuth migration: verify the Google ID token, upsert into
// admin_users, then call this with the stored row.
export function loginAdminUser(req, res, user) {
  db.prepare('UPDATE admin_users SET last_login = ? WHERE id = ?').run(now(), user.id);
  issueAdminSession(req, res, {
    sub: user.id,
    name: user.name || user.email,
    email: user.email,
    provider: user.provider || 'google',
    role: user.role || 'admin',
  });
}

export function logoutAdmin(req, res) {
  clearCookie(req, res, ADMIN_COOKIE);
}

export function requireAdmin(req, res, next) {
  const session = readAdminSession(req);
  if (!session) {
    if (req.accepts(['json', 'html']) === 'html' && req.method === 'GET') {
      return res.redirect(`/admin/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    return res.status(401).json({ error: 'not_authenticated' });
  }
  req.admin = session;
  next();
}

/* -------------------------------------------------------- participant cookie */

const ALIAS_ADJECTIVES = [
  'Flinke', 'Mutige', 'Kluge', 'Wilde', 'Leise', 'Helle', 'Kühne', 'Schnelle',
  'Neugierige', 'Freche', 'Ruhige', 'Starke', 'Lustige', 'Kreative', 'Wache',
];
const ALIAS_NOUNS = [
  'Robbe', 'Eule', 'Drohne', 'Rakete', 'Qualle', 'Katze', 'Platine', 'Pixel',
  'Wolke', 'Antenne', 'Ameise', 'Kompass', 'Feder', 'Sonde', 'Biene', 'Otter',
];

function randomAlias() {
  const a = ALIAS_ADJECTIVES[crypto.randomInt(ALIAS_ADJECTIVES.length)];
  const n = ALIAS_NOUNS[crypto.randomInt(ALIAS_NOUNS.length)];
  return `${a} ${n} ${crypto.randomInt(10, 100)}`;
}

const selectByToken = () => db.prepare('SELECT * FROM participants WHERE token = ?');

/**
 * Resolves the participant behind the request, creating one on first contact.
 * The cookie is deliberately long-lived so the same device is recognised across
 * surveys — that is what makes the cross-survey label view work.
 */
export function resolveParticipant(req, res, { create = true } = {}) {
  const token = parseCookies(req)[PARTICIPANT_COOKIE];
  if (token) {
    const found = selectByToken().get(token);
    if (found) {
      db.prepare('UPDATE participants SET last_seen_at = ? WHERE id = ?').run(now(), found.id);
      // Refresh the sliding expiry on every visit.
      setCookie(req, res, PARTICIPANT_COOKIE, token, PARTICIPANT_TTL_S);
      return found;
    }
  }
  if (!create) return null;

  const fresh = {
    id: crypto.randomUUID(),
    token: crypto.randomBytes(24).toString('base64url'),
    alias: randomAlias(),
    created_at: now(),
    last_seen_at: now(),
  };
  db.prepare(
    'INSERT INTO participants (id, token, alias, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
  ).run(fresh.id, fresh.token, fresh.alias, fresh.created_at, fresh.last_seen_at);
  setCookie(req, res, PARTICIPANT_COOKIE, fresh.token, PARTICIPANT_TTL_S);
  return fresh;
}

export function participantFromToken(token) {
  if (!token) return null;
  return selectByToken().get(token) || null;
}

export const cookieNames = { admin: ADMIN_COOKIE, participant: PARTICIPANT_COOKIE };
