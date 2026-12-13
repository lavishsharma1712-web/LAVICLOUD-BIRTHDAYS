import crypto from 'node:crypto';
import { db, id, nowIso, save, findUser } from './store.js';

const SESSION_COOKIE = 'lavi_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyPassword(password, user) {
  if (!user || !user.passwordHash || !user.passwordSalt) return false;
  const candidate = crypto.scryptSync(String(password), user.passwordSalt, 64);
  const stored = Buffer.from(user.passwordHash, 'hex');
  if (stored.length !== candidate.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

export function createSession(userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const session = {
    token,
    userId,
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
  };
  db.sessions.push(session);
  // keep the session table tidy
  const cutoff = Date.now() - SESSION_TTL_MS;
  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > cutoff);
  save();
  return session;
}

export function destroySession(token) {
  if (!token) return;
  db.sessions = db.sessions.filter((s) => s.token !== token);
  save();
}

export function cookieOptions(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = proto === 'https' || req.secure;
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

export const sessionCookieName = SESSION_COOKIE;

export function userFromRequest(req) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() < Date.now()) {
    destroySession(token);
    return null;
  }
  return findUser(session.userId);
}

/** Express middleware: attach req.user (or 401). */
export function requireAuth(req, res, next) {
  const user = userFromRequest(req);
  if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
  req.user = user;
  next();
}

export function optionalAuth(req, _res, next) {
  req.user = userFromRequest(req);
  next();
}

/* --------------------------- tiny rate limiter --------------------------- */

const buckets = new Map();

export function rateLimit({ key, limit, windowMs }) {
  const stamp = Date.now();
  const entry = buckets.get(key) || { hits: [], };
  entry.hits = entry.hits.filter((t) => stamp - t < windowMs);
  const allowed = entry.hits.length < limit;
  if (allowed) entry.hits.push(stamp);
  buckets.set(key, entry);
  return allowed;
}

export function clientKey(req, scope) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim();
  return `${scope}:${ip}`;
}

export { id, nowIso, save };
