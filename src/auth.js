// Admin authentication: scrypt password hash, server-side sessions stored as
// SHA-256 hashes (a leaked DB can't be replayed), per-session CSRF token.

import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { db, now } from './db.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const COOKIE = config.isProd ? '__Host-sid' : 'sid';

export const MIN_PASSWORD = 10;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return crypto.timingSafeEqual(key, expected);
}

// Fixed dummy hash so a login attempt costs the same time whether or not an
// admin password is configured.
let dummyHash;
async function getDummyHash() {
  dummyHash ??= await hashPassword(crypto.randomBytes(16).toString('hex'));
  return dummyHash;
}

export function adminExists() {
  return !!db.prepare('SELECT 1 FROM admin WHERE id = 1').get();
}

export async function setAdminPassword(password) {
  const hash = await hashPassword(password);
  db.prepare(`INSERT INTO admin (id, password_hash, updated_at) VALUES (1, ?, ?)
              ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at`)
    .run(hash, now());
  // Changing the password logs out every existing session.
  db.prepare('DELETE FROM sessions').run();
}

export async function checkLogin(password) {
  const row = db.prepare('SELECT password_hash FROM admin WHERE id = 1').get();
  if (typeof password !== 'string' || password.length > 256) {
    await verifyPassword('x', await getDummyHash());
    return false;
  }
  if (!row) {
    await verifyPassword(password, await getDummyHash());
    return false;
  }
  return verifyPassword(password, row.password_hash);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const maxAge = config.sessionDays * 24 * 3600 * 1000;
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token_hash, csrf, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), csrf, Date.now() + maxAge, Date.now());
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'strict',
    path: '/',
    maxAge,
  });
}

export function destroySession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(COOKIE, { httpOnly: true, secure: config.isProd, sameSite: 'strict', path: '/' });
}

/** Attaches req.admin = { csrf } when a valid session cookie is present. */
export function loadSession(req, _res, next) {
  const token = req.cookies?.[COOKIE];
  if (typeof token === 'string' && token.length < 100) {
    const row = db.prepare('SELECT csrf, expires_at FROM sessions WHERE token_hash = ?').get(sha256(token));
    if (row && row.expires_at > Date.now()) req.admin = { csrf: row.csrf };
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (req.admin) {
    res.locals.csrf = req.admin.csrf;
    // Admin pages must never be cached by browsers or proxies.
    res.set('Cache-Control', 'no-store');
    return next();
  }
  if (req.method === 'GET') return res.redirect(303, '/admin/login');
  return res.status(401).send('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
}

/**
 * CSRF protection for state-changing requests: SameSite=Strict cookie +
 * same-origin check + synchroniser token. Must run AFTER body parsing.
 */
export function verifyCsrf(req, res, next) {
  const origin = req.get('origin');
  if (origin) {
    const host = req.get('host');
    let ok = false;
    try { ok = new URL(origin).host === host; } catch { ok = false; }
    if (!ok) return res.status(403).send('Yêu cầu không hợp lệ (origin).');
  }
  const sent = req.body?._csrf || req.get('x-csrf-token');
  const expected = req.admin?.csrf;
  const a = Buffer.from(typeof sent === 'string' ? sent : '');
  const b = Buffer.from(expected || '');
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).send('Phiên làm việc không hợp lệ. Tải lại trang rồi thử lại.');
  }
  next();
}
