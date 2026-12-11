import crypto from 'node:crypto';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { sql } from './db.js';

// Single user. The password comes from ADMIN_PASSWORD (a Coolify secret); the session
// cookie is signed with SESSION_SECRET. The phone uses a bearer token made on /koppel.

const COOKIE = 'gvs_session';
const SESSION_DAYS = 60;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (at least 32 characters)');
  return s;
}

const sign = (payload) => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function checkPassword(given) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return false;
  // Compare hashes so the comparison time does not depend on the length.
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
  return safeEqual(h(given), h(pw));
}

export function startSession(c) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  const payload = `v1.${exp}`;
  setCookie(c, COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });
}

export function endSession(c) {
  deleteCookie(c, COOKIE, { path: '/' });
}

export function hasSession(c) {
  const v = getCookie(c, COOKIE);
  if (!v) return false;
  const i = v.lastIndexOf('.');
  const payload = v.slice(0, i);
  if (!safeEqual(v.slice(i + 1), sign(payload))) return false;
  const exp = Number(payload.split('.')[1]);
  return Number.isFinite(exp) && exp > Date.now();
}

// Simple brute-force brake: after 5 wrong passwords, wait 15 minutes (per IP).
const failures = new Map();
export function loginAllowed(ip) {
  const f = failures.get(ip);
  return !f || f.count < 5 || Date.now() - f.last > 15 * 60000;
}
export function loginFailed(ip) {
  const f = failures.get(ip);
  if (f && Date.now() - f.last > 15 * 60000) f.count = 0;
  failures.set(ip, { count: (f?.count || 0) + 1, last: Date.now() });
}
export function loginSucceeded(ip) { failures.delete(ip); }

// === API tokens (phone) ===

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

export async function createToken(name) {
  const token = crypto.randomBytes(32).toString('base64url');
  await sql`INSERT INTO api_tokens (name, token_hash) VALUES (${name}, ${hashToken(token)})`;
  return token;
}

export async function tokenValid(header) {
  const m = /^Bearer\s+(\S+)$/.exec(header || '');
  if (!m) return false;
  const rows = await sql`UPDATE api_tokens SET last_used_at = now() WHERE token_hash = ${hashToken(m[1])} RETURNING id`;
  return rows.length > 0;
}

// CSRF protection for forms: a token derived from the session cookie.
export function csrfToken(c) {
  return sign(`csrf.${getCookie(c, COOKIE) || ''}`).slice(0, 32);
}
export function csrfValid(c, given) {
  return typeof given === 'string' && safeEqual(given, csrfToken(c));
}
